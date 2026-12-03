/** Display helpers that keep values from breaking layouts. */
import { Fragment, useLayoutEffect, useRef } from 'react';

import { isUrl, shortUrl } from '~/core/pages/format';

/** A URL shown short, breakable only after / . - (never mid-word). `link` makes it an anchor. */
export function UrlText({ url, link = false, max }: { url: string; link?: boolean; max?: number }) {
  const s = shortUrl(url, max);
  const parts = s.split(/(?<=[/.\-_])/);
  const body = parts.map((p, i) => (
    <Fragment key={i}>
      {p}
      {i < parts.length - 1 && <wbr />}
    </Fragment>
  ));
  return link ? (
    <a className="g-url" href={url} title={url}>
      {body}
    </a>
  ) : (
    <span className="g-url" title={url}>
      {body}
    </span>
  );
}

/**
 * Shrink an element's font until its content fits its width (min 15px), then let it wrap as a last
 * resort. Re-fits when the element resizes. Big numbers never get cut off.
 */
export function useFit<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.fontSize = '';
      el.style.whiteSpace = '';
      el.style.overflowWrap = '';
      let size = parseFloat(getComputedStyle(el).fontSize);
      for (let i = 0; i < 24 && el.scrollWidth > el.clientWidth + 1 && size > 15; i++) {
        size -= 1.5;
        el.style.fontSize = `${size}px`;
      }
      if (el.scrollWidth > el.clientWidth + 1) {
        el.style.whiteSpace = 'normal';
        el.style.overflowWrap = 'anywhere';
      }
    };
    fit();
    const ro = new ResizeObserver(() => fit());
    if (el.parentElement) ro.observe(el.parentElement);
    return () => ro.disconnect();
  }, [key]);
  return ref;
}

/** A formatted value: URLs via UrlText, everything else as text. */
export function ValueText({ v, text, link }: { v: unknown; text: string; link?: boolean }) {
  return isUrl(v) ? <UrlText url={v} link={link} /> : <>{text}</>;
}
