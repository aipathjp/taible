import { useEffect, useMemo } from 'react';
import type { TableAnalysisPlan } from '@ai-path/tb-ai';
import type { ColumnDef } from '@ai-path/tb-core';
import { TaibleGroup, jaJP, useGridController, type FieldViewQuery, type TablePresentation, type TaibleGroupItem } from '@ai-path/tb-react';
import { analyze, label, metric, number, unit, type Sale } from './model';

const fields = ['date', 'tea', 'area', 'channel', 'units', 'sales'];
const columns: ColumnDef[] = fields.map(field => {
  const numeric = field === 'units' || field === 'sales';
  const suffix = numeric ? (field === 'units' ? '（袋）' : '（円）') : '';
  return {
    headerName: label(field) + suffix, field, editable: false,
    ...numeric ? { type: 'number', format: '#,##0', align: 'right' } as const : {},
  };
});

export type DetailOrder = NonNullable<FieldViewQuery['sort']>;
type Props = {
  order: { current: DetailOrder };
  plan: TableAnalysisPlan; presentation: TablePresentation; rows: Sale[]; selected: string; total: number | null;
  copy: (matrix: string[][]) => void; clear: () => void;
};

export function Evidence({ plan, presentation, rows, selected, total, copy, clear, order }: Props) {
  const { design, layout, columnSizing, showRowNumbers } = presentation;
  const detail = useGridController({ formulaPolicy: 'literal', rowCount: 1, colCount: columns.length });
  const monthly = useGridController({ formulaPolicy: 'literal', rowCount: 1, colCount: 3 });
  // Restore a manual detail sort by field after undo. Never save row numbers:
  // filters may have changed the source records while a different view was open.
  useEffect(() => {
    if (order.current.length) detail.applyFieldViewQuery({ sort: order.current });
    return detail.on('viewstate', () => {
      order.current = detail.getSortConfigs().map(({ col, ...key }) => ({
        ...key, field: fields[detail.getPhysicalCol(col)]!,
      }));
    });
  }, [detail, order]);
  const tables = useMemo(() => {
    const totals = analyze(rows, { ...plan, rows: ['month'], columns: [] });
    const summaryColumns: ColumnDef[] = [
      { field: 'month', headerName: '月', editable: false },
      { field: 'count', headerName: '取引数', type: 'number', align: 'right', editable: false },
      { field: plan.value, headerName: metric(plan) + '（' + unit(plan) + '）', type: 'number', align: 'right', editable: false },
    ];
    if (plan.agg === 'count') summaryColumns.splice(1, 1);
    const summary = totals.pivot.rowKeys.map(([month], index) => ({
      month, count: totals.details(index).length, [plan.value]: totals.pivot.rowTotals[index],
    }));
    const shared = {
      showRowNumbers, filterable: false, overflowTooltip: true,
      contextMenu: 'clipboard-only', tabNavigation: false, clipboardMode: 'display',
      columnSizing,
    } as const;
    return [
      { ...shared, controller: detail, id: 'orders', title: '販売明細', columns, rows, width: 690, height: 260 },
      {
        ...shared, controller: monthly, id: 'monthly', title: '月ごとの内訳',
        columns: summaryColumns, rows: summary, width: 330, autoHeight: true,
        displayValue: (row, col) => col === summaryColumns.length - 1 ? number(totals.pivot.rowTotals[row]!) : null,
      },
    ] satisfies TaibleGroupItem[];
  }, [plan, showRowNumbers, columnSizing, rows, detail, monthly]);

  function copyDetail() {
    const visible = Array.from({ length: detail.getColCount() }, (_, i) => i);
    const headers = visible.map(col => columns[detail.getPhysicalCol(col)]!.headerName);
    const body = Array.from({ length: detail.getRowCount() }, (_, row) =>
      visible.map(col => detail.getDisplay(row, col)));
    copy([headers, ...body]);
  }

  return <section aria-label="明細と月別内訳" className="ti-evidence">
    <div className="ti-heading">
      <div aria-live="polite" className="ti-selection">
        <h2>{selected}</h2>
        <span>{rows.length}件</span>
        {presentation.bodyScroll && presentation.bodyScroll.maxVisibleRows! < rows.length &&
          <span>表示枠 {presentation.bodyScroll.maxVisibleRows} 行・明細を縦にスクロール</span>}
        {selected !== '全体' && plan.agg !== 'count' && <strong>{number(total)}<small>{unit(plan)}</small></strong>}
      </div>
      <div className="ti-tools">
        {selected !== '全体' && <button type="button" className="ti-quiet" onClick={clear}>選択を解除</button>}
        <button type="button" className="ti-secondary" onClick={copyDetail}>明細をコピー</button>
      </div>
    </div>
    <TaibleGroup title="集計の根拠" design={design} locale={jaJP} layout={layout}
      bodyScroll={presentation.bodyScroll} tables={tables} />
  </section>;
}
