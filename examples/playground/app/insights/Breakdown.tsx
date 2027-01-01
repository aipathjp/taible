import type { TableAnalysis, TableAnalysisPlan } from '@ai-path/tb-ai';
import { layoutChart } from '@ai-path/tb-core';
import { axes, metric, number, unit } from './model';

export type Selection = { row?: number; col?: number };
type Props = {
  report: TableAnalysis; plan: TableAnalysisPlan; selected: Selection;
  select: (next: Selection) => void; copy: (matrix: string[][]) => void;
};
const group = (keys: string[][], index?: number) => index === undefined ? '全体' : keys[index]!.join('・');

export function selectionLabel({ pivot }: TableAnalysis, { row, col }: Selection) {
  return [
    row === undefined ? '' : group(pivot.rowKeys, row),
    col === undefined ? '' : group(pivot.colKeys, col),
  ].filter(Boolean).join(' / ') || '全体';
}

export function amount({ pivot }: TableAnalysis, { row, col }: Selection) {
  if (row === undefined) return col === undefined ? pivot.grandTotal : pivot.colTotals[col]!;
  return col === undefined ? pivot.rowTotals[row]! : pivot.cells[row]![col]!;
}

function Comparison({ report, plan, selected, select }: Omit<Props, 'copy'>) {
  const { pivot } = report;
  const byRow = plan.rows.length > 0;
  const keys = byRow ? pivot.rowKeys : pivot.colKeys;
  const slice = byRow ? selected.col : undefined;
  const groups = keys.map((_, index) => {
    const point = byRow ? { row: index, col: slice } : { col: plan.columns.length ? index : undefined };
    return {
      point, name: group(keys, index) || '全体',
      value: amount(report, point), active: point.row === selected.row && point.col === selected.col,
    };
  }).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const chart = layoutChart({
    kind: 'bar', width: 400, height: 200, categories: groups.map(item => item.name),
    series: [{ name: metric(plan), values: groups.map(item => item.value ?? 0) }],
  });
  return (
    <section aria-label="棒グラフ" className="ti-chart">
      <div className="ti-heading">
        <h2>{byRow || plan.columns.length ? axes(byRow ? plan.rows : plan.columns) + '別の比較' : '全体の集計'}</h2>
        <span>{group(pivot.colKeys, slice)}・{unit(plan)}</span>
      </div>
      <div className="ti-bars">
        {groups.map(({ name, value, point, active }, index) =>
          <button type="button" key={name} aria-pressed={active}
            disabled={value === null || (plan.agg === 'count' && value === 0)} onClick={() => select(point)}>
            <span>{name}</span><b>{number(value)}</b>
            <span className="ti-track"><span style={{ width: chart.bars[index]!.height / chart.plot.height * 100 + '%' }} /></span>
          </button>
        )}
      </div>
    </section>
  );
}

export function Breakdown({ report, plan, selected, select, copy }: Props) {
  const { pivot } = report;
  const rows = [...(plan.rows.length ? pivot.rowKeys.map((_, i) => i) : []), undefined];
  const cols = [...(plan.columns.length ? pivot.colKeys.map((_, i) => i) : []), undefined];
  const header = [axes(plan.rows) + ' / ' + axes(plan.columns), ...cols.map(i => group(pivot.colKeys, i))];
  const matrix = rows.map(row => [
    group(pivot.rowKeys, row), ...cols.map(col => number(amount(report, { row, col }))),
  ]);

  return <div className="ti-breakdown">
    <section aria-label="クロス集計" className="ti-cross">
      <div className="ti-heading">
        <h2>{metric(plan)} <span>（{unit(plan)}）</span></h2>
        <button type="button" className="ti-quiet" onClick={() => copy([header, ...matrix])}>集計をコピー</button>
      </div>
      <div className="ti-scroll" tabIndex={0} role="region" aria-label="集計表のスクロール">
        <table aria-label={metric(plan)}>
          <thead><tr>{header.map(title => <th key={title} scope="col">{title}</th>)}</tr></thead>
          <tbody>{rows.map((row, i) =>
            <tr key={i}>
              <th scope="row">{matrix[i]![0]}</th>
              {cols.map((col, j) => {
                const point = { row, col };
                const text = matrix[i]![j + 1];
                const value = amount(report, point);
                return <td key={j}>
                  <button type="button" disabled={value === null || (plan.agg === 'count' && value === 0)}
                    aria-label={selectionLabel(report, point) + '　' + text + unit(plan)}
                    aria-pressed={selected.row === row && selected.col === col}
                    onClick={() => select(point)}>{text}</button>
                </td>;
              })}
            </tr>
          )}</tbody>
        </table>
      </div>
    </section>
    <Comparison report={report} plan={plan} selected={selected} select={select} />
  </div>;
}
