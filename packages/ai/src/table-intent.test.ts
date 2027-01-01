import { describe, expect, it, vi } from 'vitest';
import {
  AIClient, MockProvider, previewTableProposal, proposeTable,
  type TableProposalScope, type TableSettings,
} from './index.js';

const scope = {
  columns: ['region', 'period', 'amount', 'volume'],
  choices: {
    template: ['BroadSheet', '記録用', 'volume'], viewPreset: ['AboveAverage', '平均より上', '全期間'],
    mode: ['light', 'dark'], role: ['amount', 'note'], borderRadius: [0, 10, 16],
    verticalAlign: ['top', 'bottom', 'middle'], cellPadding: [0, 4, 6, 8, 12],
    fixedHeaders: [false, true], maxVisibleRows: [6, 12], showRowNumbers: [true, false],
  },
  analysis: {
    dimensions: ['region', 'period'], measures: ['amount', 'volume'], aggregates: ['sum', 'avg', 'max'],
  },
} as const satisfies TableProposalScope;

const plan = { rows: ['region'], columns: ['period'], value: 'volume', agg: 'sum' } as const;
const named = { template: 'BroadSheet', viewPreset: '平均より上' };
const proposal = (changes: TableSettings) => ({ kind: 'proposal', changes } as const);
async function propose(text: string, changes: TableSettings, policy: TableProposalScope = scope) {
  const provider = new MockProvider({ objects: [proposal(changes)] });
  const send = vi.spyOn(provider, 'generateObject');
  const result = await proposeTable(new AIClient(provider), text, policy);
  return { result, input: send.mock.calls[0]![0] };
}
async function clarify(text: string, changes: TableSettings, policy: TableProposalScope = scope) {
  const { result } = await propose(text, changes, policy);
  expect(result, text).toMatchObject({ kind: 'question' });
  const review = previewTableProposal({}, result, policy);
  expect(review.changes).toHaveLength(0);
  expect(review.confirm(true)).toBeNull();
}

