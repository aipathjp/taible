import { describe, expect, it, vi } from 'vitest';
import {
  buildDesignTheme, serializeDesign, tablePreferenceKey, serializeTablePreferences,
  deserializeTablePreferences, resolveTablePreferences, previewTablePreferences, restoreTablePreferences,
  type PreferencePolicy, type PreferenceScope, type TablePreferences,
} from './index.js';

const scope: PreferenceScope = {
  tenant: 'org', user: 'viewer', screen: 'orders', table: 'orderLines', schemaVersion: '2', permissionVersion: '7',
};
const columns = ['name', 'id', 'date'];
const policy: PreferencePolicy = {
  columns, scope, organization: { mode: 'light', density: 'compact', cellPadding: { left: 8 },
    columnRoles: [{ column: 'name', role: 'name' }] },
  screen: { template: 'inspection', mode: 'dark' }, table: { layout: 'tabs', showRowNumbers: true, maxVisibleRows: 8 },
  locked: ['density'], maxVisibleRows: 24, maxFontSize: 20,
};
const favorite: TablePreferences = {
  template: 'liquidGlass', fontSize: 16, cellPadding: { bottom: 6 }, verticalAlign: 'bottom',
  borderRadius: 12, columnRoles: [{ column: 'id', role: 'code' }], fixedHeaders: true, maxVisibleRows: 12,
};

