import { parseRecordValue, type RecordAudit, type RecordField, type RecordState, type RecordValues, type StoredRecord, type RecordReportScope } from '@ai-path/tb-data';

export const fields = {
  name: { type: 'text', blank: '', maxLength: 60 },
  quantity: { type: 'integer', blank: 0, min: 0, max: 999999 },
  time: { type: 'time', blank: null },
} as const satisfies Record<string, RecordField>;

export const areas = ['北', '東', '南', '西'];
export const sections = ['梱包', '検品', '補充'];
export const labels: Record<RecordState, string> = {
  clean: '保存済み', dirty: '下書き', saving: '保存中', conflict: '競合', failed: '失敗', unknown: '要照合',
};

export interface Screen {
  expiresAt: number;
  revision: number;
  rows: StoredRecord[];
  audit: RecordAudit[];
  scope: string;
}

export function formFields(values: RecordValues): RecordValues {
  return Object.fromEntries(Object.keys(fields).map(name => [name, values[name]!]));
}

export function parseFields(input: RecordValues): RecordValues | null {
  const parsed: Record<string, string | number | boolean | null> = {};
  for (const [key, field] of Object.entries(fields)) {
    const result = parseRecordValue(String(input[key] ?? ''), field);
    if (result.state === 'invalid') return null;
    parsed[key] = result.value;
  }
  return parsed;
}

export function validValues(row: StoredRecord) {
  const v = row.values;
  const parsed = parseFields(v);
  return parsed !== null && Object.keys(fields).every(field => parsed[field] === v[field]) &&
    areas.includes(String(v.area)) && sections.includes(String(v.section));
}

export const code = (key: string) => key.startsWith('new-') ? key.slice(4, 12).toUpperCase() : key;

const initialNames = ['平袋', 'ラベル', '緩衝材', '小箱', '台紙', '封筒', '仕切り板', '送り状'];
export const initialRecords = (): StoredRecord[] => Array.from({ length: 36 }, (_, index) => ({
  key: 'R' + String(index + 1).padStart(3, '0'), revision: 1, deletedAt: null,
  values: {
    name: initialNames[index % initialNames.length]!, quantity: 12 + ((index * 13) % 100),
    time: index % 3 ? '10:30' : '09:00',
    area: areas[index % areas.length]!, section: sections[index % sections.length]!,
    period: index < 24 ? '2027-01' : '2026-12',
    confirmed: index % 9 === 8,
  },
}));

export type BatchPreview = {
  count: number; excluded: number; duplicates: number; locked: number; ticket: string;
};
export function reportScope(
  scope: string, revision: number, period: string, fingerprint: (canonical: string) => string,
): RecordReportScope {
  return {
    scope, connection: 'inventory', revision, complete: true, period, fingerprint,
    fields: ['name', 'quantity', 'time', 'area', 'section', 'confirmed', 'period'],
    row: 'area', column: 'section', measure: 'quantity', missing: 'omit',
  };
}

export type RecordBatch = {
  revision: number;
  operationId: string;
  batch: { key: string; baseRevision: number; changes: RecordValues }[];
};
