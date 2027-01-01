import { useState } from 'react';
import {
  metricCell, metricEvidence, metricShare, requestMetricExplanation, verifyMetricExplanation,
  type AIClient, type MetricExplanation, type MetricFact, type MetricNumber, type MetricReport, type MetricSelection,
} from '@ai-path/tb-ai';
import type { ColumnDef, PivotBucket } from '@ai-path/tb-core';
import { jaJP, LatticaGrid, useGridController } from '@ai-path/tb-react';
import type { MetricResponse } from './metric-job';

const reasons = {
  empty: '対象値なし', zeroBase: '分母がゼロ', gap: '対象月の欠測', missing: '欠測のため保留',
  invalid: '無効な数値', open: '未締め',
};
const bucket = (axis: PivotBucket) => axis.kind === 'other' ? 'その他 ' + axis.groups + '組' : String(axis.key);

export function formatMetric(n: MetricNumber, unit: string) {
  if (n.value === null) return '— ' + reasons[n.reason!];
  const [integer, decimals] = n.value.split('.');
  return (integer === '-0' ? '-0' : BigInt(integer!).toLocaleString('ja-JP')) + (decimals ? '.' + decimals : '') + unit;
}

const fields: ColumnDef[] = [
  { field: 'sold', headerName: '売上日' }, { field: 'billed', headerName: '請求日' },
  { field: 'order', headerName: '受注番号' }, { field: 'tea', headerName: '茶種' },
  { field: 'channel', headerName: '販路' }, { field: 'amount', headerName: '金額', type: 'number', format: '#,##0' },
  { field: 'unit', headerName: '通貨' }, { field: 'units', headerName: '販売数' },
  { field: 'returned', headerName: '返品数' },
];
const columns = fields.map(item => ({ ...item, editable: false }));

export type CheckedDetail = Extract<MetricResponse, { kind: 'detail' }>['detail'] & { selection: MetricSelection };

function VerifiedRows({ detail, report }: { detail: CheckedDetail; report: MetricReport }) {
  const controller = useGridController({ rowCount: 1, colCount: columns.length, formulaPolicy: 'literal' });
  const { unit, aggregation } = report.query.metric;
  const { row, column } = detail.selection;
  const share = ['sum', 'rows', 'nonEmpty'].includes(aggregation) ? metricShare(detail.total, report.total) : null;
  return <section className="ml-details" aria-label="照合した明細">
    <div className="ti-heading">
      <h3>{row === undefined ? '全行' : bucket(report.plan.rows[row]!)} × {column === undefined ? '全列' : bucket(report.plan.columns[column]!)}</h3>
      <strong>{formatMetric(detail.total, unit)}{share && '　構成比 ' + formatMetric(share, '%')}</strong>
    </div>
    <p>{detail.total.records} 行から再計算し、集計値と照合。{detail.rows.length} 行を表示
      {detail.omitted > 0 && '（ほか ' + detail.omitted.toLocaleString('ja-JP') + ' 行は未取得）'}。</p>
    {detail.rows.length > 0 && <div className="ml-grid">
      <LatticaGrid controller={controller} columns={columns} rows={detail.rows} locale={jaJP}
        bodyScroll={{ maxVisibleRows: 6 }} columnSizing={{}} fill showRowNumbers={false} sortable={false} filterable={false} />
    </div>}
  </section>;
}

const names = {
  total: '対象月', difference: '基準との差', growth: '増減率', baseline: '比較基準', movingAverage: '移動平均', cumulative: '年度累計',
} satisfies Record<MetricFact, string>;
const facts = Object.keys(names) as MetricFact[];
const categories = { observed: '実績', difference: '差分', estimate: '推定の参考値', hypothesis: '仮説の確認材料' };