describe('versioned table preferences', () => {
  it('exports stable field IDs without scope, shifts positions safely and keeps effective sources', () => {
    const json = serializeTablePreferences(favorite, columns);
    expect(JSON.parse(json)).toEqual({ version: 2, settings: favorite });
    const imported = deserializeTablePreferences(json, columns.slice().reverse());
    expect(imported.settings).toEqual(favorite);
    expect(serializeTablePreferences(imported.settings, columns)).toBe(json);
    const { sources, settings, presentation } = resolveTablePreferences(policy, favorite);
    expect(sources).toMatchObject({
      layout: 'table', density: 'organization', mode: 'screen', includeHeaders: 'product', maxVisibleRows: 'personal',
    });
    expect(settings.cellPadding).toEqual({ left: 8, bottom: 6 });
    expect(presentation.columnSizing.rules).toEqual({ name: 'name', id: 'code' });
    expect(presentation.bodyScroll).toEqual({ maxVisibleRows: 12 });
    expect(buildDesignTheme(presentation.design)).toMatchObject({ fontSize: 16, borderRadius: 12 });
    expect(resolveTablePreferences(policy, { density: 'compact' }).sources.density).toBe('organization');
    expect(resolveTablePreferences({ scope, columns, maxFontSize: 10 }).presentation.design.fontSize).toBe(10);
  });

  it('migrates an explicitly imported appearance file and checks fresh authority before applying the diff', () => {
    const json = serializeDesign({ template: 'night', mode: 'dark', borderRadius: 4 });
    const view = previewTablePreferences(json, policy, favorite);
    expect(view.version).toBe(1);
    expect(view.changes).toContainEqual({ field: 'template', before: 'liquidGlass', after: 'night', source: 'personal' });
    expect(view.changes).toContainEqual({ field: 'maxVisibleRows', before: 12, after: 8, source: 'table' });
    expect(view.confirm(false)).toBeNull();
    expect(view.confirm(true)).toEqual({ template: 'night', mode: 'dark', borderRadius: 4 });
    expect(() => view.confirm(true, { ...policy, scope: { ...scope, user: 'other' } })).toThrow();
    expect(() => view.confirm(true, policy, {})).toThrow();
    expect(() => view.confirm(true, { ...policy, maxVisibleRows: 18 })).toThrow();
    const equal = previewTablePreferences(serializeTablePreferences({}, columns), policy);
    expect(equal.changes).toEqual([]);
    expect(equal.confirm(true)).toBeNull();
    expect(restoreTablePreferences(policy, json).discarded).toBe(true);
  });

  it('restores only within the original partition, dropping invalid or expired snapshots as a whole', () => {
    const saved = serializeTablePreferences(favorite, columns, scope);
    const complete = restoreTablePreferences(policy, saved);
    expect(complete.discarded).toBe(false);
    expect(complete.personal).toEqual(favorite);
    expect(() => deserializeTablePreferences(saved, columns)).toThrow();
    for (const field of Object.keys(scope)) {
      const other = { ...scope, [field]: 'different' };
      expect(tablePreferenceKey(other)).not.toBe(tablePreferenceKey(scope));
      const restored = restoreTablePreferences({ ...policy, scope: other }, saved);
      expect(restored.discarded).toBe(true);
      expect(restored.presentation.design.template).toBe('inspection');
    }
    expect(restoreTablePreferences({ ...policy, columns: ['name'] }, saved).discarded).toBe(true);
    expect(restoreTablePreferences(policy, '{').discarded).toBe(true);
    const reset = restoreTablePreferences(policy, null);
    expect(reset.discarded).toBe(false);
    expect(reset.personal).toEqual({});
    expect(reset.presentation.bodyScroll).toEqual({ maxVisibleRows: 8 });
    expect(() => tablePreferenceKey({ ...scope, table: 'a/b' })).toThrow();
    expect(() => tablePreferenceKey(JSON.parse('{}'))).toThrow();
  });

  it('rejects invalid limits, implicit unlocks and out-of-policy manual or AI edits', () => {
    for (const patch of [
      { density: 'spacious' }, { fontSize: 21 }, { maxVisibleRows: 25 },
      { maxVisibleRows: 1001 }, { columnRoles: [{ column: 'missing', role: 'note' }] },
    ] as const) expect(() => resolveTablePreferences(policy, patch)).toThrow();
    expect(() => resolveTablePreferences({ ...policy, screen: { density: 'comfortable' } })).toThrow();
    expect(() => resolveTablePreferences({
      scope, columns, organization: { fixedHeaders: false }, locked: ['fixedHeaders'],
    }, { maxVisibleRows: 8 })).toThrow();
    expect(() => resolveTablePreferences({ ...policy, maxFontSize: 33 })).toThrow();
    expect(() => resolveTablePreferences({ ...policy, maxVisibleRows: 0 })).toThrow();
    expect(() => resolveTablePreferences({ ...policy, locked: ['density', 'density'] })).toThrow();
    expect(() => resolveTablePreferences({ ...policy, locked: ['template'] })).toThrow();
    expect(() => resolveTablePreferences({ ...policy, columns: ['x:y'] })).toThrow();
    expect(() => previewTablePreferences(serializeTablePreferences({ density: 'spacious' }, columns), policy)).toThrow();
    const mutable = { ...policy };
    const staged = previewTablePreferences(serializeTablePreferences(favorite, columns), mutable);
    mutable.maxVisibleRows = 10;
    expect(() => staged.confirm(true)).toThrow();
  });

  it('does not ingest data, access metadata or executable settings and refuses duplicate keys and oversized files', () => {
    const read = vi.fn();
    expect(() => serializeTablePreferences(Object.defineProperty({}, 'mode', { enumerable: true, get: read }), columns)).toThrow();
    expect(read).not.toHaveBeenCalled();
    for (const json of [
      'null', '{}', '{"version":3,"settings":{}}', '{"version":2}', '{"settings":{}}',
      '{"version":2,"settings":{"mode":"dark","\\u006dode":"light"}}',
      '{"version":2,"settings":{},"settings":{}}',
      '{"version":2,"settings":{"columnRoles":[{"column":"name","role":"code"},{"column":"name","role":"name"}]}}',
      '{"version":2,"settings":{"columnRoles":[{"column":1,"role":"amount"}]}}',
      '{"version":2,"settings":{"template":"unknown"}}',
      '{"version":2,"settings":{"__proto__":{}}}',
      '{"version":2,"settings":{"template":"minimal","mode":"light"},"scope":{}}',
      ' '.repeat(16385), '列'.repeat(6000),
    ]) expect(() => deserializeTablePreferences(json, columns)).toThrow();
    for (const key of ['rows', 'analysis', 'filter', 'viewPreset', 'token', 'permissions', 'callback', 'url', 'command']) {
      expect(() => serializeTablePreferences({ [key]: 'no' }, columns)).toThrow();
    }
    const ids = Array.from({ length: 129 }, (_, i) => 'id' + i);
    expect(() => serializeTablePreferences({ columnRoles: ids.map(column => ({ column, role: 'code' })) }, ids)).toThrow();
  });
});
