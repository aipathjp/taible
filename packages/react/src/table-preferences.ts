import { buildDesignTheme, checkObject, designRules, deserializeDesign, type DesignTemplate } from './design.js';
import { allowedColumns, tablePresentation, type TablePresentationSettings } from './table-presentation.js';

/** Pure appearance, without query terms, view IDs, data, privileges or destinations. */
export type TablePreferences = Omit<TablePresentationSettings, 'analysis' | 'viewPreset' | 'template'> & {
  template?: DesignTemplate;
};
export type PreferenceField = keyof TablePreferences;
export type PreferenceSource = 'product' | 'organization' | 'screen' | 'table' | 'personal';

export interface PreferenceScope {
  tenant: string;
  user: string;
  screen: string;
  table: string;
  schemaVersion: string;
  permissionVersion: string;
}
export interface PreferencePolicy {
  scope: PreferenceScope;
  /** Current authorized stable leaf IDs, never positions. */
  columns: readonly string[];
  organization?: TablePreferences;
  screen?: TablePreferences;
  table?: TablePreferences;
  /** These settings must be supplied by the organization. */
  locked?: readonly PreferenceField[];
  maxVisibleRows?: number;
  maxFontSize?: number;
}

const scopeFields = ['tenant', 'user', 'screen', 'table', 'schemaVersion', 'permissionVersion'] as const;
const keys = [...Object.keys(designRules), 'layout', 'showRowNumbers', 'includeHeaders',
  'fixedHeaders', 'maxVisibleRows', 'columnRoles'] as PreferenceField[];
const safeId = (value: unknown) => typeof value === 'string' && /^[\p{L}\p{N}_-]{1,96}$/u.test(value);
const requireValid = (ok: unknown) => { if (!ok) throw new TypeError('Invalid or unauthorized table preferences'); };
const clone = <T>(input: T): T => JSON.parse(JSON.stringify(input)) as T;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const properties = Object.fromEntries(keys.map(key => [key, () => true]));

/** Hosts supply opaque non-secret IDs. Never use titles, search terms or access tokens. */
export function tablePreferenceKey(scope: PreferenceScope): string {
  checkObject(scope, Object.fromEntries(scopeFields.map(key => [key, safeId])));
  requireValid(scopeFields.every(key => Object.hasOwn(scope, key)));
  return 'taible.preferences.v2/' + scopeFields.map(key => scope[key]).join('/');
}

