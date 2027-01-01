import type { policy, TableSettings } from './table-policy.js';

type Scope = ReturnType<typeof policy>;
type Field = keyof TableSettings;
type Exact = string | number | boolean;
type Edge = keyof NonNullable<TableSettings['cellPadding']>;
const fold = (value: string) => value.normalize('NFKC').toLowerCase();

/** Match public IDs literally, including those embedded in Japanese sentences. */
function token(name: string) {
  const literal = fold(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const before = /^[\w-]/.test(literal) ? '(?<![\\w-])' : '';
  const after = /[\w-]$/.test(literal) ? '(?![\\w-])' : '';
  return new RegExp(before + literal + after, 'gu');
}

function mentions(text: string, ids: readonly string[]) {
  return ids.filter(id => token(id).test(text));
}

// Require a nearby field label when an ID is both a column and a design.
// The token itself is escaped even if compatibility normalization changes it.
function labeled(text: string, id: string, cue: RegExp) {
  const before = new RegExp('(?:' + cue.source + ')[\\s「『"“]*' +
    '(?:は|を|に|が|:|=|is|to|by)?[\\s「『"“]*' + '$', 'u');
  const after = new RegExp('^[\\s」』"”]*(?:を|の|に|は|ごとに|毎に|別に|as|in|on)?\\s*(?:' + cue.source + ')', 'u');
  for (const hit of text.matchAll(token(id))) {
    if (before.test(text.slice(0, hit.index)) || after.test(text.slice(hit.index + hit[0].length))) return true;
  }
  return false;
}

const aggregates = {
  sum: /\b(?:sum|total|add up)\b|合計|総額|合算|総和|足し(?:上|あ)げ|足して/,
  avg: /\b(?:avg|average|mean)\b|平均/,
  median: /\bmedian\b|中央値/,
  count: /\bcount\b|件数|数え|カウント/,
  min: /\b(?:min|minimum)\b|最小/,
  max: /\b(?:max|maximum)\b|最大/,
};
const rowCue = /行(?:軸)?|縦(?:軸)?|\b(?:rows?|vertical)\b/;
const columnCue = /列(?:軸)?|横(?:軸)?|\b(?:columns?|horizontal)\b/;
const grouping = /ごと|毎に|別に|別の|行軸|列軸|縦軸|横軸|\b(?:by|grouped|breakdown)\b/;

const roleNames = {
  name: /\bname\b|名称|氏名|名前/,
  amount: /\bamount\b|金額|通貨/,
  code: /\bcode\b|コード|識別子/,
  status: /\bstatus\b|状態|ステータス/,
  choice: /\bchoice\b|選択肢|候補/,
  date: /\bdate\b|日付|年月日/,
  note: /\bnotes?\b|備考|注記|メモ|自由文/,
  checkbox: /\bcheckbox\b|チェックボックス/,
  action: /\baction\b|操作列|アクション/,
};
const roleCue = /\b(?:column\s*roles?|roles?|column\s*widths?)\b|列幅|列の?(?:役割|ロール)/;
const templateCue = /テンプレ(?:ート)?|デザイン|\b(?:template|design)\b/;
const viewCue = /表示条件|表示プリセット|絞り込み条件|\b(?:view\s*preset|preset|saved view)\b/;
const paddingCue = /余白|パディング|\ball sides\b|(?:上下|左右)\s*(?:を|は)?\s*\d+(?:\.\d+)?\s*(?:px|ピクセル)|\b(?:cell\s*)?padding\b/;

const preservedLabels = {
  template: templateCue, viewPreset: viewCue, columnRoles: roleCue, cellPadding: paddingCue,
  mode: /明暗|配色|(?:ライト|ダーク)モード|\b(?:appearance|mode|colou?r scheme)\b/,
  fontSize: /文字(?:の?サイズ|の大きさ)|フォントサイズ|\b(?:font|text) size\b/,
  borderRadius: /角丸|半径|角の丸み|\b(?:radius|corners?)\b/,
  fixedHeaders: /固定|\b(?:pinned|frozen|pinning)\b/,
  maxVisibleRows: /表示行数|\bvisible rows?\b/,
  verticalAlign: /縦位置|[上下](?:寄せ|揃え)|\balign(?:ment)?\b/,
  showRowNumbers: /行番号|\brow numbers?\b/,
  lines: /罫線|グリッド線|\blines?\b/, layout: /配置|レイアウト|\blayout\b/,
  analysis: /集計|分析|ピボット|\b(?:analysis|pivot|aggregat(?:e|ion))\b/,
  material: /質感|素材|\bmaterial\b/, density: /密度|\bdensity\b/,
  includeHeaders: /コピー|\bcopy\b/, accent: /アクセント|\baccent\b/,
  font: /書体|\b(?:typeface|font family)\b/,
} satisfies Partial<Record<Field, RegExp>>;
const preserve = /(?:\bkeep\b|without changing|(?:を|は)保(?:つ|って|ち))|触らない|触れない|触[られ]ず|いじらない|絞り込ま(?:ず|ない)|(?:変更|指定)(?:せず|しない)|指定(?:は|が)?なし|そのまま|(?:を|は)維持|変えず|変更なし|変えない|変更(?:する)?(?:は|の必要は?)?不要|変更する必要(?:は|が)?(?:ない|なし|ありません)|unchanged|(?:do not|don['’]t) (?:change|touch|modify)|no (?:other )?changes?/;
const skipAnalysis = /^(?:今(?:回)?は?|ここでは)?(?:集計|分析|ピボット)(?:を|は|も)?(?:実行)?(?:する必要(?:は|が)?(?:ない|なし|ありません)|しない|せず|不要|なし|いらない)(?:で|です|ください|でください)?$|^(?:no|without|skip|do not|don['’]t) (?:analysis|pivot|aggregat(?:e|ion))$/;
const unusedAxis = /^(?:(行|列|縦|横)(?:方向|軸)?(?:の|での|で|に)?(?:グループ(?:化|分け)?|分類|集計|区分|まとめ|軸)?(?:は|が|を|も)?(?:不要|なし|いらない|いりません|使わず|使わない|分けない|しない|(?:する|る)必要(?:は|が)?(?:ない|なし|ありません))(?:で|です|でください)?|(?:no|without|omit|skip) (?:a )?(?:(?:grouping|groups?) (?:by|on) )?(rows?|columns?)(?: grouping| groups?| axis)?)$/;

// A hold applies to its own setting only. Remember it to reject a later
// conflicting change. An explicitly empty pivot axis is a constraint, not
// permission to remove another named dimension or to edit column styles.
function requestedClauses(text: string) {
  const held = new Set<Field>();
  const heldEdges = new Set<Edge>();
  const unused = new Set<'rows' | 'columns'>();
  const parts = text
    .replace(/行番号\s*(?:を|は|が)?\s*(?:付けない|つけない|付けず|つけず|出さない|表示しない|表示せず|見えない|不要|いらない|省略)/g, '行番号非表示')
    .replace(/\b(?:no|without|turn off|disable|omit|do not show) (?:the )?row numbers?\b/g, '行番号非表示')
    .replace(/横(?:並び|配置)?(?:ではなく|でなく|じゃなく|の代わりに)\s*縦/g, '縦配置')
    .replace(/\bnot horizontal(?:ly)?[ ,]+(?:but )?vertical(?:ly)?\b/g, 'stack')
    .replace(/固定(?:を|の|は)?(?:外す|外して|(?:されるのを|するのを)?やめ(?:て|る|たい)?|しない(?:で)?|不要|いらない)|unfreeze|unpin/g, '固定解除')
    .replace(/固定(?:見出し|ヘッダー?|タイトル)(?:を|は)?(?:オフ|無効|解除)/g, '固定解除')
    .replace(/固定(?:見出し|ヘッダー?|タイトル)(?:を|は)?(?:オン|有効)/g, '見出し固定')
    .replace(/(?:角丸|角の丸み|半径)(?:は|を|が)?(?:なし|無し|ゼロ|なく(?:す|して)|取り除(?:く|いて)|外す)|\b(?:no|without) (?:rounded corners|(?:border )?radius)\b/g, '角丸0')
    .replace(/固定したまま/g, '固定')
    .replace(/(?:上下|縦方向)の位置(?:を|は)?中央/g, '上下中央')
    .replace(/スクロールしても/g, 'スクロール時も')
    .replace(/(?:1|一|各)\s*セル(?:あたり|当たり)/g, 'セル内')
    // Describing the old alignment does not request two conflicting positions.
    .replace(/[上下]に?(?:寄せ|揃え|詰め)(?:にし)?て(?:ある|いた|いる)(?=文字|テキスト|セル)/g, '')
    .split(/[,、。;\n]|\.(?!\d)|(?<=して|せて|にし|くし|まま|せず|ずに|保って|変えず|触らず)(?=[^\s])|\b(?:but|while)\b|\band (?=set |make |change |use )|(?=\b(?:without|keep|leave|do not|don['’]t)\b)/)
    .map(part => part.trim()).filter(Boolean);
  const actions = [];
  for (const part of parts) {
    const axis = unusedAxis.exec(part);
    if (axis) {
      unused.add(/^(?:行|縦|row)/.test(axis[1] ?? axis[2]!) ? 'rows' : 'columns');
    } else if (skipAnalysis.test(part)) {
      held.add('analysis');
    } else if (preserve.test(part)) {
      for (const key of Object.keys(preservedLabels) as (keyof typeof preservedLabels)[]) {
        if (!preservedLabels[key].test(part)) continue;
        if (key === 'cellPadding') {
          const sides = edges.filter(edge => part.includes(sideNames[edge]) || token(edge).test(part));
          if (sides.length) {
            for (const edge of sides) heldEdges.add(edge);
            continue;
          }
        }
        held.add(key);
      }
    } else {
      actions.push(part);
    }
  }
  return { requested: actions.join('、'), held, heldEdges, unused };
}
const negative = /(?:並べ|積ま|折り?返さ|表示せ|付け)ず|ないで|しない|せず|不要|以外|ではなく|じゃなく|しません|やめて|使わず|含めず|いらない|禁止|(?<!解)除く|\b(?:not|never|no|without|except|exclude|avoid)\b|n['’]t\b/;

const sideNames = { top: '上', right: '右', bottom: '下', left: '左' };
const edges = Object.keys(sideNames) as Edge[];

/** Reduce each conjunction of sides and its local measurement to one assignment. */
function readPadding(text: string) {
  const values = new Map<Edge, number>();
  const input = text
    .replace(/(?:上|下)(?:に)?(?:寄せ|揃え|ぞろえ|詰め)|上下中央|縦位置(?:を|は)?[上下]|(?:align|vertical)\s*(?:top|bottom)/g, ' ')
    .replace(/(?:\btop\b|\bright\b|\bbottom\b|\bleft\b)/g, side => sideNames[side as Edge])
    .replace(/\bvertical\b/g, '上下').replace(/\bhorizontal\b/g, '左右')
    .replace(/全(?:部|体|辺|方向)|各辺|四辺|周囲|all sides/g, '上下左右')
    .replace(/(?<=[上下左右])\s*(?:[、・と&\/]|and)\s*(?=[上下左右])/g, '')
    .replace(/(?:セル内?|内側|余白|パディング|ピクセル|それぞれ|のみ|だけ|側|の|各|ともに?|(?:cell\s*)?padding|pixels?|px\b)/g, '')
    .replace(/\s+/g, ' ');
  // No explicit edge means a uniform value. An unexplained edge or competing
  // amount must not silently turn into a partial or uniform change.
  const assignments = /([上下左右]+) *(?:に?[をは]|に|=|:|to|of|is)? *(\d+(?:\.\d+)?)/g;
  const forward = [...input.matchAll(assignments)];
  const backward = /(\d+(?:\.\d+)?) *(?:on |on the )?([上下左右]+)/g;
  const pairs = forward.length ? forward.map(hit => [hit[1]!, hit[2]!]) :
    [...input.matchAll(backward)].map(hit => [hit[2]!, hit[1]!]);
  if (!pairs.length) {
    const uniform = /(?:余白|パディング|padding)\s*(?:を|は|に|=|:|to|of|is)?\s*(\d+(?:\.\d+)?)/.exec(text);
    if (!uniform) return null;
    for (const edge of edges) values.set(edge, Number(uniform[1]));
  }
  for (const [direction, amount] of pairs) {
    for (const edge of edges) {
      if (!direction!.includes(sideNames[edge])) continue;
      if (values.has(edge) && values.get(edge) !== Number(amount)) return null;
      values.set(edge, Number(amount));
    }
  }
  if (/[上下左右]/.test(input.replace(forward.length ? assignments : backward, ''))) return null;
  return values;
}

function requestedRoles(text: string, scope: Scope) {
  const roles = new Map<string, string>();
  const clauses = text.split(/、|\band\b/);
  const assignments = new Set<string>();
  for (const clause of clauses) {
    const explicit = roleCue.test(clause);
    if (/^(?:列幅|列の役割)の(?:指定|設定|調整|変更)(?:だけ|のみ)?$/.test(clause)) continue;
    if (!explicit && /集計|合計|平均|ごと|別|(?:^|[・\s])(?:行|列)(?:軸)?(?:は|に|=|:)|\b(?:by|aggregate|pivot)\b/.test(clause)) continue;
    // A descriptive noun before the ID ("product code", "transaction date")
    // is not the requested role. Resolve only the complement, after the verb.
    // Locate the first named target before pairing the width with its role.
    // Phrases describing the target can themselves contain particles.
    let offset = 0;
    if (explicit) {
      let first = clause.length;
      for (const column of scope.columns) {
        const match = token(column).exec(clause);
        if (match && match.index < first) {
          first = match.index;
          offset = first + match[0].length;
        }
      }
    }
    const separator = /\s+(?:to|as|is)\s+|[をは=:]|に(?=.*列幅|.*(?:用|向け))/.exec(clause.slice(offset));
    if (!separator) {
      if (explicit) return null;
      continue;
    }
    const columns = mentions(clause.slice(0, offset + separator.index), scope.columns);
    const target = clause.slice(offset + separator.index + separator[0].length);
    const names = Object.entries(roleNames).filter(([, pattern]) => pattern.test(target));
    if (!names.length && !explicit) continue;
    if (names.length !== 1 || !columns.length) return null;
    assignments.add(clause);
    for (const column of columns) {
      if (roles.has(column)) return null;
      roles.set(column, names[0]![0]);
    }
  }
  // A column named only for its width is not evidence for a calculation.
  if (roleCue.test(text) && !roles.size) return null;
  return { roles, rest: clauses.filter(part => !assignments.has(part)).join('、') };
}

/**
 * Bind explicit instructions to the supplied public vocabulary. These constraints
 * guide generation and independently check a provider's output. They never create
 * a proposal or grant additional permissions.
 */
export function tableIntent(request: string, scope: Scope) {
  const { requested, held, heldEdges, unused } = requestedClauses(fold(request));
  let text = requested
    .replace(/(?:セル|文字)の?間隔|内側の?(?:間隔|空き|空白|スペース)|(?:cell|inner)\s+(?:spacing|inset)/g, '余白');
  // Pixel settings must not silently reinterpret print, relative or physical units.
  let ambiguous = negative.test(text) || /\d\s*(?:%|ポイント|ミリ|センチ|インチ|パーセント|(?:pt|em|rem|cm|mm|in|vh|vw|points?|inches)\b)/.test(text);
  if (/(?:上下|左右|セル|内側|[上下左右]側)/.test(text)) {
    text = text.replace(/空き|空白|間隔|スペース/g, '余白');
  }
  if (/未定|検討中|相談したい|迷って|保留|まだ決め|選ばない|指定を待|先に質問|質問して|確認してから|\b(?:ask first|undecided|do not apply)\b/.test(text)) ambiguous = true;
  const fields = new Map<Field, Exact | undefined>();
  function mark(field: Field, value?: Exact) {
    if (held.has(field) || (fields.has(field) && fields.get(field) !== value)) ambiguous = true;
    fields.set(field, value);
  }

  // Names can themselves contain words such as "average", "dark" or "total".
  // Resolve both namespaces before interpreting the remainder of the sentence.
  const masked = new Set<string>();
  for (const key of ['template', 'viewPreset'] as const) {
    const cue = key === 'template' ? templateCue : viewCue;
    const names = (scope.choices[key] ?? []).map(String);
    const hits = mentions(text, names).filter(id =>
      !scope.columns.includes(id) || labeled(text, id, cue));
    if (hits.length > 1 || (cue.test(text) && !hits.length)) ambiguous = true;
    if (hits.length === 1) {
      const name = hits[0]!;
      if (masked.has(fold(name))) ambiguous = true;
      masked.add(fold(name));
      mark(key, name);
    }
  }
  for (const name of masked) {
    // Keep a second use as a measure (for example an ID shared by a template).
    text = text.replace(new RegExp(token(name).source, 'u'), ' ');
  }

  function choose(field: Field, patterns: Record<string, RegExp>, clause = text) {
    for (const [value, pattern] of Object.entries(patterns)) {
      if (pattern.test(clause)) mark(field, value);
    }
  }
  const lineCue = /罫線|グリッド線|格子線|区切り線|(?:^|表の)線(?=を|は|が|の)|\b(?:grid\s*)?lines?\b/;
  const linePhrase = text.split('、').filter(phrase => lineCue.test(phrase)).join(' ').replace(/濃さ|太さ|細さ|強さ/g, '');
  const automaticMode = /(?:\bos\b|端末|システム|system).*(?:モード|従|追従|連動|設定|自動|合わせ|appearance|mode|follow|auto)|(?:モード|明暗|follow|match).*(?:\bos\b|システム|system)/.test(text);
  if (automaticMode) mark('mode', 'system');
  else choose('mode', {
    light: /\blight\b(?! (?:grid\s*)?lines?)|ライト|明るい|明色/,
    dark: /\bdark\b|ダーク|暗色|暗い/,
  });
  choose('verticalAlign', {
    top: /上(?:に)?(?:寄せ|揃え|ぞろえ|詰め)|縦位置(?:を|は)?上(?!下)|(?:align(?:ment)?|vertical)\s*(?:to |: *)?(?:the )?top\b|\btop[- ]align/,
    middle: /上下中央|縦(?:方向|位置)?(?:の|は|に)?中央|\b(?:middle|vertically cent(?:er|re))\b/,
    bottom: /下(?:に)?(?:寄せ|揃え|ぞろえ|詰め)|縦位置(?:を|は)?下|(?:align(?:ment)?|vertical)\s*(?:to |: *)?(?:the )?bottom\b|\bbottom[- ]align/,
  });
  choose('material', { glass: /\bglass\b|ガラス/, solid: /\bsolid\b|不透明/ });
  choose('density', { compact: /\bcompact\b|コンパクト/, comfortable: /\bcomfortable\b|標準密度/, spacious: /\bspacious\b|ゆったり/ });
  // In a grouped calculation, arranging a dimension vertically describes
  // a pivot axis. A layout change needs a separate reference to the tables.
  const requestedColumns = requestedRoles(text, scope);
  const roles = requestedColumns?.roles;
  if (!roles) ambiguous = true;
  if (roles?.size) mark('columnRoles');
  const calculation = (requestedColumns?.rest ?? text).replace(
    /(?:最大|最小|\b(?:min|max)(?:imum)?)\s*(?:の?表示行数|で|でも)?\s*(?:は|を|of|:)?\s*(?=\d+\s*(?:行|(?:visible )?rows?\b))/g, '',
  );
  const operations = Object.entries(aggregates).filter(([, cue]) => cue.test(calculation)).map(([agg]) => agg);
  const measures = mentions(calculation, scope.analysis?.measures ?? []);
  const dimensions = mentions(calculation, scope.analysis?.dimensions ?? []);
  const isBreakdown = grouping.test(calculation) && (measures.length > 0 || dimensions.length > 0);
  if (operations.length || isBreakdown || /集計|分析|ピボット|\b(?:aggregate|summari[sz]e|pivot|group by|analysis)\b/.test(calculation)) {
    mark('analysis');
  }
  const layout = fields.has('analysis') ? text.split('、').filter(part =>
    /(?:複数の?|各|枚の|つの)表|表(?:の配置|を|は)|テーブル|レイアウト|タブ|\b(?:tables|layout|tabs?)\b/.test(part)).join(' ') : text;
  choose('layout', {
    tabs: /\btabs?\b|タブ/,
    stack: /\bstack(?:ed)?\b|縦(?:並び|配置|に(?:(?:複数の)?(?:表|テーブル)を)?(?:並|積|重))|上下に並/,
    joined: /\bjoined\b|横(?:に|並びで)?(?:(?:複数の)?(?:表|テーブル)を)?(?:連結|つな|並べ)|隙間なく/,
    wrap: /\bwrap(?:ped|ping)?\b|折り?返[さしすせそ]|回り込/,
  }, layout);
  choose('font', { sans: /\bsans\b|ゴシック/, serif: /(?<!sans[- ])\bserif\b|明朝/, mono: /\bmono(?:space)?\b|等幅/, system: /\bsystem font\b|システム書体/ });
  if (/薄|弱|細|淡|控えめ|さりげな|\b(?:light|lighter|faint|soft|thin)\b/.test(linePhrase)) mark('lines', 'subtle');
  if (/標準|通常|普通|既定|\b(?:standard|default|regular)\b/.test(linePhrase)) mark('lines', 'normal');
  if (/濃|強|太|くっきり|はっきり|明瞭|目立|\b(?:bold|heavy|thick|stronger|darker)\b/.test(linePhrase)) mark('lines', 'strong');
  choose('lines', { subtle: /\bsubtle\b/, normal: /\bnormal\b/, strong: /\bstrong\b/ });
  if (linePhrase && !fields.has('lines')) ambiguous = true;
  if (/行番号|\brow\s*numbers?\b/.test(text)) mark('showRowNumbers', !/行番号(?:を|は)?(?:非表示|隠|消|オフ)|hide (?:the )?row numbers/.test(text));
  if (/(?:コピー|copy).*(?:見出し|ヘッダー?|headers?)|(?:見出し|ヘッダー?).*コピー|include\s*headers/.test(text)) mark('includeHeaders', true);
  for (const [color] of text.matchAll(/#[a-f\d]{6}\b/g)) mark('accent', color);

  const measurements = text.replace(/だけ|のみ|限定で|今から|\bonly\b/g, '');
  function number(field: Field, pattern: RegExp) {
    for (const match of measurements.matchAll(pattern)) mark(field, Number(match[1]));
  }
  number('fontSize', /(?:文字(?:の?サイズ|の大きさ)?|フォント(?:サイズ)?|font(?:\s*size)?|text size)\s*(?:を|は|に|=|:|to|of)?\s*(?:最大|最小)?\s*(\d+(?:\.\d+)?)/g);
  number('borderRadius', /(?:半径|角丸|角の丸み|角(?:は|を)?丸めて|(?:border\s*)?radius|rounded corners?)\s*(?:を|は|に|=|:|to|of)?\s*(?:最大|最小)?\s*(\d+(?:\.\d+)?)/g);
  number('borderRadius', /(\d+(?:\.\d+)?)\s*(?:px|ピクセル)?\s*(?:の角丸|の半径|(?:corner |border )?radius)/g);
  number('maxVisibleRows', /(\d+)\s*(?:行|(?:visible\s+)?rows?\b)/g);
  if (/固定(?:を|の)?解除/.test(measurements)) mark('fixedHeaders', false);
  if (fields.has('maxVisibleRows') || /(?:見出し|タイトル|ヘッダー?).*固定(?!(?:を|の)?解除)|\b(?:pin|freeze)\b/.test(measurements)) mark('fixedHeaders', true);
  const padding = paddingCue.test(text) ? readPadding(text) : null;
  if (paddingCue.test(text)) {
    if (!padding || [...heldEdges].some(edge => padding.has(edge))) ambiguous = true;
    mark('cellPadding');
  }

  // A named setting whose value is still unclear makes the entire patch
  // ambiguous. A different, understood clause must not be applied on its own.
  for (const key of ['fontSize', 'borderRadius', 'layout', 'density', 'material', 'verticalAlign'] as const) {
    if (!fields.has(key) && preservedLabels[key].test(key === 'layout' ? layout : text)) ambiguous = true;
  }
  const numbers = new Set([...fields.values(), ...(padding?.values() ?? [])]);
  let numericText = text.replace(/\d+\s*(?:つの表|枚の表|tables?\b)/g, '');
  // With no horizontal grouping the output has one value column per measure.
  if (unused.has('columns') && measures.length) {
    numericText = numericText.replace(/(\d+)\s*列(?:で|の|分|に)/g, (match, count) =>
      Number(count) === measures.length ? '' : match);
  }
  for (const [literal] of numericText.matchAll(/(?<![\w#])\d+(?:\.\d+)?/g)) {
    if (!numbers.has(Number(literal))) ambiguous = true;
  }

  function matches(changes: TableSettings) {
    if (ambiguous || fields.size !== Object.keys(changes).length || (unused.size && !changes.analysis)) return false;
    for (const [field, value] of fields) {
      if (!Object.hasOwn(changes, field)) return false;
      if (value !== undefined && fold(String(changes[field])) !== fold(String(value))) return false;
    }
    if (padding) {
      const actual = changes.cellPadding!;
      if (Object.keys(actual).length !== padding.size) return false;
      for (const [edge, amount] of padding) if (actual[edge] !== amount) return false;
    }
    if (changes.columnRoles) {
      if (roles!.size !== changes.columnRoles.length) return false;
      if (changes.columnRoles.some(item => roles!.get(item.column) !== item.role)) return false;
    }
    if (changes.analysis) {
      const { rows, columns, value, agg } = changes.analysis;
      for (const axis of unused) if (changes.analysis[axis].length) return false;
      if (operations.length !== 1 || operations[0] !== agg || measures.length !== 1 || measures[0] !== value) return false;
      const axes = [...rows, ...columns];
      if (axes.length === 0 && grouping.test(calculation)) return false;
      if (!rows.length && /(?:を|は)行(?:軸|に|で)|(?:^|、)行(?:軸|に|は|が)|\bas rows?\b/.test(calculation)) return false;
      if (!columns.length && /(?:を|は)列(?:軸|に|で)|(?:^|、)列(?:軸|に|は|が)|\bas columns?\b/.test(calculation)) return false;
      if (axes.length !== dimensions.length || dimensions.some(id => !axes.includes(id))) return false;
      if (rows.some(id => labeled(calculation, id, columnCue)) ||
          columns.some(id => labeled(calculation, id, rowCue))) return false;
    }
    return true;
  }

  const analysis = operations.length === 1 && measures.length === 1 &&
    scope.analysis!.aggregates.some(agg => agg === operations[0]) ? { value: measures[0], agg: operations[0] } : undefined;
  if (analysis) for (const axis of unused) Object.assign(analysis, { [axis]: [] });
  return { fields, padding, roles, analysis, matches };
}
