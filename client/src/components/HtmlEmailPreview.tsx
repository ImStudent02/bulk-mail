import React, { useMemo } from 'react';

interface HtmlEmailPreviewProps {
  html: string;
  title?: string;
  className?: string;
}

function buildPreviewDocument(rawHtml: string): string {
  const trimmed = rawHtml.trim();
  const baseStyle = `<style>
html, body {
  margin: 0;
  padding: 12px;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 13px;
  line-height: 1.55;
  color: #1e293b;
  background: #ffffff;
  word-break: break-word;
}
img { max-width: 100%; height: auto; }
a { color: #4f46e5; }
</style>`;

  if (/<html[\s>]/i.test(trimmed)) {
    if (/<\/head>/i.test(trimmed)) {
      return trimmed.replace(/<\/head>/i, `${baseStyle}</head>`);
    }
    return trimmed;
  }

  return `<!doctype html><html><head><meta charset="utf-8" />${baseStyle}</head><body>${trimmed}</body></html>`;
}

export const HtmlEmailPreview: React.FC<HtmlEmailPreviewProps> = ({
  html,
  title = 'HTML Email Preview',
  className = 'h-48',
}) => {
  const srcDoc = useMemo(() => buildPreviewDocument(html), [html]);

  return (
    <iframe
      title={title}
      sandbox=""
      srcDoc={srcDoc}
      className={`w-full rounded-lg border border-slate-200 bg-white ${className}`}
    />
  );
};
