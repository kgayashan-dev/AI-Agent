import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, restoreTimeline, type ChatItem } from './chatTimeline.ts';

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
});