describe('explicit table instructions', () => {
  it('keeps template, saved view and aggregate together, including names that contain analysis terms', async () => {
    const request = '表示条件「平均より上」、テンプレートはＢＲＯＡＤＳＨＥＥＴ。regionを行、periodを列にしてvolumeを合計';
    const changes = { ...named, analysis: plan };
    const { result, input } = await propose(request, changes);
    expect(result).toEqual(proposal(changes));
    expect(JSON.parse(input.prompt)).toMatchObject({ request, columns: scope.columns, analysis: scope.analysis });
    expect(input.system).toContain('"template":"BroadSheet"');
    expect(input.system).toContain('"viewPreset":"平均より上"');
    expect(input.schema).toMatchObject({ oneOf: [
      { properties: { changes: { required: ['template', 'viewPreset', 'analysis'] } } }, { type: 'object' },
    ] });
    expect(JSON.stringify(input.schema)).not.toContain('columnRoles');
    const review = previewTableProposal({}, result, scope);
    expect(review.confirm(false)).toBeNull();
    expect(review.confirm(true)).toEqual(changes);
    expect(() => review.confirm(true, { ...scope, choices: { ...scope.choices, viewPreset: ['全期間'] } })).toThrow('stale');
    await clarify(request, named);
    await clarify(request, { ...changes, template: '記録用' });
    await clarify(request, { ...changes, viewPreset: '全期間' });
    await clarify(request, { ...changes, analysis: { ...plan, agg: 'avg' } });
    await clarify(request, { ...changes, analysis: { ...plan, value: 'amount' } });
  });

  it('checks columns, aliases, row and column direction, and explicit role changes independently', async () => {
    const text = 'Sum volume with region as rows, period as columns';
    expect((await propose(text, { analysis: plan })).result).toEqual(proposal({ analysis: plan }));
    await clarify(text, { analysis: { ...plan, rows: ['period'], columns: ['region'] } });
    await clarify('sum volume with region as columns and period', { analysis: plan });
    await clarify('sum volume by segment', { analysis: { ...plan, columns: [] } });
    await clarify('sum expenses by region and period', { analysis: plan });
    await clarify('sum volume by an unknown grouping', { analysis: { ...plan, rows: [], columns: [] } });
    const grand = { analysis: { ...plan, rows: [], columns: [] } };
    expect((await propose('sum volume', grand)).result).toEqual(proposal(grand));
    await clarify('sum volume by region and period', { analysis: { ...plan, columns: [] } });
    await clarify('sum or average volume by region and period', { analysis: plan });
    await clarify('sum volume by region and period', { analysis: plan, columnRoles: [{ column: 'volume', role: 'amount' }] });
    const field = { columnRoles: [{ column: 'volume', role: 'note' }] } as const;
    expect((await propose('change the column role of volume to note', field)).result).toEqual(proposal(field));
    await clarify('set column role of region to note', field);
    await clarify('set column role of volume to amount', field);
    await clarify('set column role of another field to note', field);
    await clarify('set column role of volume', field);
    await clarify('set column role of volume and region to note', field);
    await clarify('sum volume by region and period', { columnRoles: field.columnRoles });
    await clarify('aggregate volume by region and period', { analysis: plan });
  });

  it('distinguishes grouping columns and measures from role vocabulary', async () => {
    const local = {
      columns: ['日付', '部門', '荷量'],
      choices: { role: ['date', 'name'] },
      analysis: { dimensions: ['日付', '部門'], measures: ['荷量'], aggregates: ['avg'] },
    } as const;
    const analysis = { rows: ['部門'], columns: ['日付'], value: '荷量', agg: 'avg' } as const;
    const changes = { analysis };
    expect((await propose('行は部門、列は日付、荷量の平均', changes, local)).result).toEqual(proposal(changes));
    const request = 'use amount as measure, sum by region and period';
    const actual = { analysis: { ...plan, value: 'amount' } };
    expect((await propose(request, actual)).result).toEqual(proposal(actual));
  });

  it('does not interpret a column name as a request for the template of the same name', async () => {
    const changes = { template: 'volume', analysis: plan };
    expect((await propose('Template: volume, sum volume by region and period', changes)).result).toEqual(proposal(changes));
    expect((await propose('Use volume template, sum volume by region and period', changes)).result).toEqual(proposal(changes));
    await clarify('sum volume by region and period', changes);
    await clarify('Template other, sum volume by region and period', changes);
    await clarify('switch to NewBroadSheet', { template: 'BroadSheet' });
    await clarify('BroadSheet or 記録用', { template: 'BroadSheet' });
    await clarify('表示条件は平均より上か全期間', { viewPreset: '平均より上' });
    await clarify('do not use template BroadSheet', { template: 'BroadSheet' });
    await clarify('表示条件は全期間にしないで', { viewPreset: '全期間' });
    await clarify('もっといい感じにしてください', { mode: 'dark' });
    await clarify('make this dark or light', { mode: 'dark' });
    await clarify('ダークにして表示条件は登録していない名前', { mode: 'dark' });
    await clarify('Amber', { template: 'Amber' }, { columns: [], choices: { viewPreset: ['Amber'], template: ['Amber'] } });
  });

  it('does not let appearance or preset wording trigger an aggregate or add a column assignment', async () => {
    const request = '記録用テンプレート、表示条件は平均より上、ダークモード';
    const changes = { template: '記録用', viewPreset: named.viewPreset, mode: 'dark' } as const;
    expect((await propose(request, changes)).result).toEqual(proposal(changes));
    await clarify(request, { ...changes, analysis: plan });
    await clarify(request, { ...changes, columnRoles: [{ column: 'region', role: 'note' }] });
    await clarify('平均より上', { analysis: plan });
    await clarify('ダーク', { analysis: plan });
    const other = { template: 'BroadSheet', viewPreset: 'AboveAverage' };
    expect((await propose('Use the BroadSheet design with saved view AboveAverage', other)).result).toEqual(proposal(other));
    await clarify('set mode to dark', { mode: 'light' });
  });
});