function Explanation({ report, client }: { report: MetricReport; client?: AIClient }) {
  const [result, setResult] = useState<MetricExplanation>();
  const [issue, setIssue] = useState('');
  const [waiting, setWaiting] = useState(false);
  const evidence = metricEvidence(report, facts);
  const check = async (model: boolean) => {
    setWaiting(true);
    setIssue('');
    setResult(undefined);
    try {
      const item = evidence.facts.find(f => f.reference === 'difference') ?? evidence.facts[0]!;
      const checked = model && client ? await requestMetricExplanation(client, report, facts) :
        verifyMetricExplanation(evidence, {
          metricId: evidence.metricId, period: evidence.period, reference: item.reference, value: item.value,
          kind: item.reference === 'difference' ? 'difference' : 'observed',
        });
      setResult(checked);
    } catch { setIssue('集計と一致する説明を確認できませんでした。'); }
    finally { setWaiting(false); }
  };
  if (!evidence.facts.length) return null;
  return <div className="ml-explanation">
    <button className="ti-quiet" disabled={waiting} onClick={() => void check(false)}>根拠付きの説明を確認</button>
    {client && <button className="ti-secondary" disabled={waiting} onClick={() => void check(true)}>許可した集計値を AI で確認</button>}
    {result && <p>{categories[result.kind]}　{result.period} の {report.query.metric.label} の
      {names[result.reference]}は {result.value}{result.reference === 'growth' ? '%' : report.query.metric.unit} です。
      <button className="ti-quiet" onClick={() => document.getElementById('metric-' + result.reference)?.focus()}>根拠の数値へ</button>
    </p>}
    {issue && <p role="alert">{issue}</p>}
  </div>;
}

export function MetricView({ report, inspect, detail, disabled, client }: {
  report: MetricReport; inspect: (item: MetricSelection) => void; detail?: CheckedDetail;
  disabled: boolean; client?: AIClient;
}) {
  const { plan, total, periods, query: { metric, period } } = report;
  const cell = (row?: number, column?: number) => {
    const value = metricCell(report, { row, column });
    const rowLabel = row === undefined ? '全行' : bucket(plan.rows[row]!);
    const colLabel = column === undefined ? '全列' : bucket(plan.columns[column]!);
    return <td key={column ?? 'total'}>
      <button disabled={disabled || !value.records} aria-label={rowLabel + ' / ' + colLabel + ' の根拠'}
        aria-pressed={!!detail && detail.selection.row === row && detail.selection.column === column}
        onClick={() => inspect({ row, column })}>{formatMetric(value, '')}</button>
    </td>;
  };
  return <>
    <div className="ml-kpis">
      {facts.map(key => {
        const note = key === 'baseline' ? periods.baselineMonth : key === 'cumulative' ? periods.fiscalStartMonth + ' から' :
          key === 'movingAverage' ? periods.movingMonths.length + ' か月' : key === 'total' ? period.month : '比較基準に対して';
        return <article key={key} id={'metric-' + key} tabIndex={-1}>
          <span>{names[key]}</span>
          <strong>{formatMetric(key === 'total' ? total : periods[key], key === 'growth' ? '%' : metric.unit)}</strong>
          <small>{note}</small>
        </article>;
      })}
    </div>
    <p>対象 {total.records} 行 ・ 集計に使用 {total.included} 行 ・ 欠測 {total.missing} 行 ・ 別通貨 {total.otherCurrency} 行
      ・ 期間を判定できない行 {report.invalidDates} 件</p>
    <Explanation report={report} client={client} />
    {plan.rows.length > 0 && <section className="ti-cross" aria-label="指標のクロス集計">
      <div className="ti-heading">
        <h3>{metric.label}（{metric.unit}）</h3>
        <span>数値を選ぶと閲覧権限を再確認して明細を開きます。</span>
      </div>
      {report.query.axes?.topRows && <p>各軸を明細件数上位 5 組と「その他」に集約。同じ件数では元の順序を使います。
        {plan.intersections.toLocaleString('ja-JP')} 交点 → {plan.projectedCells} 交点。合計には全組を含みます。</p>}
      <div className="ti-scroll" tabIndex={0}>
        <table><thead><tr><th>{report.query.row === 'tea' ? '茶種 / 販路' : '明細 / 請求'}</th>
          {plan.columns.map((col, i) => <th key={i}>{bucket(col)}</th>)}<th>合計</th>
        </tr></thead><tbody>
          {plan.rows.map((row, i) => <tr key={i}><th>{bucket(row)}</th>
            {plan.columns.map((_, j) => cell(i, j))}{cell(i)}</tr>)}
          <tr><th>合計</th>{plan.columns.map((_, j) => cell(undefined, j))}{cell()}</tr>
        </tbody></table>
      </div>
    </section>}
    {detail && <VerifiedRows detail={detail} report={report} />}
  </>;
}
