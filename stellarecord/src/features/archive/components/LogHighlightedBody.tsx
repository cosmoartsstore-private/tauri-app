import type { ReactNode } from 'react';
import type { LogViewerHighlight } from '@/features/archive/types/archive';

interface LogHighlightedBodyProps {
  body: string;
  highlight?: LogViewerHighlight | null;
  highlightClassName?: string;
  identifierClassName?: string;
}

/** 指定項目を強調し、ワールド ID と接続先情報は常に通常色で表示する。 */
export function LogHighlightedBody({ body, highlight, highlightClassName = '', identifierClassName = '' }: LogHighlightedBodyProps) {
  const nodes: ReactNode[] = [];
  const appendText = (start: number, end: number) => {
    if (start === end) return;
    const rangeStart = Math.max(start, highlight?.start ?? end);
    const rangeEnd = Math.min(end, highlight?.end ?? start);
    if (rangeStart >= rangeEnd) {
      nodes.push(body.slice(start, end));
      return;
    }
    nodes.push(body.slice(start, rangeStart), <mark key={`highlight-${String(start)}`} className={highlightClassName}>{body.slice(rangeStart, rangeEnd)}</mark>, body.slice(rangeEnd, end));
  };

  let offset = 0;
  for (const match of body.matchAll(/wrld_[a-fA-F0-9-]+(?::[^\s,}"<>]*)?/g)) {
    appendText(offset, match.index);
    nodes.push(<span key={`identifier-${String(match.index)}`} className={identifierClassName}>{match[0]}</span>);
    offset = match.index + match[0].length;
  }
  appendText(offset, body.length);
  return <>{nodes}</>;
}