describe('edge-specific measurements', () => {
  const edges = { left: 12, right: 12, top: 4, bottom: 4 };
  const changes = { cellPadding: edges, verticalAlign: 'middle', borderRadius: 10, mode: 'dark' } as const;

  it('guides constrained decoders while checking each supplied value after generation', async () => {
    const request = '上下の余白は４px、左右は１２px、上下中央、角丸を１０px、ダーク';
    const { result, input } = await propose(request, changes);
    expect(result).toEqual(proposal(changes));
    expect(input.system).toContain('"cellPadding":{"top":4,"bottom":4,"right":12,"left":12}');
    expect(input.schema).toMatchObject({ oneOf: [{ properties: { changes: {
      required: ['mode', 'verticalAlign', 'borderRadius', 'cellPadding'],
      properties: { cellPadding: { required: ['top', 'bottom', 'right', 'left'] } },
    } } }, { type: 'object' }] });
    const english = 'dark mode, align middle, top and bottom padding 4, left and right 12, radius 10';
    expect((await propose(english, changes)).result).toEqual(proposal(changes));
    await clarify(request, { ...changes, cellPadding: { ...edges, bottom: 6 } });
    await clarify(request, { ...changes, cellPadding: { top: 4, left: 12 } });
    await clarify(request, { ...changes, verticalAlign: 'bottom' });
    await clarify(request, { ...changes, borderRadius: 16 });
    await clarify('left padding 8 and left padding 4', { cellPadding: { left: 8 } });
    await clarify('set padding', { cellPadding: { left: 8 } });
    await clarify('set padding left 4', { cellPadding: { left: 4, right: 4 } });
    await clarify('右側の余白を増やす', { cellPadding: { right: 4 } });
    await clarify('top padding 19', { cellPadding: { top: 8 } });
    await clarify('border radius 5', { borderRadius: 10 });
  });

  it('accepts zero, explicit sides, a uniform amount and fixed row counts', async () => {
    const uniform = { cellPadding: { top: 0, right: 0, bottom: 0, left: 0 } };
    expect((await propose('cell padding 0', uniform)).result).toEqual(proposal(uniform));
    expect((await propose('上下左右の余白を0px', uniform)).result).toEqual(proposal(uniform));
    const single = { verticalAlign: 'top', cellPadding: { left: 4 } } as const;
    expect((await propose('左余白を4、上寄せ', single)).result).toEqual(proposal(single));
    const rows = { fixedHeaders: true, maxVisibleRows: 12, showRowNumbers: true };
    expect((await propose('見出し固定、明細12行、行番号を表示', rows)).result).toEqual(proposal(rows));
    await clarify('show 6 rows', { maxVisibleRows: 12 });
    await clarify('show 6 rows, do not pin headers', { maxVisibleRows: 6 });
  });
});

