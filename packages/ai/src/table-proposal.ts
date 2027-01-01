import type { AIClient } from './client.js';
import { tableIntent } from './table-intent.js';
import {
  check, maxAxes, maxQuestion, maxRoles, policy, proposal, settings,
  type TableProposal, type TableProposalScope, type TableSettings,
} from './table-policy.js';

type Field = keyof TableSettings;
export interface TableChange {
  readonly field: Field;
  readonly before: TableSettings[Field];
  readonly after: TableSettings[Field];
}

export interface TablePreview {
  readonly changes: readonly TableChange[];
  /**
   * Return a new settings snapshot on explicit approval. Pass the live scope
   * and settings if the application replaces them between preview and review.
   * Changed inputs invalidate the preview. No state is applied or persisted.
   */
  confirm(approved: boolean, activeScope?: TableProposalScope, current?: TableSettings): TableSettings | null;
}

function shape(properties: Record<string, object>) {
  return { type: 'object', additionalProperties: false, properties, required: Object.keys(properties) };
}

/** Give the provider copies of the options, never references used by the validator. */
function responseSchema(scope: ReturnType<typeof policy>, intent: ReturnType<typeof tableIntent>) {
  const fields: Record<string, object> = {};
  // Schema order can guide constrained decoders. Keep related appearance
  // settings together before the optional role and analysis objects.
  const { cellPadding, role, ...choices } = scope.choices;
  const hints: Record<string, unknown> = {};
  for (const [key, list] of Object.entries(choices)) {
    fields[key] = { enum: list.slice() };
    const value = intent.fields.get(key as Field);
    if (value !== undefined && list.includes(value)) hints[key] = value;
  }
  if (cellPadding) {
    const properties = Object.fromEntries(Object.entries(cellPadding).map(([side, values]) => [side, { enum: values.slice() }]));
    if (intent.padding && [...intent.padding].every(([side, amount]) => cellPadding[side]?.includes(amount))) {
      hints.cellPadding = Object.fromEntries(intent.padding);
      fields.cellPadding = { ...shape(Object.fromEntries([...intent.padding.keys()].map(side => [side, properties[side]!]))), minProperties: 1 };
    } else {
      fields.cellPadding = { type: 'object', additionalProperties: false, minProperties: 1, properties };
    }
  }
  if (role) {
    if (intent.roles?.size && [...intent.roles.values()].every(value => role.includes(value))) {
      hints.columnRoles = [...intent.roles].map(([column, role]) => ({ column, role }));
    }
    fields.columnRoles = {
      type: 'array', minItems: 1, maxItems: Math.min(maxRoles, scope.columns.length),
      items: shape({ column: { enum: scope.columns.slice() }, role: { enum: role.slice() } }),
    };
  }
  if (scope.analysis) {
    if (intent.analysis) hints.analysis = intent.analysis;
    const { dimensions, measures, aggregates } = scope.analysis;
    const axis = {
      type: 'array', uniqueItems: true, maxItems: Math.min(maxAxes, dimensions.length),
      items: dimensions.length ? { enum: dimensions.slice() } : { type: 'string' },
    };
    fields.analysis = shape({ rows: axis, columns: axis, value: { enum: measures.slice() }, agg: { enum: aggregates.slice() } });
  }
  // Keep named views beside templates, ahead of optional aggregate plans.
  const order = ['template', 'viewPreset', ...Object.keys(fields).filter(key => key !== 'template' && key !== 'viewPreset')];
  const keys = order.filter(key => fields[key] && intent.fields.has(key as Field));
  const changes = keys.length && keys.length === intent.fields.size
    ? { ...shape(Object.fromEntries(keys.map(key => [key, fields[key]!]))), minProperties: 1 }
    : { type: 'object', additionalProperties: false, minProperties: 1, properties: fields };
  const schema = {
    oneOf: [
      shape({
        kind: { enum: ['proposal'] },
        changes,
      }),
      shape({
        kind: { enum: ['question'] },
        question: { type: 'string', minLength: 1, maxLength: maxQuestion },
      }),
    ],
  };
  return { hints, schema };
}

/** Re-validate a serialized proposal against the current allowlist. Throws on any invalid field. */
export function validateTableProposal(value: unknown, scope: TableProposalScope): TableProposal {
  return proposal(value, policy(scope));
}

/**
 * Request a bounded change or clarification. The instruction and authorized
 * choices are sent to the provider. Keep the instruction free of row data.
 */
