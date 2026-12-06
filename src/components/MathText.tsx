import React, { useMemo } from 'react';
import katex from 'katex';

interface MathTextProps {
  text: string;
  className?: string;
}

type Segment =
  | { type: 'text'; value: string }
  | { type: 'inline'; value: string }
  | { type: 'block'; value: string };

function tokenizeMath(input: string): Segment[] {
  if (!input) return [];
  const segments: Segment[] = [];
  const regex = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      segments.push({ type: 'block', value: match[1] });
    } else if (match[2] !== undefined) {
      segments.push({ type: 'inline', value: match[2] });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ type: 'text', value: input.slice(lastIndex) });
  }
  return segments;
}

export const MathText: React.FC<MathTextProps> = ({ text, className = '' }) => {
  const segments = useMemo(() => tokenizeMath(text), [text]);

  return (
    <span className={`whitespace-pre-wrap break-words ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.type === 'text') {
          return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
        }
        try {
          const html = katex.renderToString(seg.value, {
            displayMode: seg.type === 'block',
            throwOnError: false,
            strict: false,
            trust: false,
          });
          return (
            <span
              key={idx}
              className={seg.type === 'block' ? 'block my-2 overflow-x-auto' : 'inline-block align-baseline mx-0.5'}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        } catch {
          return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
        }
      })}
    </span>
  );
};

const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon',
  'ellipse', 'text', 'tspan', 'defs', 'marker', 'title',
]);

function sanitizeSvgMarkup(raw: string): string {
  if (!raw || typeof window === 'undefined') return '';
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('<svg')) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(trimmed, 'image/svg+xml');
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
      return '';
    }
    const cleanNode = (el: Element) => {
      const children = Array.from(el.children);
      for (const child of children) {
        if (!ALLOWED_SVG_TAGS.has(child.tagName.toLowerCase())) {
          child.remove();
          continue;
        }
        for (const attr of Array.from(child.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value.toLowerCase();
          if (name.startsWith('on') || val.includes('javascript:') || val.includes('data:text/html')) {
            child.removeAttribute(attr.name);
          }
        }
        cleanNode(child);
      }
    };
    for (const attr of Array.from(root.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) root.removeAttribute(attr.name);
    }
    cleanNode(root);
    return new XMLSerializer().serializeToString(root);
  } catch {
    return '';
  }
}

export const DiagramPreview: React.FC<{ svg: string; description?: string }> = ({
  svg,
  description,
}) => {
  const safeSvg = useMemo(() => sanitizeSvgMarkup(svg), [svg]);
  if (!safeSvg && !description) return null;

  return (
    <div className="my-3 rounded-lg border border-slate-200 bg-white p-3 max-w-md">
      {safeSvg ? (
        <div
          className="w-full max-h-56 flex items-center justify-center [&>svg]:max-h-52 [&>svg]:w-auto"
          dangerouslySetInnerHTML={{ __html: safeSvg }}
        />
      ) : null}
      {description ? (
        <p className="mt-2 text-xs text-slate-500 border-t border-slate-100 pt-2">
          Figure: {description}
        </p>
      ) : null}
    </div>
  );
};