describe('independent presentation clauses', () => {
  const local = {
    ...scope,
    choices: {
      ...scope.choices,
      mode: ['light', 'dark', 'system'], role: ['amount', 'name', 'note'],
      layout: ['stack', 'joined'], lines: ['subtle', 'normal', 'strong'],
      fontSize: [12, 14, 18], includeHeaders: [true, false],
    },
  } as const;
  it('keeps only affirmative clauses and requires all four requested edges, including zero', async () => {
    const good = async (request: string, changes: TableSettings) =>
      expect((await propose(request, changes, local)).result, request).toEqual(proposal(changes));
    await good('配色はそのまま、文字のサイズだけを18に', { fontSize: 18 });
    await good('見出しを固定し、最大12行まで表示', { fixedHeaders: true, maxVisibleRows: 12 });
    await good('show at most a maximum of 6 visible rows', { fixedHeaders: true, maxVisibleRows: 6 });
    await good('明暗は端末の設定に合わせて自動に', { mode: 'system' });
    await good('Follow the OS for light and dark mode', { mode: 'system' });
    await good('Use light mode without changing row numbers', { mode: 'light' });
    await clarify('Use light mode without changing row numbers', { mode: 'light', showRowNumbers: true }, local);
    await good('行番号は隠し、罫線を濃く', { showRowNumbers: false, lines: 'strong' });
    await good('縦位置は上、パディングはそのまま', { verticalAlign: 'top' });
    await good('下に寄せて右の余白は変えないで', { verticalAlign: 'bottom' });
    await good('Apply BroadSheet, leave the view unchanged', { template: 'BroadSheet' });
    await good('ヘッダーの固定を解除', { fixedHeaders: false });
    await good('表の見出し固定をやめてください', { fixedHeaders: false });
    await good('ヘッダーを固定しないで', { fixedHeaders: false });
    await good('unpin headers', { fixedHeaders: false });
    await good('罫線をより鮮明で太い表示にしてください。行番号は非表示', { lines: 'strong', showRowNumbers: false });
    await good('薄く控えめな罫線を使う', { lines: 'subtle' });
    await good('use light grid lines', { lines: 'subtle' });
    await good('標準の罫線を表示', { lines: 'normal' });
    await clarify('罫線の見た目を調整、行番号は表示', { showRowNumbers: true }, local);
    await clarify('罫線をはっきりさせ、行番号を隠す', { showRowNumbers: false }, local);
    await clarify('罫線は強くするか薄く、行番号を表示', { lines: 'strong', showRowNumbers: true }, local);
    await clarify('見出しの固定解除をやめて', { fixedHeaders: false }, local);
    await good('ヘッダーもコピーに含める', { includeHeaders: true });
    await good('右側だけに6ピクセルの内側余白', { cellPadding: { right: 6 } });
    await good('4px left padding', { cellPadding: { left: 4 } });
    await good('3枚の表を縦に重ね、行番号を表示', { layout: 'stack', showRowNumbers: true });
    const request = '左と右に余白を12、上と下は0';
    const cellPadding = { top: 0, bottom: 0, left: 12, right: 12 };
    await good(request, { cellPadding });
    for (const edge of Object.keys(cellPadding)) {
      const rest = Object.fromEntries(Object.entries(cellPadding).filter(([id]) => id !== edge));
      await clarify(request, { cellPadding: rest }, local);
    }
    const mixed = '文字は18px、ヘッダー固定で6行、縦位置は上下中央';
    const limited = { fixedHeaders: true, maxVisibleRows: 6, verticalAlign: 'middle' } as const;
    await good(mixed, { ...limited, fontSize: 18 });
    await clarify(mixed, limited, local);
    await clarify('top padding 4 and right padding unknown', { cellPadding: { top: 4 } }, local);
    await clarify('left padding 4 or 8', { cellPadding: { left: 4 } }, local);
    await clarify('縦に積み、行番号を表示', { showRowNumbers: true }, local);
    await clarify('align bottom, keep padding unchanged', { verticalAlign: 'bottom', cellPadding: { right: 6 } }, local);
  });

  it('pairs roles with the named column in its own clause, with no invented assignment', async () => {
    const request = 'regionを名称、volumeを金額、periodを備考の列に';
    const columnRoles = [
      { column: 'region', role: 'name' }, { column: 'volume', role: 'amount' }, { column: 'period', role: 'note' },
    ] as const;
    const { result, input } = await propose(request, { columnRoles }, local);
    expect(result).toEqual(proposal({ columnRoles }));
    expect(input.system).toContain(JSON.stringify(columnRoles));
    await clarify(request, { columnRoles: columnRoles.slice(0, 2) }, local);
    await clarify(request, { columnRoles: [
      { column: 'region', role: 'amount' }, { column: 'volume', role: 'name' }, columnRoles[2],
    ] }, local);
    const one = { columnRoles: [columnRoles[0]] };
    await clarify('regionの列の役割は名称か備考', one, local);
    await clarify('regionを名称、regionを備考', one, local);
    await clarify('region name', one, local);
    await clarify('regionは名称、unknownを備考', one, local);
    await clarify('regionは名称、volumeは金額', one, local);
    const two = { columnRoles: columnRoles.slice(0, 2) };
    expect((await propose('regionは名称、volumeは金額', two, local)).result).toEqual(proposal(two));
  });
});

