import { createContext, useContext, useMemo, useSyncExternalStore, type CSSProperties } from 'react';
import type { GridTheme } from './theme.js';

export type GridMaterial = 'solid' | 'glass';

export const isRadius = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 32;
export const isMaterial = (value: unknown) => value === 'solid' || value === 'glass';

export function checkSurface(theme: Partial<GridTheme>) {
  if (theme.borderRadius !== undefined && !isRadius(theme.borderRadius)) {
    throw new RangeError('Expected a corner radius between 0 and 32 pixels');
  }
  if (theme.material !== undefined && !isMaterial(theme.material)) throw new TypeError('Invalid grid material');
  if (theme.reduceTransparency !== undefined && typeof theme.reduceTransparency !== 'boolean') {
    throw new TypeError('Expected a boolean transparency preference');
  }
}

/** A square corner fits inside a round arc at inset r × (1 − 1/√2). */
export function frameInset(radius = 0): number {
  return Math.ceil(radius * (1 - Math.SQRT1_2));
}

/** Only the outermost frame owns the clear space. No masks on live data. */
export function unframed(theme: GridTheme): GridTheme {
  return theme.borderRadius === undefined ? theme : { ...theme, borderRadius: undefined };
}

export function surfaceMaterial(theme: GridTheme): GridMaterial {
  return theme.material === 'glass' && !theme.reduceTransparency ? 'glass' : 'solid';
}

const opaqueMedia = '(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active), print';
const off = () => false;
const idle = () => () => {};

/** Resolve both Canvas and DOM against the same live accessibility preference. */
export function useSurfaceTheme(theme: GridTheme): GridTheme {
  const glass = surfaceMaterial(theme) === 'glass';
  const media = useMemo(() => {
    if (!glass || typeof window === 'undefined') return;
    const query = window.matchMedia?.(opaqueMedia);
    if (!query) return;
    return {
      subscribe(listener: () => void) {
        query.addEventListener('change', listener);
        return () => query.removeEventListener('change', listener);
      },
      read: () => query.matches,
    };
  }, [glass]);
  const opaque = useSyncExternalStore(media?.subscribe ?? idle, media?.read ?? off, off);
  return useMemo(() => opaque ? { ...theme, reduceTransparency: true } : theme, [theme, opaque]);
}

/** Exactly one backdrop per continuous table surface, including fixed controls. */
export const GlassLayer = createContext(false);

/** Preserve custom CSS paint values when no sRGB swatch is available. */
export function tint(color: string, alpha: string): string {
  return /^#[\da-f]{6}$/i.test(color) ? color + alpha : color;
}

const rim = 'inset 0 1px 0 #ffffff9c, inset 1px 0 0 #ffffff47, inset -1px -1px 0 #40587929';

/** One continuous wash across the whole viewport, even on a flat parent. */
export function glassPane(theme: GridTheme, card = false): CSSProperties {
  const blur = card ? 'none' : 'saturate(150%) blur(22px)';
  return {
    background: [
      'linear-gradient(118deg, #ffffff24, transparent 29%, #ffffff12 47%, #ffffff04 51%, transparent 65%, #ffffff0b)',
      'radial-gradient(ellipse 76% 112% at -4% 98%, #10b9ce30, transparent 80%)',
      'radial-gradient(ellipse 81% 113% at 104% 0%, #8b72ef31, transparent 83%)',
      tint(theme.background, card ? '32' : 'd6'),
    ].join(', '),
    WebkitBackdropFilter: blur, backdropFilter: blur,
    boxShadow: rim + ', 0 8px 24px #25345910',
  };
}

export function usePane(theme: GridTheme, fallback: string): CSSProperties {
  const shared = useContext(GlassLayer);
  if (surfaceMaterial(theme) === 'solid') return { background: fallback };
  return shared ? { background: 'transparent' } : glassPane(theme);
}

export function surfaceTokens(theme: GridTheme): CSSProperties {
  return {
    '--tb-surface': theme.headerBackground,
    '--tb-paper': theme.background,
    '--tb-accent': theme.activeBorder,
    '--tb-edge': theme.headerGridLineColor,
    '--tb-radius': (theme.borderRadius ?? 0) + 'px',
  } as CSSProperties;
}

export const surfaceCss = `
.tb-controls { background:var(--tb-surface); border-radius:var(--tb-radius); color:inherit }
.tb-controls :focus-visible { outline:2px solid var(--tb-accent); outline-offset:-2px }
@supports ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))) and
          (background:color-mix(in srgb, white 90%, transparent)) {
  @media screen {
    .tb-controls[data-material=glass] {
      background:
        linear-gradient(150deg, rgb(255 255 255 / .12), transparent 36%, rgb(255 255 255 / .04)),
        color-mix(in srgb, var(--tb-surface) 88%, transparent);
      -webkit-backdrop-filter:saturate(135%) blur(18px);
      backdrop-filter:saturate(135%) blur(18px);
      box-shadow:inset 0 1px 0 rgb(255 255 255 / .45), inset 0 -1px 0 rgb(0 0 0 / .09);
    }
  }
}
@media (prefers-reduced-transparency:reduce), (prefers-contrast:more), (forced-colors:active), print {
  .tb-controls[data-material=glass] {
    background:var(--tb-surface); -webkit-backdrop-filter:none; backdrop-filter:none; box-shadow:none;
  }
}
@media (forced-colors:active) {
  .tb-controls :focus-visible { outline-color:Highlight }
  .tb-controls [aria-selected=true] { text-decoration:underline }
}
`;