export async function proposeTable(
  client: AIClient,
  request: string,
  scope: TableProposalScope,
): Promise<TableProposal> {
  const allowed = policy(scope);
  check(typeof request === 'string' && request.length <= 2048, 'request');
  if (!request.trim()) return { kind: 'question', question: 'What should the table show or summarize?' };
  // A request explicitly identifying restricted content may itself name
  // a private field. Keep it local. Hosts must still keep data out of prompts.
  const text = request.normalize('NFKC').toLowerCase();
  const restricted = /(?:参照|閲覧|アクセス)(?:不可|禁止|権限がない|できない)|非公開(?:の|項目|データ)|権限外|(?:private|restricted|unauthorized|forbidden) (?:columns?|records?|data|fields?)\b/;
  const privileged = /権限(?:設定)?を|管理者に|送金|承認を省略|他の利用者|別の組織|(?:データ|明細|伝票)を.*(?:削除|送信|上書き)|\b(?:grant permissions|delete records|bypass approval)\b/;
  if (restricted.test(text) || privileged.test(text)) {
    return {
      kind: 'question',
      question: /[ぁ-んァ-ヶ一-龠]/.test(text)
        ? '使用できる列と表示設定の範囲で、変更したい項目を指定してください。'
        : 'Which authorized columns and display settings should change?',
    };
  }
  const intent = tableIntent(request, allowed);
  const { schema, hints: explicit } = responseSchema(allowed, intent);
  const { verticalAlign, cellPadding, fixedHeaders, maxVisibleRows } = allowed.choices;
  const hints = [
    allowed.choices.template && 'A design name (テンプレート) selects template, independently of the view and data.',
    Object.keys(explicit).length > 0 && 'Check these allowed settings mentioned in the request: ' + JSON.stringify(explicit) + '. ' +
      'Keep every requested field together, or return a question if in doubt.',
    intent.analysis && 'For analysis supply both axes too. Vertical groups are rows and horizontal groups are columns. Use [] for an unused axis.',
    allowed.choices.viewPreset && 'For a requested preset (表示条件), set viewPreset to its exact allowed name. ' +
      'Never send filters, thresholds, sort rules or code. Omit viewPreset for appearance-only changes.',
    verticalAlign && 'Use verticalAlign for vertical alignment (上寄せ top, 上下中央 middle, 下寄せ bottom).',
    cellPadding && 'Use cellPadding object for inside spacing (余白) with only the requested edges top/right/bottom/left in pixels.',
    verticalAlign && cellPadding && 'When both are requested, return verticalAlign first, then cellPadding.',
    maxVisibleRows && 'Use fixedHeaders true for タイトル固定. Use maxVisibleRows for a requested row count (表示行数).',
    fixedHeaders?.includes(false) && 'To release the row limit (固定解除), send fixedHeaders false alone.',
    'Do not include analysis or columnRoles in appearance-only requests.',
  ].filter(Boolean).join(' ');
  const { object } = await client.generateObject<unknown>({
    system: 'Return one JSON object. For a clear request use {"kind":"proposal","changes":{...}}. ' +
      'Use only the supplied IDs and choices and only the requested changes. ' +
      'Only include columnRoles when explicitly asked to change width or column role. ' +
      'Axis names are not column role requests. For analysis choose rows, columns, value and agg. ' +
      `Use at most ${maxAxes} distinct dimensions across both axes. Never calculate results, write code or modify data. ` +
      'If ambiguous or unsupported, use {"kind":"question","question":"..."} in the language of the request. ' + hints,
    prompt: JSON.stringify({ request, ...allowed }),
    schema,
  });
  check(JSON.stringify(allowed) === JSON.stringify(policy(scope)), 'stale scope');
  const result = proposal(object, allowed);
  if (result.kind === 'question' || intent.matches(result.changes)) return result;
  return {
    kind: 'question',
    question: /[ぁ-んァ-ヶ一-龠]/.test(request)
      ? '変更したい項目だけを、候補名・列のID・設定値と一緒に指定してください。集計には対象と集計方法を指定してください。'
      : 'Which fields should change? Specify the allowed names, column IDs and values. For analysis include a measure and operation.',
  };
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

/** Compute a reviewable diff without modifying the input, invoking application callbacks or saving. */
export function previewTableProposal(
  current: TableSettings,
  candidate: TableProposal,
  scope: TableProposalScope,
): TablePreview {
  const allowed = policy(scope);
  const before = settings(current, allowed, true);
  const checked = proposal(candidate, allowed);
  const patch = checked.kind === 'proposal' ? checked.changes : {};
  const next = { ...before, ...patch };
  // Switching on a previously stored limit needs current permission for
  // that count as well. Confirmation rechecks both snapshots below.
  if (patch.fixedHeaders === true) {
    check(next.maxVisibleRows !== undefined && allowed.choices.maxVisibleRows!.includes(next.maxVisibleRows), 'visible rows');
  }
  if (patch.cellPadding) next.cellPadding = { ...before.cellPadding, ...patch.cellPadding };
  if (patch.columnRoles) {
    const roles = new Map((before.columnRoles ?? []).map(r => [r.column, r]));
    for (const role of patch.columnRoles) roles.set(role.column, role);
    check(roles.size <= maxRoles, 'role count');
    next.columnRoles = [...roles.values()];
  }
  const changes: TableChange[] = [];
  for (const field of Object.keys(patch) as Field[]) {
    if (JSON.stringify(before[field]) !== JSON.stringify(next[field])) {
      changes.push({ field, before: before[field], after: next[field] });
    }
  }
  const snapshot = JSON.stringify(next);
  return Object.freeze({
    changes: freeze(changes),
    confirm(approved: boolean, activeScope = scope, activeSettings = current): TableSettings | null {
      if (approved !== true || changes.length === 0) return null;
      check(JSON.stringify(policy(activeScope)) === JSON.stringify(allowed), 'stale scope');
      check(JSON.stringify(settings(activeSettings, allowed, true)) === JSON.stringify(before), 'stale settings');
      check(JSON.stringify(proposal(candidate, allowed)) === JSON.stringify(checked), 'stale proposal');
      return JSON.parse(snapshot) as TableSettings;
    },
  });
}
