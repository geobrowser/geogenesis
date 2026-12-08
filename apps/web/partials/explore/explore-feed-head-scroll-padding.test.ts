import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

/**
 * jsdom applies no stylesheet, so this reads it: with Explore's feed head on the page, the root's
 * scroll padding follows the head's measured height, so `scrollIntoView` (a debate card's tap to
 * play) lands a card under the 74px / two-row phone head instead of behind it.
 */
const css = fs.readFileSync(path.join(__dirname, '../../styles/styles.css'), 'utf8');

describe("Explore feed head's scroll padding", () => {
  it('pads the page by the head height only while the feed head is on screen', () => {
    const rule = css.match(/html:has\(\[data-explore-feed-head\]\)\s*\{([^}]*)\}/);
    expect(rule?.[1]).toMatch(/scroll-padding-top:\s*var\(--app-head-height\)/);
    // Flag-off and navbar pages keep no scroll padding.
    expect(css.replace(rule?.[0] ?? '', '')).not.toMatch(/scroll-padding/);
  });
});
