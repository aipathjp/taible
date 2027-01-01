import { describe, expect, it, vi } from 'vitest';
import {
  DataView, SortModel, sortPhysicalOrder, validateSortConfigs, type SortConfig,
} from './index.js';

const order = (values: unknown[], config: Partial<SortConfig> = {}) =>
  sortPhysicalOrder(values.length, r => values[r], [{ col: 0, direction: 'asc', ...config }]);

describe('sort projections', () => {
  it('keeps null, undefined and empty strings last in both directions, separate from false and zero', () => {
    const values = [null, 0, '', '0', false, undefined, 2];
    expect(order(values)).toEqual([1, 6, 4, 3, 0, 2, 5]);
    expect(order(values, { direction: 'desc' })).toEqual([3, 4, 6, 1, 0, 2, 5]);
    expect(order([0, null, '3', 2, '12', true, 'invalid', ' '], { mode: 'number' })).toEqual([0, 3, 2, 4, 5, 6, 7, 1]);
    expect(order([null, 2, 2, false, NaN, 1], { mode: 'number', direction: 'desc' })).toEqual([1, 2, 5, 3, 4, 0]);
  });

  it('groups ISO, slash and serial dates by day and keeps invalid dates behind valid ones', () => {
    const values = ['2024-10-01', '2024/2/29', '2024-02-29', '2023-02-29', 61, '', 'error'];
    expect(order(values, { mode: 'date' })).toEqual([4, 1, 2, 0, 3, 6, 5]);
    expect(order(values, { mode: 'date', direction: 'desc' })).toEqual([0, 1, 2, 4, 3, 6, 5]);
  });

  it('supports case, natural and localized text, with physical order as the final tie-breaker', () => {
    expect(order(['b', 'a', 'A', 'B'])).toEqual([1, 2, 0, 3]);
    expect(order(['b', 'a', 'A', 'B'], { mode: 'text', caseSensitive: true })).toEqual([2, 3, 1, 0]);
    expect(order([10, 2], { mode: 'text' })).toEqual([0, 1]);
    expect(order(['部品10', '部品2', '部品1', '部品02'], { mode: 'natural' })).toEqual([2, 1, 3, 0]);
    expect(order(['う','あ','い'], { mode: 'text', locale: 'ja', caseSensitive: true })).toEqual([1, 2, 0]);
    expect(order(['A','a','B'], { mode: 'display', locale: 'en' })).toEqual([0, 1, 2]);
    const compared: string[] = [];
    sortPhysicalOrder(3, r => ['Abc', 'aBc', 'A'][r], [{ col: 0, direction: 'asc' }], () => (a,b) => {
      compared.push(String(a),String(b));
      return String(a).length - String(b).length;
    });
    expect(compared).toContain('Abc');
    expect(compared).toContain('aBc');
  });

  it('matches the custom list on display labels and keeps unlisted values after the list', () => {
    const labels = ['done', 'Started', 'pending', 'done', 'Started', 'other'];
    const display = vi.fn((r: number) => labels[r]!);
    const key: SortConfig = { col: 0, direction: 'asc', customOrder: ['started', 'done'] };
    const sort = () => sortPhysicalOrder(labels.length, r => r, [key], undefined, { display });
    expect(sort()).toEqual([1, 4, 0, 3, 2, 5]);
    expect(display).toHaveBeenCalledTimes(6);
    key.direction = 'desc';
    expect(sort()).toEqual([0, 3, 1, 4, 5, 2]);
    key.mode = 'display';
    expect(sort()).toEqual([0, 3, 1, 4, 2, 5]);
    expect(order(['X', 'Y', 'x'], { customOrder: ['x', 'X'], caseSensitive: true })).toEqual([2, 0, 1]);
    expect(order(['Z', 'b', 'a'], { mode: 'display' })).toEqual([2, 1, 0]);
  });

  it('orders fills first, icons last and uses later keys only for ties', () => {
    const format = (r: number) => ({ background: r === 1 || r === 3 ? '#abc' : '#def', icon: r === 0 ? 'traffic:2:3' : 'traffic:0:3' });
    const keys: SortConfig[] = [
      { col: 0, direction: 'asc', format: { kind: 'background', value: '#abc' } },
      { col: 0, direction: 'desc', format: { kind: 'icon', value: 'traffic:2:3' } },
      { col: 0, direction: 'desc' },
    ];
    expect(sortPhysicalOrder(5, r => r, keys, undefined, { format })).toEqual([3, 1, 4, 2, 0]);
    expect(sortPhysicalOrder(2, r => r, [keys[0]!])).toEqual([0, 1]);
    const data = new DataView(3, 1);
    const display = (r: number) => ['z', '', 'a'][r]!;
    data.applySort(r => r, [{ col: 0, direction: 'asc', mode: 'display' }], { display });
    expect(data.rows.getOrder()).toEqual([2, 0, 1]);
    data.applyFilter(r => r, [{ col: 0, conditions: [], auto: { conditions: [{ kind: 'text', op: 'equals', text: 'a' }] } }], { display });
    expect(data.getRowCount()).toBe(1);
    expect(data.toPhysical(0, 0).row).toBe(2);
  });

  it('allows 64 distinct levels, evaluates each once per remaining candidate and skips resolved ties', () => {
    const levels: SortConfig[] = Array.from({ length: 64 }, (_, col) => ({ col, direction: 'asc' }));
    const read = vi.fn((row: number, col: number) => col === 63 ? -row : 0);
    expect(sortPhysicalOrder(3, read, levels)).toEqual([2, 1, 0]);
    expect(read).toHaveBeenCalledTimes(64 * 3);
    const model = new SortModel();
    model.setConfigs(levels);
    expect(() => model.toggle(64, true)).toThrow(TypeError);
    expect(model.getConfigs()).toEqual(levels);
    const count = 250_000;
    let reads = 0;
    const result = sortPhysicalOrder(count, row => { reads++; return count - row; }, levels);
    expect(reads).toBe(count);
    expect(result[0]).toBe(count - 1);
    expect(result.at(-1)).toBe(0);
    expect(() => sortPhysicalOrder(-1, read, levels)).toThrow(TypeError);
  });

  it('rejects invalid keys, duplicated priorities and user-supplied callbacks before source access', () => {
    const first: SortConfig = { col: 0, direction: 'asc' };
    const color: SortConfig = { ...first, format: { kind: 'color', value: '#000' } };
    const getter = vi.fn();
    const source = vi.fn();
    const invalid: unknown[] = [
      null, {}, [first, first], [color, color], Object.assign([], { length: 65 }),
      [Object.defineProperty({ ...first }, 'col', { get: getter })],
      ...[
        { col: -1 }, { col: 0.5 }, { direction: 'bad' }, { mode: 'foo' }, { caseSensitive: null },
        { locale: 'xx' }, { format: { kind: 'icon', value: '' } }, { compare: () => 1 }, { customOrder: [1] },
        { customOrder: [''] }, { customOrder: [] }, { customOrder: ['A', 'a'] },
        { customOrder: ['x'.repeat(513)] }, { customOrder: new Array(10_001) },
        { customOrder: ['A'], format: color.format },
      ].map(patch => [{ ...first, ...patch }]),
    ];
    for (const item of invalid) expect(() => sortPhysicalOrder(3, source, item as SortConfig[])).toThrow(TypeError);
    expect(() => validateSortConfigs([first], 0)).toThrow(TypeError);
    expect(() => validateSortConfigs([first], -1)).toThrow(TypeError);
    expect(source).not.toHaveBeenCalled();
    expect(getter).not.toHaveBeenCalled();
    const entries = ['x', 'y'];
    const checked = validateSortConfigs([color, { ...first, customOrder: entries }], 1);
    entries.reverse();
    color.format!.value = 'changed';
    expect(checked[0]!.format?.value).toBe('#000');
    expect(checked[1]!.customOrder).toEqual(['x', 'y']);
  });
});
