import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, keepSteps, restoreTimeline, summariseSteps, toBlocks, type ChatItem } from './chatTimeline.ts';
import { groupByFile, parseDiff } from './diff.ts';

const art = (id: string, createdAt: string, taskExecutionId?: string) => ({ id, createdAt, taskExecutionId }) as never;
const msg = (id: string, role: string, timestamp: string, extra = {}) => ({ id, role, content: id, timestamp, ...extra });
const order = (items: ChatItem[]) => items.map((i) => i.artifact?.id ?? i.id ?? i.content);

describe('chat timeline', () => {
  it('keeps an old archive above later messages (the reported "sssss" screenshot)', () => {
    const messages = [msg('build', 'user', '10:00'), msg('done', 'assistant', '10:05', { taskExecutionId: 't1' }), msg('sssss', 'user', '10:10'), msg('what?', 'assistant', '10:11')];
    assert.deepEqual(order(restoreTimeline(messages, [art('zip', '10:04', 't1')])), ['build', 'done', 'zip', 'sssss', 'what?']);
    assert.deepEqual(order(restoreTimeline(messages, [art('legacy', '10:04')])), ['build', 'done', 'legacy', 'sssss', 'what?']);
  });

  it('shows the final reply after tool lines and marks its status', () => {
    let items: ChatItem[] = [{ role: 'user', content: 'go' }, { role: 'assistant', content: '' }];
    for (const ev of [
      { type: 'tool_start', payload: { name: 'write_file', label: 'Writing a' } },
      { type: 'assistant_clean', payload: { text: '' } },
      { type: 'token', payload: { text: 'Not finished' } },
      { type: 'complete', payload: { taskStatus: 'incomplete' } },
    ]) items = applyEvent(items, ev);
    assert.deepEqual(items.map((i) => i.content), ['go', 'Writing a', 'Not finished']);
    assert.equal(items[2].taskStatus, 'incomplete');
  });

  it('keeps errors in the conversation', () => {
    const items = applyEvent([{ role: 'user', content: 'go' }, { role: 'assistant', content: '' }], { type: 'error', payload: { message: 'model missing' } });
    assert.deepEqual(items.at(-1), { role: 'assistant', content: 'model missing', isError: true });
  });

  it('turns the steps of a task into one line and keeps them after the reload', () => {
    let items: ChatItem[] = [{ role: 'user', content: 'go' }, { role: 'assistant', content: '' }];
    const write = (id: string, path: string) => [
      { type: 'tool_start', payload: { id, name: 'write_file', label: `Writing ${path}`, arguments: { path } } },
      { type: 'tool_result', payload: { id, name: 'write_file', result: { ok: true, output: 'ok' } } },
    ];
    for (const ev of [
      ...write('1', 'index.html'), ...write('2', 'style.css'), ...write('3', 'style.css'),
      { type: 'status', payload: { phase: 'generating', message: 'not a step' } },
      { type: 'status', payload: { phase: 'testing', message: 'Testing' } },
      { type: 'tool_start', payload: { id: '4', name: 'run_command', label: 'npm test' } },
      { type: 'tool_result', payload: { id: '4', name: 'run_command', result: { ok: false, error: 'exit 1' } } },
      { type: 'token', payload: { text: 'Done' } },
    ]) items = applyEvent(items, ev);
    const blocks = toBlocks(items);
    assert.deepEqual(blocks.map((b) => b.type), ['item', 'steps', 'item']);
    const steps = blocks[1].type === 'steps' ? blocks[1].items : [];
    assert.equal(summariseSteps(steps), 'Edited 2 files, ran 1 command, tested once');
    const denied = applyEvent(applyEvent([], write('9', 'a.html')[0]), { type: 'tool_result', payload: { id: '9', name: 'write_file', result: { ok: false, error: 'Denied' } } });
    assert.equal(summariseSteps(denied), '1 step');
    assert.deepEqual(steps.at(-1)?.step, { kind: 'run', target: undefined, callId: '4', state: 'failed', detail: 'exit 1' });

    const stored = restoreTimeline([msg('go', 'user', '10:00'), msg('Done', 'assistant', '10:01')], []);
    const kept = keepSteps(stored, items, 12);
    assert.equal(kept.length, items.length);
    assert.deepEqual([kept[0].id, kept.at(-1)?.id, kept.at(-1)?.seconds], ['go', 'Done', 12]);
    // The next task ends: the steps and the time of the first one stay.
    const next = keepSteps(
      restoreTimeline([msg('go', 'user', '10:00'), msg('Done', 'assistant', '10:01'), msg('more', 'user', '10:02'), msg('Ok', 'assistant', '10:03')], []),
      applyEvent([...kept, { role: 'user', content: 'more' }], { type: 'status', payload: { phase: 'testing', message: 'Testing' } }), 3);
    assert.deepEqual(next.map((m) => m.role), [...kept.map((m) => m.role), 'user', 'tool', 'assistant']);
    assert.deepEqual(next.filter((m) => m.role === 'assistant').map((m) => m.seconds), [12, 3]);
    assert.deepEqual(keepSteps(restoreTimeline([msg('other', 'user', '10:00')], []), items).length, 1);
  });

  it('reads diffs with line numbers and groups them by file', () => {
    const diff = '--- a/a.css\n+++ b/a.css\n@@ -4,3 +4,3 @@\n x\n-old 1\n+new 1\n-old 2\n+new 2\n y\n@@ -20,1 +20,2 @@\n z\n+-- not a header\n';
    assert.deepEqual(parseDiff(diff).map((l) => [l.kind, l.line, l.text]), [
      ['same', 4, 'x'], ['del', 5, 'old 1'], ['del', 6, 'old 2'], ['add', 5, 'new 1'], ['add', 6, 'new 2'], ['same', 7, 'y'],
      ['gap', undefined, ''], ['same', 20, 'z'], ['add', 21, '-- not a header'],
    ]);
    const files = groupByFile([{ path: 'a.css', action: 'modify', unifiedDiff: diff }, { path: 'b.js', action: 'modify', unifiedDiff: '' }, { path: 'a.css', action: 'create', unifiedDiff: '@@ -0,0 +1,1 @@\n+x' }]);
    assert.deepEqual(files.map((f) => [f.path, f.created, f.added, f.removed, f.edits.length]), [['a.css', true, 4, 2, 2], ['b.js', false, 0, 0, 0]]);
  });

  it('shows only what changed when a stored diff rewrites the rest of the file', () => {
    const rest = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    const diff = ['@@ -1,22 +1,23 @@', ' top', '-old', ...rest.map((l) => `-${l}`), '+new', '+extra', ...rest.map((l) => `+${l}`)].join('\n');
    assert.deepEqual(parseDiff(diff).map((l) => [l.kind, l.line, l.text]), [
      ['same', 1, 'top'], ['del', 2, 'old'], ['add', 2, 'new'], ['add', 3, 'extra'], ['same', 4, 'line 0'], ['same', 5, 'line 1'], ['same', 6, 'line 2'],
    ]);
    assert.equal(parseDiff('@@ -0,0 +1,2 @@\n+a\n+b').length, 2);
  });
});
