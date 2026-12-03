import * as React from 'react';

import { ImageResponse } from 'next/og';

import { fitWrappedText } from '~/core/blocks/ranking/ranking-og-image';
import { calibreOgFonts } from '~/core/og-fonts';
import { ogImageToJpeg } from '~/core/og-jpeg';

import { GeoMark } from '~/design-system/icons/geo-mark';

import { THEME_CARDS, type ThemeName } from './themes';

/** An Explainer's 1200×630 link preview, in its theme's dark band: eyebrow, title, summary, optional stat and image. */

export const EXPLAINER_CARD_W = 1200;
export const EXPLAINER_CARD_H = 630;

const PAD = 72;
const IMAGE_W = 430;
// Calibre 500 runs a little wider than the 400 ratio the other cards use.
const WIDTH_RATIO = 0.8;

export type ExplainerCardData = {
  title: string;
  eyebrow: string | null;
  description: string | null;
  stat: { value: string; label?: string } | null;
  /** A data URI, already fetched from a Geo gateway; null for no image. */
  imageSrc: string | null;
  /** Default when absent. */
  theme?: ThemeName;
};

/** The color at zero alpha: Satori fades through `transparent` as black, which darkens a gradient. */
function clear(color: string): string {
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),/.exec(color);
  if (rgba) return `rgba(${rgba[1]},${rgba[2]},${rgba[3]},0)`;
  const n = parseInt(color.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},0)`;
}

export function fitExplainerTitle(title: string, width: number, hasStat: boolean) {
  const maxLines = hasStat ? 2 : 3;
  return {
    ...fitWrappedText(title, 76, 44, width / WIDTH_RATIO, maxLines, 'Explainer', { lineHeight: 1.05 }),
    maxLines,
  };
}

export function ExplainerCard({ data }: { data: ExplainerCardData }) {
  const textW = EXPLAINER_CARD_W - 2 * PAD - (data.imageSrc ? IMAGE_W : 0);
  const title = fitExplainerTitle(data.title, textW, !!data.stat);
  const c = THEME_CARDS[data.theme ?? 'default'];
  const [band, bandDeep] = c.band;
  return (
    <div
      style={{
        display: 'flex',
        position: 'relative',
        width: EXPLAINER_CARD_W,
        height: EXPLAINER_CARD_H,
        fontFamily: 'Calibre',
        color: c.ink,
        backgroundColor: band,
        backgroundImage: `radial-gradient(circle at 85% 10%, ${c.glow}, ${clear(c.glow)} 45%), linear-gradient(160deg, ${band} 0%, ${bandDeep} 100%)`,
      }}
    >
      {data.imageSrc ? (
        <div
          style={{
            position: 'absolute',
            right: 0,
            top: 0,
            width: IMAGE_W + 40,
            height: EXPLAINER_CARD_H,
            display: 'flex',
          }}
        >
          <img
            src={data.imageSrc}
            alt=""
            width={IMAGE_W + 40}
            height={EXPLAINER_CARD_H}
            style={{ width: IMAGE_W + 40, height: EXPLAINER_CARD_H, objectFit: 'cover' }}
          />
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: 160,
              height: EXPLAINER_CARD_H,
              backgroundImage: `linear-gradient(90deg, ${band} 0%, ${clear(band)} 100%)`,
            }}
          />
        </div>
      ) : null}
      <div
        style={{
          position: 'absolute',
          left: PAD,
          top: 56,
          bottom: 56,
          width: textW,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, color: c.ink }}>
          <GeoMark size={40} color={c.ink} />
          <span style={{ fontSize: 40, fontWeight: 400, lineHeight: 1, paddingTop: 6 }}>Geo</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', flexGrow: 1, justifyContent: 'center', gap: 18 }}>
          {data.eyebrow ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div style={{ width: 36, height: 4, backgroundColor: c.rule }} />
              <span
                style={{
                  fontSize: 24,
                  fontWeight: 500,
                  letterSpacing: 2.4,
                  textTransform: 'uppercase',
                  color: c.eyebrow,
                  lineClamp: 1,
                }}
              >
                {data.eyebrow}
              </span>
            </div>
          ) : null}
          <div
            style={{
              display: 'block',
              width: textW,
              fontSize: title.fontSize,
              fontWeight: 500,
              lineHeight: 1.05,
              lineClamp: title.maxLines,
            }}
          >
            {title.lines.join(' ')}
          </div>
          {data.description ? (
            <div
              style={{
                display: 'block',
                width: textW,
                fontSize: 28,
                fontWeight: 400,
                lineHeight: 1.3,
                color: c.mute,
                lineClamp: data.stat ? 2 : 3,
              }}
            >
              {data.description}
            </div>
          ) : null}
        </div>
        {data.stat ? (
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 18 }}>
            <span style={{ fontSize: 72, fontWeight: 500, lineHeight: 1, color: c.stat }}>{data.stat.value}</span>
            {data.stat.label ? (
              <span style={{ fontSize: 26, fontWeight: 400, color: c.mute, lineClamp: 1 }}>{data.stat.label}</span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function generateExplainerCardResponse(data: ExplainerCardData) {
  return ogImageToJpeg(
    new ImageResponse(<ExplainerCard data={data} />, {
      width: EXPLAINER_CARD_W,
      height: EXPLAINER_CARD_H,
      fonts: calibreOgFonts,
    })
  );
}
