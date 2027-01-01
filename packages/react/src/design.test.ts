import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import {
  buildDesignTheme, defaultTheme, deserializeDesign, designTemplates, serializeDesign, useDesignTheme,
  type GridDesign,
} from './index.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function channels(hex: string) {
  return hex.slice(1).match(/../g)!.map(n => Number.parseInt(n, 16));
}
function brightness(hex: string) {
  return channels(hex).reduce((sum, byte, i) => {
    const value = byte / 255;
    const linear = value > .04045 ? ((value + .055) / 1.055) ** 2.4 : value / 12.92;
    return sum + linear * [.2126, .7152, .0722][i]!;
  }, .05);
}
function contrast(a: string, b: string) {
  return Math.max(brightness(a) / brightness(b), brightness(b) / brightness(a));
}
function overlay(surface: string, rgba: string) {
  const [r, g, b, alpha] = rgba.slice(5, -1).split(',').map(Number);
  return '#' + channels(surface).map((v, i) =>
    Math.round(v + ([r, g, b][i]! - v) * alpha!).toString(16).padStart(2, '0')).join('');
}

describe('grid designs', () => {
  it('keeps all eighteen templates legible on both surfaces and at every density', () => {
    expect(designTemplates).toHaveLength(18);
    for (const template of designTemplates) {
      const natural = buildDesignTheme({ template });
      expect(natural).toEqual(buildDesignTheme({ template, mode: template === 'night' || template === 'glassNight' ? 'dark' : 'light' }));
      for (const mode of ['light', 'dark'] as const) {
        const theme = buildDesignTheme({ template, mode });
        const selected = overlay(theme.background, theme.selectionFill);
        expect(contrast(theme.textColor, theme.background)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(theme.textColor, selected)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(theme.headerTextColor, theme.headerBackground)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(theme.activeBorder, theme.background)).toBeGreaterThanOrEqual(3);
        expect(contrast(theme.selectionBorder, selected)).toBeGreaterThanOrEqual(3);
        expect(contrast(theme.placeholderColor!, theme.background)).toBeGreaterThanOrEqual(4.5);
        for (const level of theme.headerLevels!) {
          expect(contrast(level.color!, level.background!)).toBeGreaterThanOrEqual(4.5);
        }
        for (const density of ['compact', 'comfortable', 'spacious'] as const) {
          for (const fontSize of [10, 13, 18, 32]) {
            const style = buildDesignTheme({ template, mode, density, fontSize });
            expect(style.defaultRowHeight).toBeGreaterThanOrEqual(Math.round(fontSize * 1.4) + 4);
            expect(style.colHeaderHeight).toBeGreaterThanOrEqual(style.headerLineHeight! + style.headerPaddingY! * 2);
            expect(style.fontSize).toBe(fontSize);
            expect(style.background).toBe(theme.background);
          }
        }
      }
    }
  });

  it('combines custom header levels and enforces contrast on requested colors', () => {
    const design: GridDesign = {
      template: 'accessible', font: 'mono', mode: 'system', density: 'compact', fontSize: 20, accent: '#FFFFFF',
      headerLevels: [
        { background: '#F5F5F5', color: '#ededed', align: 'left', fontWeight: 500 },
        { background: '#162030', color: '#222222', align: 'center' },
        { color: '#141414', align: 'right', fontWeight: 700 },
      ],
    };
    expect(deserializeDesign(serializeDesign(design))).toEqual(design);
    const theme = buildDesignTheme(design);
    expect(theme.fontFamily).toContain('monospace');
    expect(theme.activeBorder).toBe('#000000');
    expect(theme.headerLevels![0]).toMatchObject({ color: '#000000', align: 'left', fontWeight: 500 });
    expect(theme.headerLevels![1]).toMatchObject({ color: '#ffffff', align: 'center', fontWeight: 400 });
    expect(theme.headerLevels![2]).toMatchObject({ color: '#141414', align: 'right', fontWeight: 700 });
    expect(theme.background).not.toBe(buildDesignTheme(design, 'dark').background);
  });

  it('only accepts a bounded, versioned presentation object, even with duplicate or inherited fields', () => {
    const raw = serializeDesign({ template: 'sales' });
    expect(JSON.parse(raw)).toEqual({ version: 1, template: 'sales' });
    expect(deserializeDesign(raw.padEnd(8192))).toEqual({ template: 'sales' });
    for (const invalid of [
      '[]', 'null', 'x', '{}', raw.padEnd(8193), '{"version":2,"template":"sales"}',
      '{"version":1,"template":"unknown","templa\\u0074e":"sales"}',
      '{"version":1,"template":"sales","__proto__":{}}',
    ]) expect(() => deserializeDesign(invalid)).toThrow();
    expect(() => deserializeDesign(42 as unknown as string)).toThrow();
    const untouched = vi.fn();
    const getter = Object.defineProperty({ template: 'sales' }, 'mode', { get: untouched, enumerable: true });
    const list = Object.defineProperty([{}], 0, { get: untouched });
    const bad = [null, [], 1, Object.create({ template: 'sales' }), {}, getter, ...[
      { [Symbol()]: 1 }, { constructor: 'name' }, { template: 'unknown' }, { rows: [] }, { editable: true },
      { accent: 'url(anything)' }, { accent: 10 }, { mode: 1 }, { density: 'large' }, { font: 'custom' },
      { fontSize: 9 }, { fontSize: 33 }, { fontSize: 12.4 }, { fontSize: '12' }, { headerLevels: null },
      { headerLevels: Array(17).fill({}) }, { headerLevels: Array(2) }, { headerLevels: list },
      { headerLevels: Object.assign(Array(1), { extra: true }) }, { headerLevels: [null] },
      { headerLevels: [{ background: 'red' }] }, { headerLevels: [{ align: 'end' }] },
      { headerLevels: [{ fontWeight: 650 }] }, { headerLevels: [{ css: 'x' }] },
    ].map(extra => ({ template: 'sales', ...extra }))];
    for (const design of bad) {
      expect(() => serializeDesign(design as GridDesign)).toThrow();
      expect(() => buildDesignTheme(design as GridDesign)).toThrow();
    }
    expect(untouched).not.toHaveBeenCalled();
  });

  it('tracks system changes only while requested and detaches on unmount', () => {
    const query = Object.assign(new EventTarget(), { matches: true });
    const add = vi.spyOn(query, 'addEventListener');
    const remove = vi.spyOn(query, 'removeEventListener');
    const media = vi.fn(() => query);
    vi.stubGlobal('matchMedia', media);
    const { result, rerender, unmount } = renderHook((design: GridDesign | undefined) => useDesignTheme(design));
    expect(result.current).toBe(defaultTheme);
    expect(media).not.toHaveBeenCalled();
    rerender({ template: 'factory', mode: 'system' });
    expect(media).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
    expect(result.current).toEqual(buildDesignTheme({ template: 'factory', mode: 'dark' }));
    act(() => {
      query.matches = false;
      query.dispatchEvent(new Event('change'));
    });
    expect(result.current).toEqual(buildDesignTheme({ template: 'factory' }));
    rerender({ template: 'night' });
    expect(remove).toHaveBeenCalledTimes(1);
    rerender({ template: 'sales', mode: 'system' });
    unmount();
    expect(add).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('uses light mode without a media query implementation', () => {
    vi.stubGlobal('matchMedia', undefined);
    const { result } = renderHook(() => useDesignTheme({ template: 'night', mode: 'system' }));
    expect(result.current).toEqual(buildDesignTheme({ template: 'night', mode: 'light' }));
  });
});
