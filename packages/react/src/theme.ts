/** Visual theme for the canvas-rendered grid. All values are plain data so a
 * theme can be serialized, overridden, or swapped at runtime. */

import type { CellPadding, VerticalAlign } from '@ai-path/tb-core';
import { checkSurface, type GridMaterial } from './surface.js';
import { checkCellLayout } from './cell-layout.js';
import { palettes, type ColorPalette, type PaletteName } from './palette.js';
import { densityPresets, type Density, type DensityTokens } from './density.js';

/** Default color of the cell-comment corner marker (Excel-like red). */
export const DEFAULT_COMMENT_MARKER_COLOR = '#d64545';

/** Default color of empty-cell placeholder hints (muted grey). */
export const DEFAULT_PLACEHOLDER_COLOR = '#9aa5b1';

/** A header stripe, indexed by depth, with zero at the top. */
export interface HeaderLevelStyle {
  background?: string;
  color?: string;
  fontWeight?: 400 | 500 | 600 | 700;
  align?: 'left' | 'center' | 'right';
}

export interface GridTheme {
  /** Outer corner radius in CSS pixels (0–32). Data and editors remain rectangular. */
  borderRadius?: number;
  /** Visual treatment for table surfaces, headers and controls. Text and explicit cell colors stay crisp. */
  material?: GridMaterial;
  /** Always render solid surfaces, independent of OS preferences. */
  reduceTransparency?: boolean;
  /** Use this theme's row height and number gutter without persisting view changes. */
  useThemeSizing?: boolean;
  /** Per-level styling for column headers. Deeper bands fall back to header colors. */
  headerLevels?: readonly HeaderLevelStyle[];
  fontFamily: string;
  fontSize: number;
  textColor: string;
  background: string;
  gridLineColor: string;
  headerBackground: string;
  headerTextColor: string;
  headerGridLineColor: string;
  selectionFill: string;
  selectionBorder: string;
  activeBorder: string;
  readOnlyCellBackground?: string;
  editableCellBackground?: string;
  /** Color of the comment marker triangle in a cell's top-right corner. */
  commentMarkerColor?: string;
  /** Color of empty-cell placeholder hints. Defaults to
   *  {@link DEFAULT_PLACEHOLDER_COLOR}. */
  placeholderColor?: string;
  /** Background of pinned summary (footer) rows; header background when unset. */
  summaryRowBackground?: string;
  /** Text color of pinned summary (footer) rows; the base text color when unset. */
  summaryRowTextColor?: string;
  /** Horizontal fallback for unspecified left and right text insets. */
  cellPaddingX: number;
  /** Applies to data cells, independently of header padding. */
  cellPadding?: CellPadding;
  /** Defaults to middle. Aligns the text block within the padded box. */
  verticalAlign?: VerticalAlign;
  rowHeaderWidth: number;
  colHeaderHeight: number;
  defaultRowHeight: number;
  defaultColWidth: number;
  /**
   * Line height (px) for header labels. Multi-line labels (`"\n"` in
   * `headerName`) expand their header row by this much per extra line.
   * Optional so pre-existing theme objects stay valid; defaults to
   * {@link DEFAULT_HEADER_LINE_HEIGHT}.
   */
  headerLineHeight?: number;
  /**
   * Vertical padding (px) inside header cells. Also reserved when a header
   * row auto-expands for multi-line labels. Defaults to
   * {@link DEFAULT_HEADER_PADDING_Y}.
   */
  headerPaddingY?: number;
}

/** Default {@link GridTheme.headerLineHeight} (px per header label line). */
export const DEFAULT_HEADER_LINE_HEIGHT = 16;
/** Default {@link GridTheme.headerPaddingY} (px above/below header labels). */
export const DEFAULT_HEADER_PADDING_Y = 3;

