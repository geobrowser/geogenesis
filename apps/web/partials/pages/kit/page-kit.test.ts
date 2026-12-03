import { readFileSync } from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.resolve(__dirname, 'page-kit.css'), 'utf8');

describe('page-kit.css', () => {
  const root = postcss.parse(css);

  it('keeps every rule inside @layer components', () => {
    const top = root.nodes.filter(n => n.type !== 'comment');
    expect(top).toHaveLength(1);
    expect(top[0]).toMatchObject({ type: 'atrule', name: 'layer', params: 'components' });
  });

  it('scopes every selector under .geo-page', () => {
    const unscoped: string[] = [];
    root.walkRules(rule => {
      if (rule.parent?.type === 'atrule' && /keyframes$/.test((rule.parent as postcss.AtRule).name)) return;
      for (const selector of rule.selectors) {
        if (!/^\.geo-page(?![\w-])/.test(selector.trim())) unscoped.push(selector);
      }
    });
    expect(unscoped).toEqual([]);
  });

  it('loads no external fonts or stylesheets', () => {
    expect(css).not.toMatch(/@import|fonts\.googleapis/);
  });
});
