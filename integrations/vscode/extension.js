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

  const res = await fetch(`${SERVER}/agent/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, mode }),
  });

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const text = decoder.decode(value);
    for (const line of text.split('\n\n')) {
      if (!line.startsWith('data: ')) continue;
      const ev = JSON.parse(line.slice(6));
      if (ev.type === 'token') out.append(ev.payload.text);
      if (ev.type === 'tool_start') out.appendLine(`\n[TOOL] ${ev.payload.name}`);
      if (ev.type === 'complete') out.appendLine('\n--- Done ---');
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