export const defaultTheme: GridTheme = {
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontSize: 13,
  textColor: '#1f2933',
  background: '#ffffff',
  gridLineColor: '#e4e7eb',
  headerBackground: '#f5f7fa',
  headerTextColor: '#52606d',
  headerGridLineColor: '#cbd2d9',
  selectionFill: 'rgba(37, 99, 235, 0.12)',
  selectionBorder: '#2563eb',
  activeBorder: '#2563eb',
  readOnlyCellBackground: undefined,
  editableCellBackground: undefined,
  commentMarkerColor: DEFAULT_COMMENT_MARKER_COLOR,
  placeholderColor: DEFAULT_PLACEHOLDER_COLOR,
  summaryRowBackground: undefined,
  summaryRowTextColor: undefined,
  cellPaddingX: 6,
  rowHeaderWidth: 48,
  colHeaderHeight: 24,
  defaultRowHeight: 24,
  defaultColWidth: 100,
  headerLineHeight: DEFAULT_HEADER_LINE_HEIGHT,
  headerPaddingY: DEFAULT_HEADER_PADDING_Y,
};

/** Apply optional overrides. Individual padding edges inherit from the base theme. */
export function resolveTheme(override?: Partial<GridTheme>, base = defaultTheme): GridTheme {
  if (!override) return base;
  checkCellLayout(override);
  checkSurface(override);
  const theme = { ...base, ...override };
  if (base.cellPadding && override.cellPadding) {
    theme.cellPadding = { ...base.cellPadding, ...override.cellPadding };
  }
  return theme;
}

/** The default font stack, reused by `buildTheme`. */
export const DEFAULT_FONT_FAMILY = defaultTheme.fontFamily;

export interface BuildThemeOptions {
  /** A palette name or an explicit {@link ColorPalette}. Defaults to `light`. */
  palette?: PaletteName | ColorPalette;
  /** A density name or explicit {@link DensityTokens}. Defaults to `comfortable`. */
  density?: Density | DensityTokens;
  /** Font family override. */
  fontFamily?: string;
  /** Final field overrides applied last. */
  overrides?: Partial<GridTheme>;
}

/**
 * Compose a {@link GridTheme} from a palette (colors) × density (spacing) plus
 * an optional font and field overrides. This is the recommended way to build a
 * theme: `buildTheme({ palette: 'dark', density: 'compact' })`.
 */
export function buildTheme(options: BuildThemeOptions = {}): GridTheme {
  if (options.overrides) {
    checkCellLayout(options.overrides);
    checkSurface(options.overrides);
  }
  const palette: ColorPalette =
    typeof options.palette === 'string' ? palettes[options.palette] : options.palette ?? palettes.light;
  const density: DensityTokens =
    typeof options.density === 'string' ? densityPresets[options.density] : options.density ?? densityPresets.comfortable;
  return {
    fontFamily: options.fontFamily ?? DEFAULT_FONT_FAMILY,
    fontSize: density.fontSize,
    cellPaddingX: density.cellPaddingX,
    rowHeaderWidth: density.rowHeaderWidth,
    colHeaderHeight: density.colHeaderHeight,
    defaultRowHeight: density.defaultRowHeight,
    defaultColWidth: density.defaultColWidth,
    readOnlyCellBackground: undefined,
    editableCellBackground: undefined,
    headerLineHeight: DEFAULT_HEADER_LINE_HEIGHT,
    headerPaddingY: DEFAULT_HEADER_PADDING_Y,
    commentMarkerColor: DEFAULT_COMMENT_MARKER_COLOR,
    placeholderColor: DEFAULT_PLACEHOLDER_COLOR,
    summaryRowBackground: undefined,
    summaryRowTextColor: undefined,
    ...palette,
    ...options.overrides,
  };
}

/** Match the font used by the DOM label for both sizing and overflow checks. */
export function headerFont(theme: GridTheme, depth = 0): string {
  const weight = theme.headerLevels?.[depth]?.fontWeight;
  return (weight ? weight + ' ' : '') + theme.fontSize + 'px ' + theme.fontFamily;
}
