'use client';

import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText } from 'lucide-react';
import { useApi } from '@/lib/queries';
import { useAuth } from '@/lib/auth';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

type DocEntry = { slug: string; title: string; description: string };
type DocContent = DocEntry & { filename: string; content: string };

export default function DocsPage() {
  const { token } = useAuth();
  const list = useApi<{ data: DocEntry[] }>(token ? '/v1/platform/docs' : null);
  const [activeSlug, setActiveSlug] = useState<string | null>(null);

  const docs = list.data?.data ?? [];

  // Default to the first doc once the list loads.
  useEffect(() => {
    if (!activeSlug && docs.length > 0) setActiveSlug(docs[0].slug);
  }, [docs, activeSlug]);

  const detail = useApi<{ data: DocContent }>(
    token && activeSlug ? `/v1/platform/docs/${activeSlug}` : null
  );

  const search = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return window.location.hash.slice(1);
  }, []);

  // Scroll to anchor when the doc loads.
  useEffect(() => {
    if (!search || !detail.data) return;
    const el = document.getElementById(search);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  }, [detail.data, search]);

  return (
    <div className="flex h-[calc(100vh-3rem)] gap-6">
      <aside className="w-64 shrink-0">
        <div className="mb-3 flex items-center gap-2">
          <FileText className="h-4 w-4" />
          <h2 className="text-base font-semibold">Documentation</h2>
        </div>
        <p className="mb-4 text-xs text-muted-foreground">
          The engineering docs in this repo, rendered in-app. Markdown lives at the repo root and
          is served via <code className="text-[10px]">/v1/platform/docs</code>.
        </p>
        <ul className="space-y-1">
          {docs.map((d) => (
            <li key={d.slug}>
              <button
                type="button"
                onClick={() => setActiveSlug(d.slug)}
                className={`w-full rounded-md p-2 text-left text-sm transition-colors ${
                  activeSlug === d.slug
                    ? 'bg-primary text-primary-foreground'
                    : 'hover:bg-accent'
                }`}
              >
                <div className="font-medium">{d.title}</div>
                <div
                  className={`mt-0.5 text-[11px] leading-tight ${
                    activeSlug === d.slug
                      ? 'text-primary-foreground/80'
                      : 'text-muted-foreground'
                  }`}
                >
                  {d.description}
                </div>
              </button>
            </li>
          ))}
          {docs.length === 0 && !list.loading && (
            <li className="text-xs text-muted-foreground">No docs available.</li>
          )}
        </ul>
      </aside>

      <Card className="flex-1 overflow-hidden">
        <CardContent className="h-full overflow-y-auto p-8">
          {!activeSlug && (
            <p className="text-sm text-muted-foreground">Select a doc on the left.</p>
          )}
          {detail.loading && (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
          {detail.error && (
            <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              {detail.error.message}
            </p>
          )}
          {detail.data && (
            <article className="prose-doc">
              <div className="mb-6 flex items-center justify-between border-b pb-3">
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight">
                    {detail.data.data.title}
                  </h1>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {detail.data.data.description}
                  </p>
                </div>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {detail.data.data.filename}
                </Badge>
              </div>
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={MD_COMPONENTS}>
                {detail.data.data.content}
              </ReactMarkdown>
            </article>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// Lightweight, themed markdown components. Avoids pulling in a heavy `prose`
// CSS plugin — this is good enough for our docs (tables, code blocks, headings,
// links, lists).
const MD_COMPONENTS = {
  h1: (props: React.HTMLAttributes<HTMLHeadingElement>) => (
    <h1 className="mb-3 mt-6 text-2xl font-semibold tracking-tight" {...props} />
  ),
  h2: (props: React.HTMLAttributes<HTMLHeadingElement>) => (
    <h2 className="mb-2 mt-6 border-b pb-1 text-xl font-semibold" {...props} />
  ),
  h3: (props: React.HTMLAttributes<HTMLHeadingElement>) => (
    <h3 className="mb-2 mt-5 text-base font-semibold" {...props} />
  ),
  h4: (props: React.HTMLAttributes<HTMLHeadingElement>) => (
    <h4 className="mb-1 mt-4 text-sm font-semibold uppercase tracking-wide text-muted-foreground" {...props} />
  ),
  p: (props: React.HTMLAttributes<HTMLParagraphElement>) => (
    <p className="my-2 text-sm leading-relaxed" {...props} />
  ),
  a: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a className="text-primary underline-offset-2 hover:underline" {...props} />
  ),
  ul: (props: React.HTMLAttributes<HTMLUListElement>) => (
    <ul className="my-2 ml-6 list-disc space-y-1 text-sm" {...props} />
  ),
  ol: (props: React.OlHTMLAttributes<HTMLOListElement>) => (
    <ol className="my-2 ml-6 list-decimal space-y-1 text-sm" {...props} />
  ),
  li: (props: React.LiHTMLAttributes<HTMLLIElement>) => (
    <li className="leading-relaxed" {...props} />
  ),
  blockquote: (props: React.HTMLAttributes<HTMLQuoteElement>) => (
    <blockquote
      className="my-3 border-l-2 border-muted-foreground/30 pl-3 text-sm italic text-muted-foreground"
      {...props}
    />
  ),
  code: (props: React.HTMLAttributes<HTMLElement>) => {
    const isBlock = String(props.className ?? '').startsWith('language-');
    if (isBlock) return <code {...props} className={`${props.className} text-xs`} />;
    return (
      <code
        className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground"
        {...props}
      />
    );
  },
  pre: (props: React.HTMLAttributes<HTMLPreElement>) => (
    <pre className="my-3 overflow-x-auto rounded-md bg-muted p-3 text-xs leading-relaxed" {...props} />
  ),
  hr: (props: React.HTMLAttributes<HTMLHRElement>) => (
    <hr className="my-6 border-border" {...props} />
  ),
  table: (props: React.TableHTMLAttributes<HTMLTableElement>) => (
    <div className="my-3 overflow-x-auto">
      <table className="w-full border-collapse text-xs" {...props} />
    </div>
  ),
  thead: (props: React.HTMLAttributes<HTMLTableSectionElement>) => (
    <thead className="bg-muted/40" {...props} />
  ),
  th: (props: React.ThHTMLAttributes<HTMLTableCellElement>) => (
    <th className="border border-border px-2 py-1.5 text-left font-medium" {...props} />
  ),
  td: (props: React.TdHTMLAttributes<HTMLTableCellElement>) => (
    <td className="border border-border px-2 py-1.5 align-top" {...props} />
  ),
  strong: (props: React.HTMLAttributes<HTMLElement>) => (
    <strong className="font-semibold text-foreground" {...props} />
  )
};
