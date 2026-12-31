import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { IconButton } from './ui.js';

function renderInline(text: string): React.ReactNode[] {
  // Strip any leftover <nexora_action> tags or fake /path/to/ download links
  const cleaned = text
    .replace(/<nexora_action>[\s\S]*?<\/nexora_action>/gi, '')
    .replace(/\[([^\]]+)\]\(\/path\/to\/[^)]+\)/gi, '$1');

  const parts = cleaned.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx} className="font-semibold">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded-md bg-hover px-1.5 py-0.5 font-mono text-[12.5px] [overflow-wrap:anywhere]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (link) return <a key={idx} href={link[2]} title={link[2]} target="_blank" rel="noreferrer" className="text-accent-ink underline underline-offset-2">{link[1]}</a>;
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-side">
      <div className="flex h-8 items-center justify-between pl-3 pr-1 text-xs text-faint">
        {lang || 'text'}
        <IconButton icon={copied ? Check : Copy} label={copied ? 'Copied' : 'Copy code'} onClick={copy} />
      </div>
      <pre className="overflow-x-auto px-3 pb-3 font-mono text-[12.5px] leading-5">{code}</pre>
    </div>
  );
}

export const MarkdownMessage: React.FC<{ content: string }> = ({ content }) => {
  const sanitized = content.replace(/<nexora_action>[\s\S]*?<\/nexora_action>/gi, '').trim();
  if (!sanitized) return null;

  // Split out fenced code blocks first
  const segments = sanitized.split(/(```[a-zA-Z0-9_-]*\n[\s\S]*?```)/g);

  return (
    <div className="space-y-2 break-words text-chat">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const firstNl = seg.indexOf('\n');
          const lang = firstNl > 3 ? seg.slice(3, firstNl).trim() : '';
          const code = firstNl > -1 ? seg.slice(firstNl + 1, -3) : seg.slice(3, -3);
          return <CodeBlock key={sIdx} lang={lang} code={code.replace(/\n$/, '')} />;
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
                <table className="w-full border-collapse text-ui">
                  <thead>
                    <tr className="bg-side">
                      {headerCells.map((h, hi) => (
                        <th key={hi} className="border border-line px-2.5 py-1.5 text-left font-semibold">
                          {renderInline(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, ri) => (
                      <tr key={ri}>
                        {row.map((cell, ci) => (
                          <td key={ci} className="border border-line px-2.5 py-1.5">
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
            elements.push(<h3 key={`h3_${sIdx}_${i}`} className="pt-1 text-[14px] font-semibold">{renderInline(line.slice(4))}</h3>);
          } else if (line.startsWith('## ')) {
            elements.push(<h2 key={`h2_${sIdx}_${i}`} className="pt-2 text-[15px] font-semibold">{renderInline(line.slice(3))}</h2>);
          } else if (line.startsWith('# ')) {
            elements.push(<h1 key={`h1_${sIdx}_${i}`} className="pt-2 text-[17px] font-semibold">{renderInline(line.slice(2))}</h1>);
          } else if (/^\s*[-*]\s+/.test(line)) {
            elements.push(
              <div key={`li_${sIdx}_${i}`} className="flex gap-2 pl-2">
                <span className="text-muted">•</span>
                <span className="min-w-0">{renderInline(line.replace(/^\s*[-*]\s+/, ''))}</span>
              </div>,
            );
          } else if (/^\s*\d+\.\s+/.test(line)) {
            const numMatch = line.match(/^\s*(\d+\.)\s+(.*)$/);
            elements.push(
              <div key={`ol_${sIdx}_${i}`} className="flex gap-2 pl-2">
                <span className="tabular-nums text-muted">{numMatch?.[1]}</span>
                <span className="min-w-0">{renderInline(numMatch?.[2] || '')}</span>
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
