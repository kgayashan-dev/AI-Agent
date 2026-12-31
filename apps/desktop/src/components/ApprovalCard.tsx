import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { Menu } from './ui.js';

export interface ApprovalReq {
  id: string;
  operation: string;
  toolName: string;
  commandOrAction: string;
  affectedPaths: string[];
  workingDirectory: string;
  reason: string;
  expectedChanges: string;
  networkAccess: boolean;
  securityImplications: string;
  reversible: boolean;
}
export type ApprovalScope = 'allow_once' | 'allow_session' | 'allow_remember' | 'deny' | 'cancel_task';

/** Sits above the text field, so the conversation that led to the question stays readable. Nothing is focused, so typing cannot approve anything. */
export function ApprovalCard({ request: r, from, onDecide }: { request: ApprovalReq; from?: string; onDecide: (scope: ApprovalScope) => void }) {
  const facts = [
    r.affectedPaths.length > 0 && ['Files', r.affectedPaths.join(', ')],
    ['Folder', r.workingDirectory],
    r.reason && ['Why', r.reason],
    r.securityImplications && ['Risk', r.securityImplications],
  ].filter((f): f is [string, string] => Boolean(f));
  return (
    <div role="alertdialog" aria-labelledby="approval-title" aria-describedby="approval-action" className="rounded-2xl border border-warn/50 bg-raised p-4 shadow-lg">
      <div className="flex items-center gap-2">
        <ShieldAlert className="h-4 w-4 shrink-0 text-warn" aria-hidden />
        <h2 id="approval-title" className="text-ui font-semibold">Allow this? {r.operation}</h2>
        <span className="ml-auto flex shrink-0 gap-1">
          {r.networkAccess && <span className="badge bg-warn/15 text-warn">Uses the network</span>}
          {!r.reversible && <span className="badge bg-bad/15 text-bad">Cannot be undone</span>}
        </span>
      </div>
      {from && <p className="mt-1 text-xs text-faint">Asked in “{from}”</p>}
      <pre id="approval-action" className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-side px-3 py-2 font-mono text-xs [overflow-wrap:anywhere]">{r.commandOrAction}</pre>
      <dl className="mt-2 max-h-40 space-y-0.5 overflow-auto text-xs">
        {facts.map(([name, value]) => (
          <div key={name} className="flex gap-2">
            <dt className="w-12 shrink-0 text-faint">{name}</dt>
            <dd className="min-w-0 text-muted [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => onDecide('allow_once')} className="btn-primary">Allow once</button>
        <button type="button" onClick={() => onDecide('deny')} className="btn">Deny</button>
        <Menu
          label="More…"
          side="top"
          wide
          className="btn"
          items={[
            { label: 'Allow for this session', hint: 'Does not ask again for this until you restart', onSelect: () => onDecide('allow_session') },
            { label: 'Always allow', hint: 'Remembered. You can revoke it under Permissions', onSelect: () => onDecide('allow_remember') },
            'separator',
            { label: 'Deny and stop the task', danger: true, onSelect: () => onDecide('cancel_task') },
          ]}
        >
          More…
        </Menu>
      </div>
    </div>
  );
}
