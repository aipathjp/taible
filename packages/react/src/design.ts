import { useMemo, useSyncExternalStore } from 'react';
import type { CellPadding, VerticalAlign } from '@ai-path/tb-core';
import { isCellPadding, isVerticalAlign } from './cell-layout.js';
import { isMaterial, isRadius, type GridMaterial } from './surface.js';
import { getDensity, type Density } from './density.js';
import { wrapLineHeight } from './measure.js';
import { buildTheme, defaultTheme, DEFAULT_FONT_FAMILY, type GridTheme, type HeaderLevelStyle } from './theme.js';

/** Stable identifiers, independent of the application's display language. */
export const designTemplates = [
  'factory', 'ledger', 'inspection', 'sales', 'briefing', 'night', 'print', 'accessible',
  'liquidGlass', 'glassNight', 'inventory', 'schedule', 'dispatch', 'clinical', 'blueprint',
  'editorial', 'graphite', 'minimal',
] as const;
export type DesignTemplate = typeof designTemplates[number];
type Mode = 'light' | 'dark';

const families = {
  system: DEFAULT_FONT_FAMILY,
  sans: '"Hiragino Sans", "Yu Gothic UI", system-ui, sans-serif',
  serif: '"Hiragino Mincho ProN", "Yu Mincho", Georgia, serif',
  mono: 'ui-monospace, "SFMono-Regular", Consolas, "BIZ UDGothic", monospace',
};

/** A portable, presentation-only recipe. Colors use #RRGGBB, sizes are CSS pixels. */
export interface GridDesign {
  template: DesignTemplate;
  /** Defaults to dark for night and glassNight, light for the other templates. */
  mode?: Mode | 'system';
  density?: Density;
  /** Optional grid-line contrast, otherwise supplied by the template. */
  lines?: 'subtle' | 'normal' | 'strong';
  font?: keyof typeof families;
  /** Integral size from 10 through 32. */
  fontSize?: number;
  accent?: string;
  /** Outer frame radius in CSS pixels, from 0 through 32. */
  borderRadius?: number;
  material?: GridMaterial;
  reduceTransparency?: boolean;
  cellPadding?: CellPadding;
  verticalAlign?: VerticalAlign;
  /** Overrides by header depth, starting at the top. Up to 16 levels. */
  headerLevels?: readonly HeaderLevelStyle[];
}

type Colors = readonly [sheet: string, heading: string, accent: string];
interface Recipe {
  light: Colors;
  dark: Colors;
  density: Density;
  font: keyof typeof families;
  size: number;
  rule: number;
  radius?: number;
  material?: GridMaterial;
}

const recipes: Record<DesignTemplate, Recipe> = {
  factory: {
    light: ['#ffffff', '#223440', '#087276'], dark: ['#142029', '#334956', '#74d8cf'],
    density: 'compact', font: 'sans', size: 12, rule: .46,
  },
  ledger: {
    light: ['#fafcff', '#dceaf6', '#145da4'], dark: ['#101d2e', '#263f62', '#8fc9ff'],
    density: 'compact', font: 'mono', size: 13, rule: .24,
  },
  inspection: {
    light: ['#f7fcfa', '#165346', '#08654e'], dark: ['#102721', '#224d42', '#83e6bb'],
    density: 'comfortable', font: 'sans', size: 13, rule: .28,
  },
  sales: {
    light: ['#ffffff', '#ece8ff', '#6546ac'], dark: ['#201e32', '#393061', '#c6b6ff'],
    density: 'comfortable', font: 'system', size: 14, rule: .15,
  },
  briefing: {
    light: ['#fffefa', '#ffe7b2', '#8e4708'], dark: ['#261f19', '#55412a', '#ffd174'],
    density: 'spacious', font: 'sans', size: 17, rule: .15,
  },
  night: {
    light: ['#f2fafc', '#c9e7ef', '#086079'], dark: ['#0b202d', '#153c4b', '#78e4df'],
    density: 'comfortable', font: 'mono', size: 14, rule: .28,
  },
  print: {
    light: ['#ffffff', '#eeeeee', '#171717'], dark: ['#161616', '#303030', '#ffffff'],
    density: 'compact', font: 'serif', size: 13, rule: .56,
  },
  accessible: {
    light: ['#ffffff', '#001432', '#0039ae'], dark: ['#000000', '#153860', '#ffec85'],
    density: 'spacious', font: 'sans', size: 18, rule: .68,
  },
  liquidGlass: {
    light: ['#fbfdff', '#cee7fb', '#055da5'], dark: ['#142233', '#24446a', '#9ad6ff'],
    density: 'comfortable', font: 'system', size: 15, rule: .16, radius: 18, material: 'glass',
  },
  glassNight: {
    light: ['#f9f8ff', '#d9d4fc', '#4d379e'], dark: ['#141729', '#33365d', '#b7bafa'],
    density: 'spacious', font: 'system', size: 15, rule: .21, radius: 22, material: 'glass',
  },
  inventory: {
    light: ['#fcfdf7', '#dcebc4', '#416721'], dark: ['#18231b', '#364b30', '#c1e390'],
    density: 'compact', font: 'mono', size: 13, rule: .30, radius: 5,
  },
  schedule: {
    light: ['#fffbfb', '#ffe1e4', '#a2284b'], dark: ['#271a24', '#612c44', '#ffacc3'],
    density: 'spacious', font: 'sans', size: 15, rule: .18, radius: 12,
  },
  dispatch: {
    light: ['#fffffc', '#f9d897', '#844105'], dark: ['#242222', '#65411b', '#ffc072'],
    density: 'comfortable', font: 'sans', size: 16, rule: .36, radius: 6,
  },
  clinical: {
    light: ['#ffffff', '#c8efef', '#00636d'], dark: ['#0d262c', '#1c5159', '#86e5e9'],
    density: 'spacious', font: 'system', size: 16, rule: .23, radius: 10,
  },
  blueprint: {
    light: ['#f3f9ff', '#154472', '#005695'], dark: ['#081f3d', '#153f71', '#95d6ff'],
    density: 'compact', font: 'mono', size: 12, rule: .42, radius: 0,
  },
  editorial: {
    light: ['#fffef9', '#eee4db', '#82362c'], dark: ['#241c1a', '#523531', '#ffb6a4'],
    density: 'comfortable', font: 'serif', size: 16, rule: .21, radius: 2,
  },
  graphite: {
    light: ['#f9fafb', '#303843', '#35445a'], dark: ['#16181d', '#373e49', '#d0dae7'],
    density: 'comfortable', font: 'sans', size: 14, rule: .30, radius: 8,
  },
  minimal: {
    light: ['#ffffff', '#f7f8fa', '#2043a1'], dark: ['#18191d', '#252730', '#aec4ff'],
    density: 'compact', font: 'system', size: 14, rule: .12, radius: 3,
  },
};

