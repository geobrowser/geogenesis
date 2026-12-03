/**
 * Page themes (front matter `theme:`). Each is only a set of the kit's CSS variables, keyed by
 * `data-page-theme` on the page root; no component checks which theme is active.
 */
export const THEMES = {
  default: 'deep water navy, aqua and signal orange (the standard look)',
  editorial: 'magazine: warm paper, serif type, ink red, square corners',
  newsroom: 'near-black with condensed uppercase headlines, signal yellow and red; dark in both modes',
  mono: 'black and white with one orange accent, monospace headings, no rounding',
  vivid: 'violet, pink and amber with rounded type and big corners; playful',
} as const;

export type ThemeName = keyof typeof THEMES;
export const THEME_NAMES = Object.keys(THEMES) as ThemeName[];

export function isThemeName(v: unknown): v is ThemeName {
  return typeof v === 'string' && Object.hasOwn(THEMES, v);
}

/** The theme to apply: a known name other than default, else none. */
export function pageTheme(v: unknown): Exclude<ThemeName, 'default'> | undefined {
  return isThemeName(v) && v !== 'default' ? v : undefined;
}

/** Share card colors per theme: each theme's dark band, so a shared link matches the page. */
export type CardPalette = {
  /** Band background, top-left to bottom-right. */
  band: [string, string];
  /** The soft glow in the top-right corner. */
  glow: string;
  ink: string;
  mute: string;
  eyebrow: string;
  rule: string;
  stat: string;
};

export const THEME_CARDS: Record<ThemeName, CardPalette> = {
  default: {
    band: ['#0a4a6e', '#06324b'],
    glow: 'rgba(43,179,192,0.35)',
    ink: '#ffffff',
    mute: '#cfe3ec',
    eyebrow: '#2bb3c0',
    rule: '#ff5a36',
    stat: '#ff5a36',
  },
  editorial: {
    band: ['#2a1f1a', '#160f0b'],
    glow: 'rgba(242,183,166,0.22)',
    ink: '#f4ece0',
    mute: '#e6dccd',
    eyebrow: '#f2b7a6',
    rule: '#e6a55a',
    stat: '#e6a55a',
  },
  newsroom: {
    band: ['#14171b', '#000000'],
    glow: 'rgba(255,210,63,0.16)',
    ink: '#f1f3f5',
    mute: '#d5dae0',
    eyebrow: '#ffd23f',
    rule: '#ff4d4d',
    stat: '#ffd23f',
  },
  mono: {
    band: ['#141414', '#000000'],
    glow: 'rgba(255,106,43,0.18)',
    ink: '#fafafa',
    mute: '#d4d4d4',
    eyebrow: '#ff6a2b',
    rule: '#ff6a2b',
    stat: '#ff6a2b',
  },
  vivid: {
    band: ['#3b0f80', '#86123f'],
    glow: 'rgba(255,156,203,0.35)',
    ink: '#ffffff',
    mute: '#ede9fe',
    eyebrow: '#ff9ccb',
    rule: '#fcd34d',
    stat: '#fde047',
  },
};
