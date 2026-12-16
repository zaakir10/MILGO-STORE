import React from 'react';
import { Check } from 'lucide-react';

export type StructuredBlock =
  | { type: 'heading'; text: string }
  | { type: 'bullets'; items: string[] }
  | { type: 'numbered'; items: string[] }
  | { type: 'blockquote'; lines: string[] }
  | { type: 'paragraph'; text: string };

const BULLET_LINE_RX = /^(?:[•▪▸▹◦●○✓✔✅⚡🔹🔸📌\-–—*]|\u25AA\uFE0F?)\s+(.+)$/;
const NUMBERED_LINE_RX = /^(\d{1,2})[.)]\s+(.+)$/;
const MD_HEADING_RX = /^#{1,4}\s+(.+)$/;

function isSectionLabelLine(line: string, nextNonEmptyLine: string | undefined): boolean {
  if (!line || line.length > 64) return false;
  if (BULLET_LINE_RX.test(line) || NUMBERED_LINE_RX.test(line)) return false;
  if (/https?:\/\//i.test(line)) return false;
  if (line.endsWith(':') && nextNonEmptyLine !== undefined) {
    return line.split(/\s+/).length <= 8;
  }
  return false;
}

/**
 * Converts plain or lightly formatted API descriptions and instructions into structured
 * editorial blocks while preserving the original wording verbatim.
 */
export function parseStructuredApiText(raw: string): StructuredBlock[] {
  const clean = (raw ?? '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  const rawLines = clean.split('\n');
  const blocks: StructuredBlock[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const trimmed = rawLines[i]!.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    const mdMatch = trimmed.match(MD_HEADING_RX);
    if (mdMatch) {
      blocks.push({ type: 'heading', text: mdMatch[1]!.trim() });
      i += 1;
      continue;
    }

    let nextNonEmpty: string | undefined;
    for (let k = i + 1; k < rawLines.length; k += 1) {
      const candidate = rawLines[k]!.trim();
      if (candidate) {
        nextNonEmpty = candidate;
        break;
      }
    }

    if (isSectionLabelLine(trimmed, nextNonEmpty)) {
      blocks.push({ type: 'heading', text: trimmed.replace(/:$/, '') });
      i += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < rawLines.length) {
        const line = rawLines[i]!.trim();
        if (!line.startsWith('>')) break;
        const body = line.replace(/^>\s?/, '').trim();
        if (body) quoteLines.push(body);
        i += 1;
      }
      if (quoteLines.length > 0) {
        blocks.push({ type: 'blockquote', lines: quoteLines });
      }
      continue;
    }

    if (BULLET_LINE_RX.test(trimmed)) {
      const items: string[] = [];
      while (i < rawLines.length) {
        const line = rawLines[i]!.trim();
        const m = line.match(BULLET_LINE_RX);
        if (!m) break;
        items.push(m[1]!.trim());
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ type: 'bullets', items });
      }
      continue;
    }

    if (NUMBERED_LINE_RX.test(trimmed)) {
      const items: string[] = [];
      while (i < rawLines.length) {
        const line = rawLines[i]!.trim();
        const m = line.match(NUMBERED_LINE_RX);
        if (!m) break;
        items.push(m[2]!.trim());
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ type: 'numbered', items });
      }
      continue;
    }

    // Collect contiguous paragraph lines until a blank line, heading, list, or blockquote
    const paraLines: string[] = [];
    while (i < rawLines.length) {
      const line = rawLines[i]!.trim();
      if (!line) break;
      if (
        MD_HEADING_RX.test(line) ||
        BULLET_LINE_RX.test(line) ||
        NUMBERED_LINE_RX.test(line) ||
        line.startsWith('>')
      ) {
        break;
      }
      if (paraLines.length > 0) {
        let lookAhead: string | undefined;
        for (let k = i + 1; k < rawLines.length; k += 1) {
          const candidate = rawLines[k]!.trim();
          if (candidate) {
            lookAhead = candidate;
            break;
          }
        }
        if (isSectionLabelLine(line, lookAhead)) break;
      }
      paraLines.push(line);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', text: paraLines.join(' ') });
    }
  }

  return blocks;
}

function renderInlineEmphasis(text: string): React.ReactNode {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded-md border border-[#E2E8F0] bg-[#F1F5F9] px-1.5 py-0.5 font-mono text-[13px] text-[#0F172A] dark:border-[#273449] dark:bg-[#1E293B] dark:text-[#E2E8F0]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function StructuredApiContent({ text }: { text: string }) {
  const blocks = parseStructuredApiText(text);
  if (blocks.length === 0) return null;

  return (
    <div className="space-y-4 font-sans text-[15px] leading-[1.75] text-[#334155] dark:text-[#CBD5E1]">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          return (
            <h3
              key={idx}
              className="pt-2 font-sans text-[15px] font-semibold tracking-tight text-[#0F172A] first:pt-0 dark:text-[#F8FAFC]"
            >
              {block.text}
            </h3>
          );
        }

        if (block.type === 'bullets') {
          return (
            <ul key={idx} className="space-y-2.5">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="flex items-start gap-2.5">
                  <span className="mt-1.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#EEF2FF] text-[#4F46E5] dark:bg-[#5B52F6]/20 dark:text-[#A5B4FC]">
                    <Check className="h-2.5 w-2.5" strokeWidth={2.75} />
                  </span>
                  <span className="min-w-0 flex-1 break-words">{renderInlineEmphasis(item)}</span>
                </li>
              ))}
            </ul>
          );
        }

        if (block.type === 'numbered') {
          return (
            <ol key={idx} className="space-y-2.5">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EEF2FF] text-xs font-bold tabular-nums text-[#4F46E5] dark:bg-[#5B52F6]/20 dark:text-[#A5B4FC]">
                    {itemIdx + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words">{renderInlineEmphasis(item)}</span>
                </li>
              ))}
            </ol>
          );
        }

        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={idx}
              className="rounded-r-xl border-l-2 border-[#4F46E5] bg-[#F8FAFC] px-4 py-3 text-[14.5px] leading-relaxed text-[#0F172A] dark:border-[#818CF8] dark:bg-[#0B1120] dark:text-[#E2E8F0]"
            >
              {block.lines.map((line, lineIdx) => (
                <p key={lineIdx} className="break-words">
                  {renderInlineEmphasis(line)}
                </p>
              ))}
            </blockquote>
          );
        }

        return (
          <p key={idx} className="break-words">
            {renderInlineEmphasis(block.text)}
          </p>
        );
      })}
    </div>
  );
}