function checked(input: TablePreferences, columns: readonly string[]): TablePreferences {
  checkObject(input, properties);
  const allowed = allowedColumns(columns);
  requireValid([...allowed].every(safeId));
  // Reuse all presentation validators including nested role, color and spacing rules.
  tablePresentation(input, columns);
  requireValid(input.maxVisibleRows === undefined || input.maxVisibleRows <= 1000);
  requireValid(input.columnRoles === undefined || input.columnRoles.length <= 128);
  const output = Object.fromEntries(keys.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
  return clone(output);
}

function bounded(text: string) {
  if (typeof text !== 'string' || text.length > 16_384 || new TextEncoder().encode(text).length > 16_384) {
    throw new RangeError('Table preferences must fit in 16 KiB');
  }
  return text;
}

/** Omit the scope when sharing a portable file. For private storage, supply
 * the live scope on both write and read, in addition to partitioning the key. */
export function serializeTablePreferences(
  settings: TablePreferences, columns: readonly string[], scope?: PreferenceScope,
): string {
  if (scope) tablePreferenceKey(scope);
  return bounded(JSON.stringify({ version: 2, scope, settings: checked(settings, columns) }));
}

export function deserializeTablePreferences(json: string, columns: readonly string[], scope?: PreferenceScope) {
  const raw = JSON.parse(bounded(json));
  if (!scope && raw?.version === 1) return { version: 1, settings: checked(deserializeDesign(json), columns) };
  checkObject(raw, {
    version: value => value === 2, settings: value => !!value,
    scope: value => !!scope && tablePreferenceKey(value as PreferenceScope) === tablePreferenceKey(scope),
  });
  requireValid(raw.version === 2 && !!scope === Object.hasOwn(raw, 'scope'));
  const settings = checked(raw.settings, columns);
  // None of the validated keys, identifiers or values can include a colon.
  // Duplicate keys, including escaped spellings, leave an extra separator.
  requireValid(json.split(':').length === JSON.stringify(raw).split(':').length);
  return { version: 2, settings };
}

const defaults: TablePreferences = {
  template: 'minimal', layout: 'wrap', showRowNumbers: true, includeHeaders: false, fixedHeaders: false,
};

/** Organization locks and ceilings apply equally to imported and approved AI
 * settings. Resolve presentation only after the host has authorized its rows. */
export function resolveTablePreferences(policy: PreferencePolicy, personal: TablePreferences = {}) {
  const key = tablePreferenceKey(policy.scope);
  const { columns, organization = {}, screen = {}, table = {}, locked = [], maxVisibleRows = 1000, maxFontSize = 32 } = policy;
  requireValid(Number.isSafeInteger(maxVisibleRows) && maxVisibleRows > 0 && maxVisibleRows <= 1000);
  requireValid(Number.isSafeInteger(maxFontSize) && maxFontSize >= 10 && maxFontSize <= 32);
  requireValid(new Set(locked).size === locked.length && locked.every(field => keys.includes(field) && Object.hasOwn(organization, field)));
  const settings: TablePreferences = {};
  const sources: Partial<Record<PreferenceField, PreferenceSource>> = {};
  const layers = { product: defaults, organization, screen, table, personal };
  for (const source of Object.keys(layers) as PreferenceSource[]) {
    const layer = checked(layers[source], columns);
    if (layer.maxVisibleRows !== undefined && layer.fixedHeaders === undefined) Object.assign(layer, { fixedHeaders: true });
    for (const field of Object.keys(layer) as PreferenceField[]) {
      if (source !== 'product' && source !== 'organization' && locked.includes(field)) {
        requireValid(same(settings[field], layer[field]));
        continue;
      }
      sources[field] = source;
    }
    const merged = { ...settings, ...layer };
    if (layer.cellPadding) merged.cellPadding = { ...settings.cellPadding, ...layer.cellPadding };
    if (layer.columnRoles) {
      const roles = new Map(settings.columnRoles?.map(item => [item.column, item]));
      for (const item of layer.columnRoles) roles.set(item.column, item);
      merged.columnRoles = [...roles.values()];
    }
    requireValid((merged.maxVisibleRows ?? 0) <= maxVisibleRows && (merged.fontSize ?? 0) <= maxFontSize);
    Object.assign(settings, merged);
  }
  const presentation = tablePresentation(settings, columns);
  if (maxFontSize < 32 && buildDesignTheme(presentation.design).fontSize > maxFontSize) {
    settings.fontSize = maxFontSize;
    sources.fontSize = 'organization';
    presentation.design.fontSize = maxFontSize;
  }
  return { key, settings, sources, presentation };
}

/** A bad or previously authorized browser snapshot cannot restore hidden columns.
 * Invalid host policy always throws, independently of the saved data. */
export function restoreTablePreferences(policy: PreferencePolicy, json: string | null) {
  const baseline = resolveTablePreferences(policy);
  if (json !== null) {
    try {
      const personal = deserializeTablePreferences(json, policy.columns, policy.scope).settings;
      return { ...resolveTablePreferences(policy, personal), personal, discarded: false };
    } catch {
      return { ...baseline, personal: {}, discarded: true };
    }
  }
  return { ...baseline, personal: {}, discarded: false };
}

/** Compare the full replacement of the personal layer. No persistence or
 * grid mutation occurs here. Re-check the live policy just before approval. */
export function previewTablePreferences(json: string, policy: PreferencePolicy, personal: TablePreferences = {}) {
  const before = resolveTablePreferences(policy, personal);
  const { version, settings } = deserializeTablePreferences(json, policy.columns);
  const after = resolveTablePreferences(policy, settings);
  const changes = keys.filter(field => !same(before.settings[field], after.settings[field])).map(field => ({
    field, before: before.settings[field], after: after.settings[field], source: after.sources[field],
  }));
  Object.freeze(changes);
  const snapshot = JSON.stringify([policy, personal]);
  return {
    version, changes, preview: after,
    confirm(approved: boolean, live = policy, current = personal): TablePreferences | null {
      if (approved !== true || changes.length === 0) return null;
      resolveTablePreferences(live, current);
      requireValid(snapshot === JSON.stringify([live, current]));
      resolveTablePreferences(live, settings);
      return clone(settings);
    },
  };
}
