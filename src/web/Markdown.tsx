import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

const EXTERNAL = /^(https?:|mailto:)/i;

/**
 * Item bodies often link to files next to the item (`references/foo.md`).
 * Those paths mean nothing in the browser, so only external links stay links.
 */
const components: Components = {
  a({ href, children }) {
    if (href && EXTERNAL.test(href)) {
      return (
        <a href={href} target="_blank" rel="noreferrer">
          {children}
        </a>
      );
    }
    return (
      <span className="markdown-local-link" title={href}>
        {children}
      </span>
    );
  },
  img({ src, alt }) {
    if (typeof src === 'string' && /^https?:/i.test(src)) return <img src={src} alt={alt ?? ''} />;
    return <span className="muted">[image: {alt || src}]</span>;
  },
};

/**
 * Renders GitHub-flavored markdown. Raw HTML in the source is shown as text,
 * never rendered, and unsafe URLs are stripped by react-markdown.
 */
export function Markdown({ source }: { source: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
}