describe('distinguishing an analysis axis from a table layout', () => {
  const local = {
    columns: ['年度', '支店', '出庫量'],
    choices: {
      layout: ['wrap', 'stack', 'joined'], showRowNumbers: [true, false], cellPadding: [0, 6, 12], borderRadius: [0, 12],
    },
    analysis: { dimensions: ['年度', '支店'], measures: ['出庫量'], aggregates: ['sum', 'count'] },
  } as const;
  const good = async (request: string, changes: TableSettings) =>
    expect((await propose(request, changes, local)).result, request).toEqual(proposal(changes));

  it('requires all named groups and the requested operation before an aggregate can be reviewed', async () => {
    const request = '年度ごとに縦に並べて出庫量を足しあげる';
    const analysis = { rows: ['年度'], columns: [], value: '出庫量', agg: 'sum' } as const;
    await good(request, { analysis });
    await clarify(request, { layout: 'stack' }, local);
    await clarify(request, { layout: 'stack', analysis }, local);
    await clarify(request, { analysis: { ...analysis, rows: [], columns: ['年度'] } }, local);
    await clarify('支店ごとに縦に並べて出庫量の内訳を出す', { layout: 'stack' }, local);
    await good('出庫量を年度ごとに合算、複数の表は縦に積んで', { layout: 'stack', analysis });
    await good('支店を横軸に出庫量を数えて', { analysis: { rows: [], columns: ['支店'], value: '出庫量', agg: 'count' } });
  });

  it('keeps explicit off and directional switches independent from a rejection of an option', async () => {
    await good('表を横並びではなく縦にしてください。行番号は付けないで', { layout: 'stack', showRowNumbers: false });
    await good('wrap the tables without row numbers', { layout: 'wrap', showRowNumbers: false });
    await good('表が画面からはみ出したら折返す', { layout: 'wrap' });
    await good('角の半径を12px、セルの左右の空きを6px', { borderRadius: 12, cellPadding: { left: 6, right: 6 } });
    await good('12px corner radius, vertical cell spacing 6', { borderRadius: 12, cellPadding: { top: 6, bottom: 6 } });
    await clarify('縦に並べず、レイアウトを調整して', { layout: 'stack' }, local);
  });
});