type Rule = (v: unknown) => boolean;
const oneOf = (...choices: unknown[]): Rule => value => choices.includes(value);
const color: Rule = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

export function checkObject(value: unknown, rules: Record<string, Rule>): void {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError('Expected a plain design object');
  }
  for (const key of Reflect.ownKeys(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== 'string' || !Object.hasOwn(rules, key) || !field.enumerable ||
        !('value' in field) || !rules[key]!(field.value)) {
      throw new TypeError('Unknown or invalid design field');
    }
  }
}

const levelRules: Record<keyof HeaderLevelStyle, Rule> = {
  background: color, color, fontWeight: oneOf(400, 500, 600, 700), align: oneOf('left', 'center', 'right'),
};
export const designRules: Record<keyof GridDesign, Rule> = {
  template: oneOf(...designTemplates), mode: oneOf('light', 'dark', 'system'),
  lines: oneOf('subtle', 'normal', 'strong'),
  density: oneOf('compact', 'comfortable', 'spacious'), font: oneOf(...Object.keys(families)),
  fontSize: n => typeof n === 'number' && Number.isInteger(n) && n >= 10 && n <= 32,
  borderRadius: isRadius, material: isMaterial, reduceTransparency: v => typeof v === 'boolean',
  accent: color, cellPadding: isCellPadding, verticalAlign: isVerticalAlign,
  headerLevels: levels => {
    if (!Array.isArray(levels) || Object.getPrototypeOf(levels) !== Array.prototype || levels.length > 16 ||
        Reflect.ownKeys(levels).length !== levels.length + 1) return false;
    for (let i = 0; i < levels.length; i++) {
      const entry = Object.getOwnPropertyDescriptor(levels, i);
      if (!entry || !('value' in entry)) return false;
      checkObject(entry.value, levelRules);
    }
    return true;
  },
};

function validate(input: unknown): asserts input is GridDesign {
  checkObject(input, designRules);
  if (!Object.hasOwn(input as object, 'template')) throw new TypeError('A design template is required');
}

/** Save only presentation settings. The version belongs to the wire format. */
export function serializeDesign(design: GridDesign): string {
  validate(design);
  return JSON.stringify({ version: 1, ...design });
}

export function deserializeDesign(json: string): GridDesign {
  if (typeof json !== 'string' || json.length > 8192) throw new RangeError('Expected at most 8192 characters');
  const payload = JSON.parse(json);
  if (payload?.version !== 1) throw new RangeError('Unsupported grid design version');
  const { version: _version, ...design } = payload;
  validate(design);
  // No allowed key or value contains a colon. An extra separator means a
  // duplicate property, including duplicate spellings using Unicode escapes.
  if (json.split(':').length !== JSON.stringify(payload).split(':').length) {
    throw new TypeError('Duplicate grid design key');
  }
  return design;
}

