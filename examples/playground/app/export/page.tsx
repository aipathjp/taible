'use client';

import { useState } from 'react';
import { WorkbookPreview } from './WorkbookPreview';
import { SnapshotTools } from './SnapshotTools';
import { LatticaGrid, useGridController } from '@ai-path/tb-react';
import {
  matrixToXlsx, prepareSpreadsheetText, spreadsheetTextRisks, tableToPdf, writeStyledXlsx,
  type SpreadsheetTextOptions, type StyledCell,
} from '@ai-path/tb-io';
import type { ColumnNode } from '@ai-path/tb-core';

const columns: readonly ColumnNode[] = [
  { headerName: 'Item', field: 'item' },
  { headerName: 'Region', field: 'region' },
  { headerName: 'Amount', field: 'amount', type: 'number', format: '#,##0.00', align: 'right' },
];
const extendedColumns: readonly ColumnNode[] = [
  ...columns,
  { headerName: 'Code', field: 'code', type: 'text', preserveText: true, width: 92 },
  { headerName: 'Reference', field: 'reference', type: 'text', preserveText: true, width: 200 },
  { headerName: 'Date', field: 'date', type: 'text', preserveText: true, width: 120 },
];
const records = [
  { item: 'Widget', region: 'Tokyo', amount: 1240.50 },
  { item: '@Counter', region: 'Osaka', amount: -880 },
  { item: 'Gizmo', region: 'Nagoya', amount: 2050.75 },
].map((row, i) => ({
  ...row, code: '000' + (53 + i), reference: '1234567890123456789' + i, date: '2026-06-0' + (i + 1),
}));
const rows = records.map(({ item, region, amount }) => [item, region, amount]);
const sample = [columns.map(column => column.headerName), ...rows];
const extendedRows = records.map(({ code, reference, date }, i) => [...rows[i]!, code, reference, date]);
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
function download(data: string | Uint8Array, filename: string, type: string): void {
  const blob = new Blob([typeof data === 'string' ? data : new Uint8Array(data)], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportStyledXlsx(headers: string[], data: (string | number)[][]): void {
  const styled: StyledCell[][] = [
    headers.map(value => ({ value, style: { bold: true } })),
    ...data.map(line => line.map(value => typeof value === 'number'
      ? { value, style: { numFmt: '#,##0.00', bgColor: value > 1500 ? 'D8F5D0' : 'FFFFFF' } }
      : { value })),
  ];
  download(writeStyledXlsx({ sheets: [{ name: 'Sales', rows: styled }] }), 'sales-styled.xlsx', mime);
}

export default function ExportPage(): React.ReactElement {
  const [destination, setDestination] = useState<SpreadsheetTextOptions['destination']>('excel');
  const [withCodes, setWithCodes] = useState(false);
  const fields = withCodes ? extendedColumns : columns;
  const headers = fields.map(column => column.headerName);
  const data = withCodes ? extendedRows : rows;
  const labels = [headers, ...data.map(line => line.map(String))];
  const reference = prepareSpreadsheetText(labels, { destination });
  const risks = spreadsheetTextRisks(labels);
  const controller = useGridController({ rowCount: records.length, colCount: columns.length });
  const displayed = () => [
    headers, ...data.map((line, r) => line.map((_, c) => controller.getDisplay(r, c))),
  ];

  const exportText = (tsv: boolean) => {
    const { text, changedCells } = prepareSpreadsheetText(displayed(), { destination, delimiter: tsv ? '\t' : ',' });
    if (text === null || changedCells !== reference.changedCells) return;
    download((destination === 'excel' ? '\ufeff' : '') + text, tsv ? 'sales.tsv' : 'sales.csv',
      tsv ? 'text/tab-separated-values;charset=utf-8' : 'text/csv;charset=utf-8');
  };

  return (
    <main lang="ja" className="io-page">
      <style>{styles}</style>
      <h1>ファイルの書き出しと確認</h1>
      <div className="io-panels">
        <section>
          <h2>売上サンプルを書き出す</h2>
          <p>書き出した XLSX は、このページですぐに開いて内容を確認できます。</p>
          <div className="io-grid" style={{ height: withCodes ? 122 : undefined }}>
            <LatticaGrid controller={controller} columns={fields} rows={records} columnSizing={{}} fill
              selectionDisabled sortable={false} filterable={false} showRowNumbers={false} />
          </div>
          <label className="io-check"><input type="checkbox" checked={withCodes}
            onChange={event => setWithCodes(event.target.checked)} /> 番号と日付の列を追加</label>
          <div className="io-actions"><label>受取先 <select value={destination}
            onChange={event => setDestination(event.target.value as SpreadsheetTextOptions['destination'])}>
            <option value="excel">Excel</option><option value="sheets">Google スプレッドシート</option>
            <option value="unknown">未確認</option>
          </select></label></div>
          <div className="io-report">CSV・TSV の文字列保護 {reference.changedCells} 件<br />
            式に見える文字 {reference.formulaCells} 件 ・ 先頭の制御文字 {reference.controlCells} 件
          </div>
          <div className="io-report" aria-live="polite">
            <strong>CSV・TSV で型が変わる可能性 {risks.cells} セル</strong><br />
            先頭ゼロ {risks.leadingZeros} 件 ・ 有効数字 15 桁超 {risks.precision} 件 ・ 日付状 {risks.dates} 件
            {risks.cells > 0 && <p className="io-hint">
              番号や日付には記号を付けません。表記を保つには文字列として保存する XLSX をお勧めします。
            </p>}
          </div>
          <p className="io-hint">{reference.text === null ? '受取先が不明な場合は文字列型を保持する XLSX をご利用ください。' :
            'CSV・TSV を選ぶと「@Counter」の先頭にアポストロフィを付けて保存します。負の金額は表示のままです。'}</p>
          <div className="io-actions io-downloads">
            <button onClick={() => exportText(false)} disabled={reference.text === null}>CSV</button>
            <button onClick={() => exportText(true)} disabled={reference.text === null}>TSV</button>
            <button onClick={() => download(matrixToXlsx([headers, ...data], 'Sales'), 'sales.xlsx', mime)}>XLSX</button>
            <button onClick={() => exportStyledXlsx(headers, data)}>書式付き XLSX</button>
            <button onClick={() => download(tableToPdf(displayed(), { title: 'Sales Report' }), 'sales.pdf', 'application/pdf')}>PDF</button>
          </div>
          <p className="io-hint">CSV・TSV は UTF-8 です。Excel 向けには BOM を付加します。別のソフトで再保存すると再解釈される場合があります。</p>
        </section>
        <WorkbookPreview />
        <SnapshotTools sample={sample} />
      </div>
    </main>
  );
}

const styles = [
  '.io-page{padding:clamp(14px,4vw,52px);max-width:1120px;margin:auto;color:#152d3c;font-size:14px;line-height:1.65}',
  '.io-page h1{font-size:clamp(21px,3vw,31px);margin:0 0 24px;letter-spacing:.01em}',
  '.io-panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:24px}',
  '.io-panels section{padding:clamp(14px,2vw,28px);min-width:0;border:1px solid #d4dfe5;border-radius:14px}',
  '.io-page h2{font-size:18px;margin:0}.io-page p{color:#445b69;margin:10px 0 18px}',
  '.io-page .io-hint{font-size:13px;margin:12px 0 0}.io-page [role=alert]{color:#a02410}',
  '.io-grid{border:1px solid #ced9de;height:97px;border-radius:6px;overflow:hidden}',
  '.io-actions{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:18px}',
  '.io-actions button,.io-file,.io-actions select{font:inherit;font-weight:600;background:white;border:1px solid #c6d4dd;border-radius:8px;padding:7px 14px;color:#194359;cursor:pointer;max-width:100%}',
  '.io-actions button:hover{background:#eef6f9}.io-file{position:relative;overflow:hidden;background:#096455;color:white;border-color:#096455}',
  '.io-file:focus-within{outline:3px solid #2674bb;outline-offset:2px}.io-file input{opacity:0;position:absolute;inset:0;width:100%;cursor:pointer}',
  '@media(max-width:520px){.io-downloads{display:grid;grid-template-columns:auto auto}}',
  '.io-page table{width:100%;border-collapse:collapse;margin-top:10px;font-variant-numeric:tabular-nums}',
  '.io-page td{white-space:pre-wrap;overflow-wrap:anywhere;min-width:60px;padding:6px 9px;border:1px solid #d4dfe5}',
  '.io-page tr:nth-child(odd){background:#f1f7fa}',
  '.io-panels{align-items:start}.io-page label,.io-page strong,.io-hint,.io-report{overflow-wrap:anywhere;max-width:100%}',
  '.io-page input,.io-page button,.io-page select{box-sizing:border-box;max-width:100%}',
  '.io-page button:disabled{opacity:.56;cursor:default}.io-window{overflow-x:auto}',
  '.io-panels .io-wide{grid-column:1/-1}.io-jobs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:18px}',
  '.io-jobs>div,.io-actions>*{min-width:0}.io-jobs .io-actions input{font:inherit;padding:8px;border:1px solid #bacbd5;border-radius:7px;flex:1 1 140px}',
  '.io-page .io-success{color:#086658}.io-report{padding:12px 14px;border-radius:10px;background:#eef7f4;color:#125049;margin:16px 0;font-variant-numeric:tabular-nums}',
  '.io-findings{list-style:none;margin:14px 0;padding:0;max-height:280px;overflow:auto}.io-findings li{display:flex;gap:6px 14px;flex-wrap:wrap;border-top:1px solid #d4dfe5;padding:8px 0;overflow-wrap:anywhere}',
  '.io-check{display:block;margin-top:12px}.io-jobs strong{display:block;margin-top:10px}',
  '@media print{.io-actions button,.io-file,.io-panels>section:first-child,.io-wide{display:none}.io-panels{display:block}.io-findings{max-height:none}.io-window,.io-findings{overflow:visible}.io-page td{min-width:0}.io-page tr,.io-report,.io-findings li{break-inside:avoid}.io-page table{table-layout:fixed}}',
].join('');
