/**
 * Markdown -> React without innerHTML. geo: links become EntityLink / SpaceLink / ClaimCite / FactRef.
 * {{valueName | format}} interpolates page values.
 */
import { Fragment, type ReactNode } from 'react';

import { Lexer, type Token, type Tokens } from 'marked';

import { formatNumber } from '~/core/pages/format';
import { INTERP, evaluate } from '~/core/pages/runtime/expr';
import { parseGeoHref } from '~/core/pages/runtime/refs';

import { usePage } from './context';
import { RefLink } from './links';

/** `[](@x)`: a fact value or a bare citation, short enough to keep on one line with what follows. */
const isBareGeoLink = (t: Token | undefined) =>
  t?.type === 'link' && !(t as Tokens.Link).text && !!parseGeoHref((t as Tokens.Link).href, '');

function inline(tokens: Token[] | undefined, key = ''): ReactNode {
  if (!tokens) return null;
  const out: ReactNode[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const next = tokens[i + 1];
    // A bare Geo link glued to the next word ("[](@ctx)-token") stays on one line with it, citation number
    // included, rather than breaking at the hyphen after the number.
    const glued =
      isBareGeoLink(t) && next?.type === 'text' ? /^[^\s]+/.exec((next as Tokens.Text).text)?.[0] : undefined;
    if (glued && !(next as Tokens.Text).tokens) {
      const rest = (next as Tokens.Text).text.slice(glued.length);
      out.push(
        <Fragment key={key + i}>
          <span className="g-nobr">
            {inlineOne(t, key + i + '.')}
            {decode(glued)}
          </span>
          {decode(rest)}
        </Fragment>
      );
      i++;
    } else out.push(<Fragment key={key + i}>{inlineOne(t, key + i + '.')}</Fragment>);
  }
  return out;
}

function inlineOne(t: Token, key: string): ReactNode {
  switch (t.type) {
    case 'text':
      return (t as Tokens.Text).tokens ? inline((t as Tokens.Text).tokens, key) : decode((t as Tokens.Text).text);
    case 'escape':
      return (t as Tokens.Escape).text;
    case 'strong':
      return <strong>{inline((t as Tokens.Strong).tokens, key)}</strong>;
    case 'em':
      return <em>{inline((t as Tokens.Em).tokens, key)}</em>;
    case 'del':
      return <del>{inline((t as Tokens.Del).tokens, key)}</del>;
    case 'codespan':
      return <code>{decode((t as Tokens.Codespan).text)}</code>;
    case 'br':
      return <br />;
    case 'link': {
      const l = t as Tokens.Link;
      const ref = parseGeoHref(l.href, l.text);
      if (ref) return <RefLink r={ref} />;
      const safe = /^(https?:|mailto:|#|\/)/.test(l.href) ? l.href : undefined;
      return (
        <a href={safe} target={safe?.startsWith('http') ? '_blank' : undefined} rel="noreferrer">
          {inline(l.tokens, key)}
        </a>
      );
    }
    case 'image': {
      const im = t as Tokens.Image;
      return /^https?:/.test(im.href) ? <img src={im.href} alt={im.text} style={{ maxWidth: '100%' }} /> : null;
    }
    default:
      return 'raw' in t ? decode(String(t.raw)) : null;
  }
}

function decode(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function block(t: Token, key: string): ReactNode {
  switch (t.type) {
    case 'paragraph':
      return <p key={key}>{inline((t as Tokens.Paragraph).tokens, key)}</p>;
    case 'heading': {
      const h = t as Tokens.Heading;
      const Tag = `h${Math.min(h.depth + 1, 4)}` as 'h2';
      return (
        <Tag key={key} className="g-h">
          {inline(h.tokens, key)}
        </Tag>
      );
    }
    case 'list': {
      const l = t as Tokens.List;
      const Tag = l.ordered ? 'ol' : 'ul';
      return (
        <Tag key={key}>
          {l.items.map((it, i) => (
            <li key={i}>
              {it.tokens.map((x, j) =>
                x.type === 'text'
                  ? inline((x as Tokens.Text).tokens ?? [x], `${key}.${i}.${j}`)
                  : block(x, `${key}.${i}.${j}`)
              )}
            </li>
          ))}
        </Tag>
      );
    }
    case 'blockquote':
      return (
        <blockquote key={key}>{(t as Tokens.Blockquote).tokens.map((x, i) => block(x, `${key}.${i}`))}</blockquote>
      );
    case 'code':
      return (
        <pre key={key}>
          <code>{(t as Tokens.Code).text}</code>
        </pre>
      );
    case 'hr':
      return <hr key={key} className="g-divider" />;
    case 'space':
      return null;
    case 'text':
      return <p key={key}>{inline((t as Tokens.Text).tokens ?? [t], key)}</p>;
    default:
      return null; // raw html is dropped on purpose
  }
}

export function useInterpolate() {
  const { values } = usePage();
  return (src: string) =>
    src.replace(INTERP, (_m, expr: string, fmt?: string) => {
      try {
        return formatNumber(evaluate(expr, { values }), fmt);
      } catch {
        return `{{${expr}}}`;
      }
    });
}

export function Markdown({ text, className, inlineOnly }: { text: string; className?: string; inlineOnly?: boolean }) {
  const interp = useInterpolate();
  const src = interp(text ?? '');
  if (inlineOnly) {
    const toks = Lexer.lexInline(src);
    return <span className={className}>{inline(toks)}</span>;
  }
  const toks = Lexer.lex(src);
  return <div className={`g-md ${className ?? ''}`}>{toks.map((t, i) => block(t, String(i)))}</div>;
}