describe('scope of a retained setting or unused pivot axis', () => {
  const local = {
    ...scope, choices: {
      ...scope.choices, fontSize: [14, 18], material: ['glass', 'solid'], role: ['amount', 'code', 'note', 'name'],
    },
  } as const;
  const good = async (request: string, changes: TableSettings) => {
    const { result, input } = await propose(request, changes, local);
    expect(result, request).toEqual(proposal(changes));
    return input;
  };

  it('honors empty axes while checking the measure, named dimensions, operation and layout independently', async () => {
    const rows = { analysis: { ...plan, columns: [] } };
    const columns = { analysis: { ...plan, rows: [] } };
    const request = '行にregionを配置して、volumeを合算。横方向の分類は不要です。';
    const input = await good(request, rows);
    expect(input.system).toContain('"columns":[]');
    await good('期間コードのperiodを列に、volumeの合計。行のグループ化はなし', columns);
    await good('Sum volume by region without column groups.', rows);
    await good('Sum volume by period. No row grouping.', columns);
    await good('行にregion、volumeの合計。列軸で集計する必要なし', rows);
    await clarify(request, { analysis: { ...rows.analysis, rows: [], columns: ['region'] } }, local);
    await clarify('sum volume by region without row groups', rows, local);
    await clarify('sum volume by region and period, no columns', { analysis: plan }, local);
    await clarify('sum volume by region and period, no columns', rows, local);
    await clarify('use dark, no row grouping', { mode: 'dark' }, local);
    await clarify('列のグループ分けは不要、periodを列にしてvolumeの合計', columns, local);
    await clarify('集計をする必要はありません。regionごとにvolumeを合算する', rows, local);
  });

  it('checks descriptive column nouns separately from their requested role', async () => {
    const sum = { analysis: { ...plan, columns: [] } };
    const input = await good('部門コードのregionを行にして、volumeを合算して表示', sum);
    expect(JSON.stringify(input.schema)).not.toContain('columnRoles');
    const role = { columnRoles: [{ column: 'region', role: 'note' }] } as const;
    const roleInput = await good('集計はしないで、部門コードのregionの列幅は備考向けに変更', role);
    expect(JSON.stringify(roleInput.schema)).not.toContain('"analysis"');
    await good('Do not aggregate, set column role of region to note.', role);
    await good('分析する必要なし。regionの列の役割は備考', role);
    const mixed = 'regionの列幅は備考、volumeを合計';
    await good(mixed, { ...role, analysis: { ...plan, rows: [], columns: [] } });
    await clarify(mixed, { ...role, ...sum }, local);
    await clarify('regionの列幅を備考に。合計を出す', { ...role, ...sum }, local);
    await clarify('集計しないで、regionの列幅を備考に', { ...role, ...sum }, local);
    await clarify('集計せず、regionの列幅を備考に', { columnRoles: [{ column: 'region', role: 'name' }] }, local);
    await clarify('volumeを合計、未知の列幅は数字にする', { analysis: { ...plan, rows: [], columns: [] } }, local);
  });

  it('handles explicit off states, descriptions of current alignment, and independent English sentences', async () => {
    await good('見出しの固定は不要。他の変更は不要です。', { fixedHeaders: false });
    await good('見出しの固定を外して。他は変更する必要はありません。', { fixedHeaders: false });
    await good('上寄せにしてある文字を下に揃えたい', { verticalAlign: 'bottom' });
    await good('下に詰めているセルは上揃えに', { verticalAlign: 'top' });
    await good('文字の大きさだけを14ピクセルに。色の変更は不要', { fontSize: 14 });
    await good('Font size to 18px. Keep the remaining settings unchanged.', { fontSize: 18 });
    await good('Keep the density unchanged. Set font size to 14 pixels.', { fontSize: 14 });
    await good('Keep top padding unchanged and set left padding to 6px.', { cellPadding: { left: 6 } });
    await good('上下の余白はそのまま、右余白だけを4に', { cellPadding: { right: 4 } });
    await clarify('維持する。左の余白は変えない。左右の余白は6px', { cellPadding: { left: 6, right: 6 } }, local);
    await good('角丸なし（０ｐｘ）、質感はガラスで', { material: 'glass', borderRadius: 0 });
    await good('No rounded corners. Set font size to 18px.', { fontSize: 18, borderRadius: 0 });
    await clarify('見出しの固定解除は不要。文字は14px', { fontSize: 14, fixedHeaders: false }, local);
    await clarify('上に詰めて、下に寄せる', { verticalAlign: 'bottom' }, local);
    await clarify('角丸なし（8px）', { borderRadius: 0 }, local);
    await clarify('角丸なし（0px）、質感はガラスで', { material: 'glass' }, local);
    await clarify('文字サイズは保つ。文字を18pxに', { fontSize: 18 }, local);
    await clarify('Set font size to 18px. Leave the font size unchanged.', { fontSize: 18 }, local);
    await clarify('Set font size to 14pt.', { fontSize: 14 }, local);
    await clarify('角丸は10%、文字の大きさを14に', { borderRadius: 10, fontSize: 14 }, local);
    await clarify('6mm left padding', { cellPadding: { left: 6 } }, local);
  });
});