function rgb(hex: string): number[] {
  return [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16));
}

function mix(from: string, to: string, alpha: number): string {
  const target = rgb(to);
  return '#' + rgb(from).map((v, i) =>
    Math.round(v * (1 - alpha) + target[i]! * alpha).toString(16).padStart(2, '0')).join('');
}

function luminance(hex: string): number {
  const channels = rgb(hex).map(n => {
    const v = n / 255;
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  });
  return .2126 * channels[0]! + .7152 * channels[1]! + .0722 * channels[2]!;
}

/** Preserve the requested hue when possible, then fall back to the better pole. */
function readable(ink: string, paper: string, minimum = 4.5): string {
  const fg = luminance(ink) + .05;
  const bg = luminance(paper) + .05;
  if (Math.max(fg / bg, bg / fg) >= minimum) return ink;
  return bg / .05 > 1.05 / bg ? '#000000' : '#ffffff';
}

/** Defaults shared by the theme resolver and the UI's inheritance choices. */
export function templateOptions(template: DesignTemplate) {
  const recipe = recipes[template];
  return {
    mode: template === 'night' || template === 'glassNight' ? 'dark' : 'light',
    density: recipe.density,
    font: recipe.font,
    material: recipe.material ?? 'solid',
    verticalAlign: 'middle',
  } as const;
}

/** Resolve without consulting browser globals. For a live system preference use useDesignTheme. */
export function buildDesignTheme(design: GridDesign, systemMode: Mode = 'light'): GridTheme {
  validate(design);
  const recipe = recipes[design.template];
  const defaults = templateOptions(design.template);
  const mode = design.mode === 'system' ? systemMode : design.mode ?? defaults.mode;
  const [paper, heading, highlight] = recipe[mode];
  const density = design.density ?? defaults.density;
  const metrics = getDensity(density);
  const fontSize = design.fontSize ?? recipe.size;
  const line = wrapLineHeight(fontSize);
  const padding = { compact: 2, comfortable: 3, spacious: 6 }[density];
  const ink = design.template === 'print'
    ? mode === 'dark' ? '#f4f4f4' : '#111111'
    : mode === 'dark' ? '#f4f7fc' : '#142030';
  const accent = readable(design.accent ?? highlight, paper, 3.6);
  const secondary = mix(paper, ink, .08);
  const rule = design.lines ? { subtle: .12, normal: .25, strong: .48 }[design.lines] : recipe.rule;
  const levels = Array.from({ length: Math.max(1, design.headerLevels?.length ?? 0) }, (_, i) => {
    const custom = design.headerLevels?.[i];
    const background = custom?.background ?? (i === 0 ? heading : secondary);
    return {
      ...custom, background, color: readable(custom?.color ?? ink, background),
      fontWeight: custom?.fontWeight ?? (i === 0 ? 600 : 400),
    } satisfies HeaderLevelStyle;
  });
  return buildTheme({
    palette: mode, density, fontFamily: families[design.font ?? defaults.font],
    overrides: {
      borderRadius: design.borderRadius ?? recipe.radius,
      material: design.material ?? defaults.material, reduceTransparency: design.reduceTransparency,
      cellPadding: design.cellPadding, verticalAlign: design.verticalAlign,
      useThemeSizing: true, fontSize, defaultRowHeight: Math.max(metrics.defaultRowHeight, line + 2 * padding),
      rowHeaderWidth: Math.max(metrics.rowHeaderWidth, 3 * fontSize),
      colHeaderHeight: Math.max(metrics.colHeaderHeight, line + 2 * padding),
      headerPaddingY: padding, headerLineHeight: line, headerLevels: levels,
      background: paper, textColor: ink, gridLineColor: mix(paper, ink, rule),
      headerBackground: secondary, headerTextColor: ink, headerGridLineColor: mix(paper, ink, rule + .07),
      selectionFill: 'rgba(' + rgb(accent).join(', ') + ', 0.12)', activeBorder: accent, selectionBorder: accent,
      placeholderColor: mix(paper, ink, .7), commentMarkerColor: mode === 'light' ? '#b62328' : '#ff958e',
      summaryRowBackground: secondary, summaryRowTextColor: ink,
    },
  });
}

const media = '(prefers-color-scheme: dark)';
const light = () => 'light' as const;
const system = (): Mode => window.matchMedia?.(media).matches ? 'dark' : 'light';
function subscribe(listener: () => void) {
  const query = window.matchMedia?.(media);
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
}
const idle = () => () => {};

/** Only a system-mode design subscribes. Server and first hydration snapshots agree. */
export function useDesignTheme(design?: GridDesign): GridTheme {
  const follow = design?.mode === 'system';
  const mode = useSyncExternalStore(follow ? subscribe : idle, follow ? system : light, light);
  return useMemo(() => design ? buildDesignTheme(design, mode) : defaultTheme, [design, mode]);
}
