import React from 'react';

function renderInline(text: string): React.ReactNode[] {
  // Strip any leftover <nexora_action> tags or fake /path/to/ download links
  const cleaned = text
    .replace(/<nexora_action>[\s\S]*?<\/nexora_action>/gi, '')
    .replace(/\[([^\]]+)\]\(\/path\/to\/[^)]+\)/gi, '$1');

  const parts = cleaned.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx} className="font-semibold">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono text-[12px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const MarkdownMessage: React.FC<{ content: string }> = ({ content }) => {
  const sanitized = content.replace(/<nexora_action>[\s\S]*?<\/nexora_action>/gi, '').trim();
  if (!sanitized) return null;

  // Split out fenced code blocks first
  const segments = sanitized.split(/(```[a-zA-Z0-9_-]*\n[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-sm leading-relaxed break-words">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const firstNl = seg.indexOf('\n');
          const lang = firstNl > 3 ? seg.slice(3, firstNl).trim() : '';
          const code = firstNl > -1 ? seg.slice(firstNl + 1, -3) : seg.slice(3, -3);
          return (
            <div
              key={sIdx}
              className="rounded-lg overflow-hidden border border-slate-300 dark:border-slate-700 bg-slate-950 text-slate-100"
            >
              {lang && (
                <div className="px-3 py-1 text-[10px] uppercase tracking-wider bg-slate-900 text-slate-400 border-b border-slate-800">
                  {lang}
                </div>
              )}
              <pre className="p-3 overflow-x-auto text-xs font-mono">{code}</pre>
            </div>
          );
        }

        const lines = seg.split('\n');
        const elements: React.ReactNode[] = [];
        let i = 0;

        while (i < lines.length) {
          const line = lines[i];

          // Markdown table
          if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:-]+\|/.test(lines[i + 1].trim())) {
            const headerCells = line.split('|').slice(1, -1).map((c) => c.trim());
            i += 2;
            const rows: string[][] = [];
            while (i < lines.length && lines[i].trim().startsWith('|')) {
              rows.push(lines[i].split('|').slice(1, -1).map((c) => c.trim()));
              i++;
            }
            elements.push(
              <div key={`tbl_${sIdx}_${i}`} className="overflow-x-auto">
                <table className="w-full text-xs border-collapse border border-slate-300 dark:border-slate-700">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-slate-800">
                      {headerCells.map((h, hi) => (
                        <th key={hi} className="border border-slate-300 dark:border-slate-700 px-2 py-1 text-left font-semibold">
                          {renderInline(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td key={ci} className="border border-slate-300 dark:border-slate-700 px-2 py-1">
                            {renderInline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>,
            );
            continue;
          }

          if (line.startsWith('### ')) {
            elements.push(<h3 key={`h3_${sIdx}_${i}`} className="text-sm font-bold pt-1">{renderInline(line.slice(4))}</h3>);
          } else if (line.startsWith('## ')) {
            elements.push(<h2 key={`h2_${sIdx}_${i}`} className="text-base font-bold pt-1">{renderInline(line.slice(3))}</h2>);
          } else if (line.startsWith('# ')) {
            elements.push(<h1 key={`h1_${sIdx}_${i}`} className="text-lg font-bold pt-1">{renderInline(line.slice(2))}</h1>);
          } else if (/^\s*[-*]\s+/.test(line)) {
            elements.push(
              <div key={`li_${sIdx}_${i}`} className="flex gap-2 pl-2">
                <span className="text-indigo-400">•</span>
                <span>{renderInline(line.replace(/^\s*[-*]\s+/, ''))}</span>
              </div>,
            );
          } else if (/^\s*\d+\.\s+/.test(line)) {
            const numMatch = line.match(/^\s*(\d+\.)\s+(.*)$/);
            elements.push(
              <div key={`ol_${sIdx}_${i}`} className="flex gap-2 pl-2">
                <span className="font-semibold text-indigo-400">{numMatch?.[1]}</span>
                <span>{renderInline(numMatch?.[2] || '')}</span>
              </div>,
            );
          } else if (line.trim() === '') {
            elements.push(<div key={`sp_${sIdx}_${i}`} className="h-1" />);
          } else {
            elements.push(<p key={`p_${sIdx}_${i}`}>{renderInline(line)}</p>);
          }
          i++;
        }

        return <React.Fragment key={sIdx}>{elements}</React.Fragment>;
      })}
    </div>
  );
};
