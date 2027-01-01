import type { ReactElement } from 'react';

const EXAMPLES = [
  {
    href: '/entry', title: '見積明細の入力', path: 'M4 4h12v16H4zM8 8h4M8 12h3M10 18l2-5 7-7 3 3-7 7z',
    desc: '明細の入力、候補の選択、表計算ソフトへの転記と貼り付けを試せます。',
  },
  {
    href: '/records', title: '明細の保存と復元', path: 'M4 3h13l4 4v14H3V3zM7 3v6h9V3M7 21v-8h10v8',
    desc: '明細を下書きにして保存し、変更履歴と版を照合。開発サーバーでは複数タブの競合、公開用の画面では閲覧を試せます。',
  },
  {
    href: '/review', title: '表示設定の承認', path: 'M12 3l8 3v6c0 4-4 8-8 9-4-1-8-5-8-9V6zM8 12l3 3 5-6',
    desc: '在庫の表示を提案から承認・復元まで確認。開発サーバーで利用上限や共同編集の権限を試せます。',
  },
  {
    href: '/reports', title: '複数の表と帳票', path: 'M3 3h18v8H3zM3 14h8v7H3zM14 14h7v7h-7zM3 7h18',
    desc: '複数の表を並べ、見出しや選択位置の関係を確かめながら、帳票の印刷を試せます。',
  },
  {
    href: '/operations', title: '案件管理', path: 'M3 4h18v16H3zM3 9h18M3 14h18M9 9v11',
    desc: '案件を編集し、費用の明細と区分別の比較を確認。表の配置や列幅、配色を変更できます。',
  },
  {
    href: '/insights', title: '販売分析', path: 'M4 20v-6h3v6zM11 20V9h3v11zM18 20V4h3v16z',
    desc: '日本茶の販売額を集計し、グラフから元の取引へ。設定の提案は変更点を確認して適用します。',
  },
  {
    href: '/async', title: '100万行の入出庫', path: 'M3 5h11M3 12h11M3 19h11M19 4v16M16 7l3-3 3 3M16 17l3 3 3-3',
    desc: '必要な行だけを読み込み、取得状況を確認。4倉庫の在庫更新と途中停止も試せます。',
  },
  {
    href: '/export', title: 'ファイル入出力', path: 'M5 3h9l5 5v13H5zM14 3v6h5M12 11v7M9 15l3 3 3-3',
    desc: 'CSV、XLSX、PDF に書き出し。手元の XLSX はブラウザ内で開いてシートを確認できます。',
  },
];

const FEATURES: { href: string; title: string; desc: string }[] = [
  { href: '/settings', title: '表示設定と検索の引き継ぎ', desc: '日本語の表記、読み順、年度と日付体系をそろえて、明細・集計・CSVを確認します。' },
  { href: '/kitchen-sink', title: 'Kitchen Sink', desc: 'Formulas, checkbox/right-align, conditional format, sort, filter, merge, search, export, AI.' },
  { href: '/binding', title: 'Data Binding', desc: 'Controlled record rows with rich column metadata for width, type, alignment, and editability.' },
  { href: '/editors', title: 'Editors & Validation', desc: 'Dropdown / date / autocomplete editors and data validation (invalid cells turn red).' },
  { href: '/formatting', title: 'Formatting & Status Bar', desc: 'Number formats, color scales, data bars, icon sets, and a live selection status bar.' },
  { href: '/data-ops', title: 'Sort / Filter / Find', desc: 'Multi-sort, faceted filter dropdown, column hide/move, find & replace, column aggregates.' },
  { href: '/columns', title: 'Column Settings', desc: 'Visibility and width settings with layered org-wide and per-user persistence.' },
  { href: '/print', title: 'Print Static Table', desc: 'Render the current grid view as SSR-friendly HTML table output for print preview.' },
  { href: '/formulas', title: 'Formulas & Spill', desc: 'Dynamic arrays, XLOOKUP, LET, LAMBDA/MAP, SORTBY, structured references (150 functions).' },
  { href: '/spill', title: 'Dynamic Arrays', desc: 'Inspect the cells filled by a single formula and try a blocked spill range.' },
  { href: '/pivot', title: 'Pivot Table', desc: 'Cross-tabulate records by row/column fields with aggregates and totals.' },
  { href: '/charts', title: 'Charts & Sparklines', desc: 'Line / bar / pie charts and in-cell sparklines.' },
  { href: '/master-detail', title: 'Master / Detail', desc: 'Expandable detail panels under master rows.' },
  { href: '/freeze', title: 'Freeze & Resize', desc: 'Freeze the title row & column while data scrolls; drag header borders to resize columns/rows.' },
  { href: '/fullscreen', title: 'Full-size Grid', desc: 'Fill the container with <LatticaGrid fill/> — fit width, full screen, or a drag-resizable box.' },
  { href: '/themes', title: 'Themes & Density', desc: '7 palettes × 3 densities composed with buildTheme; live light/dark switcher.' },
  { href: '/data', title: 'Live Neon Data', desc: 'Real Postgres (Neon) data loaded over an API route into the grid.' },
];

export default function Home(): ReactElement {
  return (
    <main className="pg-showcase">
      <h1>Taible — Feature Showcase</h1>
      <p>Explore the React data grid and spreadsheet engine. The examples below use sample data.</p>
      <section lang="ja" className="pg-examples" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 218px), 1fr))' }} aria-label="業務の利用例">
        {EXAMPLES.map(({ href, title, desc, path }) => (
          <a key={href} href={href} data-testid={`card-${href.slice(1)}`}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
              <path d={path} />
            </svg>
            <strong>{title}</strong>
            <span>{desc}</span>
          </a>
        ))}
      </section>
      <h2>Individual features</h2>
      <div className="pg-features">
        {FEATURES.map(({ href, title, desc }) => (
          <a key={href} href={href} data-testid={`card-${href.slice(1)}`}>
            <strong>{title}</strong>
            <span>{desc}</span>
          </a>
        ))}
      </div>
    </main>
  );
}