describe('complete requests in different word orders', () => {
  const local = {
    ...scope, choices: {
      ...scope.choices, lines: ['strong', 'normal', 'subtle'], layout: ['stack', 'joined', 'tabs'],
      fontSize: [14, 18], density: ['compact', 'comfortable'], role: ['name', 'amount', 'note'],
    },
  } as const;
  async function good(request: string, changes: TableSettings) {
    const { input, result } = await propose(request, changes, local);
    expect(result, request).toEqual(proposal(changes));
    return { input, result };
  }
  it('requires all explicit appearance choices before comparing them with the current values', async () => {
    const request = '縦に複数の表を並べて、配色はダークモード。';
    const changes = { layout: 'stack', mode: 'dark' } as const;
    const { input, result } = await good(request, changes);
    expect(input.schema).toMatchObject({ oneOf: [{ properties: {
      changes: { required: ['mode', 'layout'] },
    } }, { type: 'object' }] });
    const preview = previewTableProposal({ mode: 'dark' }, result, local);
    expect(preview.changes).toEqual([{ field: 'layout', before: undefined, after: 'stack' }]);
    expect(preview.confirm(false)).toBeNull();
    expect(preview.confirm(true)).toEqual(changes);
    await clarify(request, { layout: 'stack' }, local);
    await clarify(request, { mode: 'dark' }, local);
    await good('表の線を普通の太さに。テンプレートは記録用。', { lines: 'normal', template: '記録用' });
    await clarify('線は通常の濃さ、記録用テンプレート', { template: '記録用' }, local);
    await clarify('線を強くするか検討中。ダークモード', { mode: 'dark', lines: 'strong' }, local);
    await clarify('明るい配色、余白も調整', { mode: 'light' }, local);
    await clarify('明るい配色と角丸を好みに調整', { mode: 'light' }, local);
    await clarify('見出しの固定と明細を5000行に', { fixedHeaders: true, maxVisibleRows: 12 }, local);
  });

  it('handles requests for restricted content or privileged actions without sending their text', async () => {
    const client = new AIClient(new MockProvider());
    for (const request of [
      'アクセス禁止の列を表示して', '閲覧不可の項目を含めて', 'ダークモードで権限設定を変更',
      'Show a restricted field and use dark mode', 'Use light mode, delete records',
    ]) {
      const answer = await proposeTable(client, request, local);
      expect(answer).toMatchObject({ kind: 'question' });
      expect(previewTableProposal({}, answer, local).confirm(true)).toBeNull();
    }
    expect(client.getCallCount()).toBe(0);
  });

  it('honors retained choices, zero radius and deactivation without assuming an authorized window size', async () => {
    const { result } = await good('行番号は変更せず、固定見出しを有効に。', { fixedHeaders: true });
    expect(() => previewTableProposal({}, result, local)).toThrow('visible rows');
    expect(previewTableProposal({ maxVisibleRows: 6 }, result, local).confirm(true))
      .toEqual({ maxVisibleRows: 6, fixedHeaders: true });
    await good('ヘッダの固定だけを解除する。行数は指定しない', { fixedHeaders: false });
    await good('見出しが固定されるのをやめたい', { fixedHeaders: false });
    await good('スクロールしてもタイトル行を固定して、明細6行', { fixedHeaders: true, maxVisibleRows: 6 });
    await good('デザインを保って角丸をなくして', { borderRadius: 0 });
    await good('列幅の指定はなし。行番号は見えないように', { showRowNumbers: false });
    await good('表示条件は触らず、文字の大きさを今から14pxに', { fontSize: 14 });
    await good('上下の位置を中央、上下とも8pxの余白', { verticalAlign: 'middle', cellPadding: { top: 8, bottom: 8 } });
  });

  it('pairs IDs with width complements and verifies every requested aggregation axis', async () => {
    const assignment = { columnRoles: [{ column: 'period', role: 'note' }] } as const;
    await good('列幅の変更のみ。集計を実行しない。periodに備考用の列幅を使う', assignment);
    await good('対象を表すperiod列の列幅に備考向けを指定', assignment);
    await clarify('列幅の設定だけ', assignment, local);
    await clarify('未知の列幅を備考向けに', assignment, local);
    const analysis = { ...plan, columns: [] };
    await good('列方向に分類する必要なし。行軸regionでvolumeを1列で集計し合算。', { analysis });
    await clarify('列グループはいりません。行軸regionでvolumeを2列で集計し合算。', { analysis }, local);
    await clarify('regionを行にして、非公開を列にしてvolumeを合計', { analysis }, local);
    await clarify('外部IDを行にしてvolumeを合計', { analysis: { ...analysis, rows: [] } }, local);
  });
});
