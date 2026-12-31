const vscode = require('vscode');

const SERVER = 'http://127.0.0.1:4242/api/v1';

async function runNexoraMode(mode, defaultPrompt) {
  const editor = vscode.window.activeTextEditor;
  const filePath = editor ? vscode.workspace.asRelativePath(editor.document.uri) : '';
  const prompt = await vscode.window.showInputBox({
    prompt: `NEXORA (${mode.toUpperCase()})`,
    value: defaultPrompt || (filePath ? `Analyze ${filePath}` : ''),
  });
  if (!prompt) return;

  const out = vscode.window.createOutputChannel('NEXORA AI ENGINEER');
  out.show(true);
  out.appendLine(`[${mode.toUpperCase()}] ${prompt}\n`);

  const post = (path, body) => fetch(`${SERVER}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const res = await post('/agent/run', { prompt, mode }).catch(() => null);
  if (!res) {
    out.appendLine('NEXORA is not running. Start the desktop app first.');
    return;
  }

  if (!res.ok) {
    out.appendLine(`NEXORA refused the request: ${(await res.json().catch(() => ({}))).error || res.status}`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    // An event can be split over several network chunks.
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop();
    for (const line of blocks) {
      if (!line.startsWith('data: ')) continue;
      const ev = JSON.parse(line.slice(6));
      if (ev.type === 'token') out.append(ev.payload.text);
      if (ev.type === 'tool_start') out.appendLine(`\n[TOOL] ${ev.payload.name}`);
      if (ev.type === 'approval_required' && ev.payload.id) {
        out.appendLine(`\n[APPROVAL] ${ev.payload.commandOrAction}`);
        // Closing the dialog counts as no.
        const answer = await vscode.window.showWarningMessage(`NEXORA asks to: ${ev.payload.commandOrAction}`, { modal: true, detail: ev.payload.reason }, 'Allow once');
        await post('/agent/approve', { id: ev.payload.id, decision: { scope: answer === 'Allow once' ? 'allow_once' : 'deny', decidedBy: 'user' } });
      }
      if (ev.type === 'error') out.appendLine(`\n[ERROR] ${ev.payload.message}`);
      if (ev.type === 'complete') out.appendLine(`\n--- ${ev.payload.taskStatus || 'Done'} ---`);
    }
  }
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('nexora.ask', () => runNexoraMode('ask')),
    vscode.commands.registerCommand('nexora.agent', () => runNexoraMode('agent')),
    vscode.commands.registerCommand('nexora.review', () =>
      runNexoraMode('review', 'Review the active file for bugs, security issues, and improvements.'),
    ),
  );
}

module.exports = { activate, deactivate: () => {} };
