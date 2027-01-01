import { expect, test, type Page } from '@playwright/test';
import { copyByButton, copySelectedCell, enableClipboardReadback } from './clipboard';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

async function copy(page: Page, name = '明細をコピー') {
  const close = button(page, '通知を閉じる');
  if (await close.isVisible()) await close.click();
  const text = await copyByButton(page, async () => {
    await button(page, name).click();
    await expect(page.getByRole('status')).toContainText('コピーしました');
  });
  return text.trim().split(/\r?\n/).map(row => row.split('\t'));
}

function numeric(text: string) {
  return Number(text.replace(/,/g, ''));
}

const orders = (page: Page) => page.locator('[data-table-id="orders"]');
const summary = (page: Page) => page.locator('.ti-summary strong');
const selection = (page: Page) => page.locator('.ti-selection');
const table = (page: Page) => page.getByRole('region', { name: 'クロス集計' });

test.describe('Sales insights', () => {
  test.beforeEach(async ({ page }) => {
    await enableClipboardReadback(page);
    await page.goto('/insights');
    await expect(orders(page).getByRole('grid')).toBeVisible();
  });

  test('cross-tab, chart, visible values and source rows agree through filters and sorts', async ({ page }) => {
    const [header, ...all] = await copy(page);
    expect(header).toEqual(['販売日', '茶種', '地域', '販路', '販売数（袋）', '売上（円）']);
    const yen = (rows: string[][]) =>
      rows.reduce((sum, row) => sum + numeric(row[5]!), 0).toLocaleString('ja-JP');
    await expect(summary(page)).toHaveText(yen(all) + '円');

    const cell = table(page).getByRole('button', { name: /^煎茶 \/ 4月/ });
    const expected = all.filter(r => r[0]!.startsWith('2026/04/') && r[1] === '煎茶');
    expect(expected.length).toBeGreaterThan(1);
    await expect(cell).toHaveText(yen(expected));
    await cell.click();
    await expect(selection(page)).toContainText(yen(expected) + '円');
    expect((await copy(page)).slice(1)).toEqual(expected);

    const detail = orders(page);
    await detail.getByTestId('lattica-sort-5').click();
    const sorted = (await copy(page)).slice(1);
    expect(sorted).toEqual([...expected].sort((a, b) => numeric(a[5]!) - numeric(b[5]!)));
    const col = await detail.getByRole('columnheader').filter({ hasText: '売上' }).boundingBox();
    await page.mouse.click(col!.x + 30, col!.y + col!.height + 10);
    expect(await copySelectedCell(detail.getByRole('grid'))).toBe(sorted[0]![5]);

    const april = all.filter(r => r[0]!.startsWith('2026/04/'));
    await table(page).getByRole('button', { name: /^4月 / }).click();
    await expect(selection(page)).toContainText(yen(april) + '円');
    await page.getByRole('region', { name: '棒グラフ' }).getByRole('button', { name: /抹茶/ }).click();
    await expect(selection(page)).toContainText('抹茶 / 4月');
    await expect(selection(page)).toContainText(yen(april.filter(row => row[1] === '抹茶')) + '円');
    await button(page, '選択を解除').click();
    await table(page).getByRole('button', { name: /^玄米茶 [0-9]/ }).click();
    await expect(selection(page)).toContainText(yen(all.filter(row => row[1] === '玄米茶')) + '円');

    await page.getByRole('combobox', { name: '地域', exact: true }).selectOption('西日本');
    await page.getByRole('combobox', { name: '販路', exact: true }).selectOption('オンライン');
    const subset = all.filter(row => row[2] === '西日本' && row[3] === 'オンライン');
    await expect(selection(page)).toContainText('全体');
    await expect(summary(page)).toHaveText(yen(subset) + '円');
    expect((await copy(page)).slice(1).sort()).toEqual(subset.sort());
    const matrix = await copy(page, '集計をコピー');
    expect(matrix.at(-1)!.at(-1)).toBe(yen(subset));
    expect(matrix.slice(1).map(r => r.slice(1)).flat()).toEqual(await table(page).locator('td button').allTextContents());

    await page.getByRole('searchbox').fill('該当なし');
    await expect(page.getByText('条件に合う取引がありません')).toBeVisible();
    await expect(button(page, '分析設定')).toBeDisabled();
    await expect(button(page, '明細をコピー')).toHaveCount(0);
    await button(page, '絞り込みを解除').click();
    await expect(summary(page)).toHaveText(yen(all) + '円');
  });

  test('reviews changes before application, recomputes averages and restores the previous view', async ({ page }) => {
    await page.getByRole('combobox', { name: '地域', exact: true }).selectOption('中部');
    const before = await summary(page).innerText();
    const [, ...rows] = await copy(page);
    const average = rows.reduce((sum, row) => sum + numeric(row[5]!), 0) / rows.length;
    await button(page, '設定例').click();
    await page.getByRole('button', { name: /販路ごとの平均売上/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('変更内容の確認')).toBeVisible();
    await expect(dialog.getByText('列幅の役割')).toBeVisible();
    await expect(summary(page)).toHaveText(before);
    await button(page, '編集に戻る').click();
    await page.getByRole('button', { name: /販路ごとの平均売上/ }).click();
    await button(page, '変更を適用').click();
    await expect(table(page).getByRole('table')).toHaveAccessibleName('売上の平均');
    await expect(summary(page)).toHaveText(average.toLocaleString('ja-JP', { maximumFractionDigits: 2 }) + '円');
    await expect(orders(page).getByRole('rowheader').first()).toBeVisible();
    await button(page, '元に戻す').click();
    await expect(summary(page)).toHaveText(before);
    await expect(page.getByRole('combobox', { name: '地域', exact: true })).toHaveValue('中部');
    await expect(orders(page).getByRole('rowheader')).toHaveCount(0);
  });

  test('reviews named views, applies ties and averages within the current filters and restores order on undo', async ({ page }) => {
    const [, ...all] = await copy(page);
    const total = (rows: string[][]) => rows.reduce((sum, row) => sum + numeric(row[5]!), 0);
    const descending = (rows: string[][]) => [...rows].sort((a, b) => numeric(b[5]!) - numeric(a[5]!));
    const ranked = (rows: string[][]) => {
      const ordered = descending(rows);
      return ordered.filter(row => numeric(row[5]!) >= numeric(ordered[9]![5]!));
    };
    const region = page.getByRole('region', { name: '集計対象' });
    const dialog = page.getByRole('dialog');
    const check = async (rows: string[][]) => {
      const yen = total(rows).toLocaleString('ja-JP');
      await expect(summary(page)).toHaveText(yen + '円');
      await expect(selection(page)).toContainText('全体');
      expect((await copy(page)).slice(1)).toEqual(rows);
      expect((await copy(page, '集計をコピー')).at(-1)!.at(-1)).toBe(yen);
    };

    await button(page, '設定例').click();
    await dialog.getByRole('button', { name: /売上上位10件/ }).click();
    await expect(dialog.getByRole('table')).toContainText('全件');
    await expect(dialog.getByText(/10位と同額/)).toBeVisible();
    await button(page, '閉じる').click();
    await check(all);
    await button(page, '表示条件を変更').click();
    await dialog.getByRole('combobox', { name: '表示条件' }).selectOption('売上上位10件');
    await button(page, '変更を確認').click();
    await expect(dialog.getByRole('table')).toContainText('売上上位10件');
    await expect(summary(page)).toHaveText(total(all).toLocaleString('ja-JP') + '円');
    await button(page, '変更を適用').click();
    expect(ranked(all).length).toBeGreaterThan(10);
    await check(ranked(all));

    await page.getByRole('combobox', { name: '地域', exact: true }).selectOption('中部');
    await page.getByRole('searchbox').fill('煎茶');
    const subset = all.filter(row => row[2] === '中部' && row[1] === '煎茶');
    const top = ranked(subset);
    await expect(region).toContainText(subset.length + '件中、' + top.length + '件');
    await check(top);
    const above = descending(subset.filter(row => numeric(row[5]!) > total(subset) / subset.length));
    expect(above.length).not.toBe(top.length);
    await orders(page).getByTestId('lattica-sort-5').click();
    const manual = [...top].sort((a, b) => numeric(a[5]!) - numeric(b[5]!));
    await check(manual);
    await button(page, '提案JSON').click();
    await dialog.getByRole('textbox').fill(JSON.stringify({ kind: 'proposal', changes: { viewPreset: '売上平均超' } }));
    await button(page, '変更を確認').click();
    await expect(dialog.getByText(/1件あたりの平均売上/)).toContainText(subset.length + '件中、' + above.length + '件');
    await button(page, '変更を適用').click();
    await expect(region).toContainText('売上平均超');
    await check(above);
    await button(page, '元に戻す').click();
    await expect(region).toContainText('売上上位10件');
    await check(manual);
    await button(page, '元に戻す').click();
    await expect(region).toContainText('全件');
    await check(subset);
  });

  test('validates pasted JSON, rejects duplicates, disallowed actions and over-budget axes', async ({ page }) => {
    const before = await summary(page).innerText();
    await button(page, '提案JSON').click();
    const dialog = page.getByRole('dialog');
    const input = dialog.getByRole('textbox');
    const proposal = (changes: unknown) => JSON.stringify({ kind: 'proposal', changes });
    for (const body of [
      '{', ' '.repeat(8193), '{"kind":"proposal","changes":{"mode":"dark","mode":"light"}}',
      '{"kind":"proposal","changes":{"__proto__":{}}}', proposal({ permissions: true }),
      proposal({ fixedHeaders: false, maxVisibleRows: 8 }), proposal({ maxVisibleRows: 9 }),
      proposal({ viewPreset: 'unavailable' }), proposal({ viewPreset: { field: 'sales' } }),
      proposal({ viewPreset: '全件', filters: [] }),
      proposal({ autoHeight: true }), proposal({ bodyScroll: { maxHeight: 400 } }),
      proposal({ borderRadius: 33 }), proposal({ verticalAlign: 'left' }), proposal({ cellPadding: { top: 1 } }),
      proposal({ fontSize: 30 }), proposal({ columnRoles: [{ column: 'unknown', role: 'name' }] }),
      proposal({ analysis: { rows: ['tea'], columns: ['tea'], value: 'sales', agg: 'sum' } }),
    ]) {
      await input.fill(body);
      await button(page, '変更を確認').click();
      await expect(dialog.getByRole('alert')).toContainText('提案JSONが不正');
      await expect(button(page, '変更を適用')).toHaveCount(0);
    }
    await input.fill(proposal({ analysis: {
      rows: ['tea', 'channel'], columns: ['area', 'month'], value: 'units', agg: 'sum',
    } }));
    await button(page, '変更を確認').click();
    await expect(dialog.getByRole('alert')).toContainText('72交点');
    await input.fill(JSON.stringify({ kind: 'question', question: 'どの指標を見ますか？' }));
    await button(page, '変更を確認').click();
    await expect(dialog.getByRole('status')).toContainText('どの指標を見ますか？');
    await expect(button(page, '変更を適用')).toHaveCount(0);
    await expect(summary(page)).toHaveText(before);

    await input.fill(proposal({ analysis: { rows: [], columns: ['area'], value: 'units', agg: 'max' } }));
    await button(page, '変更を確認').click();
    await button(page, '変更を適用').click();
    const [, ...rows] = await copy(page);
    expect(await summary(page).innerText()).toBe(Math.max(...rows.map(row => numeric(row[4]!))) + '袋');
    await page.getByRole('region', { name: '棒グラフ' }).getByRole('button', { name: /東日本/ }).click();
    await expect(selection(page)).toContainText('東日本');
    expect((await copy(page)).slice(1).every(row => row[2] === '東日本')).toBe(true);
  });

  test('manual settings change widths, palette and copy policy on a narrow screen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const before = await page.locator('main').evaluate(el => getComputedStyle(el).backgroundColor);
    const width = async () => (await orders(page).getByRole('columnheader').filter({ hasText: '茶種' }).boundingBox())!.width;
    const previous = await width();
    await button(page, '分析設定').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox', { name: '明暗' }).selectOption('dark');
    await dialog.getByRole('combobox', { name: '書体' }).selectOption('serif');
    await dialog.getByRole('combobox', { name: '文字サイズ' }).selectOption('18');
    await dialog.getByRole('combobox', { name: '表の配置' }).selectOption('tabs');
    await dialog.getByRole('combobox', { name: '列の項目' }).selectOption('area');
    await dialog.getByRole('combobox', { name: '指標' }).selectOption('units');
    await dialog.getByLabel('一括コピー').uncheck();
    await dialog.getByText('列ごとに幅の役割を選ぶ').click();
    await dialog.getByRole('combobox', { name: '茶種の列幅' }).selectOption('note');
    await button(page, '変更を確認').click();
    await expect(dialog.getByText('茶種［自由文］')).toBeVisible();
    await button(page, '変更を適用').click();
    await expect(page.getByRole('tab', { name: '販売明細' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.tb-group')).toHaveCSS('font-size', '18px');
    expect(await page.locator('main').evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(before);
    await expect.poll(width).toBeGreaterThan(previous);
    expect((await copy(page))[0]![0]).toMatch(/^2026\//);
    await page.getByRole('tab', { name: '月ごとの内訳' }).click();
    await expect(page.locator('[data-table-id="monthly"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await button(page, '元に戻す').click();
    await expect(page.getByRole('tablist')).toHaveCount(0);
  });

  test('previews fixed headers and preserves the complete sorted drill-down through approval and undo', async ({ page }) => {
    await table(page).getByRole('button', { name: /^4月 / }).click();
    const detail = orders(page);
    const height = () => detail.getByRole('grid').evaluate(element => element.clientHeight);
    await detail.getByTestId('lattica-sort-5').click();
    const records = await copy(page);
    const total = await summary(page).innerText();
    const firstHeight = await height();
    await expect(selection(page)).toContainText('表示枠 8 行');

    await button(page, '分析設定').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('見出しを固定して行数を指定').uncheck();
    await button(page, '変更を確認').click();
    await expect(dialog.getByText('標準の高さ')).toBeVisible();
    expect(await height()).toBe(firstHeight);
    await button(page, '変更を適用').click();
    await expect(selection(page)).not.toContainText('表示枠');
    const standard = await height();

    await button(page, '提案JSON').click();
    await dialog.getByRole('textbox').fill(JSON.stringify({ kind: 'proposal', changes: { maxVisibleRows: 4 } }));
    await button(page, '変更を確認').click();
    await expect(dialog.getByText('見出しの固定')).toBeVisible();
    await expect(dialog.getByText('4 行', { exact: true })).toBeVisible();
    expect(await height()).toBe(standard);
    await button(page, '変更を適用').click();
    await expect(selection(page)).toContainText('表示枠 4 行');
    await expect(selection(page)).toContainText('4月');
    await expect.poll(height).toBeLessThan(standard);
    await expect(summary(page)).toHaveText(total);
    expect(await copy(page)).toEqual(records);
    await button(page, '元に戻す').click();
    await expect.poll(height).toBe(standard);
    await button(page, '元に戻す').click();
    await expect.poll(height).toBe(firstHeight);
    expect(await copy(page)).toEqual(records);

    await button(page, '設定例').click();
    await page.getByRole('button', { name: /見出しを固定して明細を5行表示/ }).click();
    await button(page, '変更を適用').click();
    await expect(selection(page)).toContainText('表示枠 5 行');
    await button(page, '分析設定').click();
    await dialog.getByRole('combobox', { name: '明細の表示行数' }).selectOption('3');
    await button(page, '変更を確認').click();
    await button(page, '変更を適用').click();
    await expect(selection(page)).toContainText('表示枠 3 行');
    expect(await copy(page)).toEqual(records);
  });

  test('appearance-only approvals preserve data, copy policy and untouched settings through undo', async ({ page }) => {
    const evidence = orders(page);
    const dialog = page.getByRole('dialog');
    const width = async () => (await evidence.getByRole('columnheader').filter({ hasText: '茶種' }).boundingBox())!.width;
    const records = await copy(page);
    const initial = await width();
    const total = await summary(page).innerText();
    await button(page, '設定例').click();
    await page.getByRole('button', { name: /余白を広げて明細を読みやすく/ }).click();
    await expect(dialog.getByText('セル内の余白')).toBeVisible();
    await expect(dialog.getByText('上 6 px、右 12 px、下 6 px、左 12 px')).toBeVisible();
    await expect(dialog.getByText('16 px')).toBeVisible();
    await expect(dialog.getByText('上下中央')).toBeVisible();
    await expect(dialog.getByText('集計条件')).toHaveCount(0);
    expect(await width()).toBe(initial);
    await button(page, '変更を適用').click();
    await expect(evidence).toHaveCSS('border-radius', '16px');
    await expect.poll(width).toBeGreaterThan(initial);
    const expanded = await width();
    await button(page, '提案JSON').click();
    await dialog.getByRole('textbox').fill(JSON.stringify({
      kind: 'proposal', changes: {
        cellPadding: { left: 0 }, verticalAlign: 'bottom', borderRadius: 0,
        columnRoles: [{ column: 'channel', role: 'status' }],
      },
    }));
    await button(page, '変更を確認').click();
    await expect(dialog.getByText('左 12 px', { exact: true })).toBeVisible();
    await expect(dialog.getByText('左 0 px', { exact: true })).toBeVisible();
    await expect(dialog.getByText('下揃え')).toBeVisible();
    await expect(dialog.getByText('販路［状態］')).toBeVisible();
    await expect(dialog.getByText('茶種［自由文］')).toHaveCount(0);
    await button(page, '変更を適用').click();
    await expect(evidence).toHaveCSS('border-radius', '0px');
    await expect(summary(page)).toHaveText(total);
    expect(await copy(page)).toEqual(records);
    await evidence.getByRole('grid').press('F2');
    await expect(evidence.getByTestId('lattica-editor')).toHaveCount(0);
    await page.emulateMedia({ media: 'print' });
    const sample = evidence.getByTestId('lattica-static-table').locator('tbody td').first();
    await expect(sample).toHaveCSS('padding', '6px 12px 6px 0px');
    await expect(sample).toHaveCSS('vertical-align', 'bottom');
    await page.emulateMedia({ media: 'screen' });
    await button(page, '分析設定').click();
    await dialog.getByText('列ごとに幅の役割を選ぶ').click();
    await expect(dialog.getByRole('combobox', { name: '茶種の列幅' })).toHaveValue('note');
    await dialog.getByText('セルの余白・縦揃え・枠を選ぶ').click();
    await expect(dialog.getByRole('combobox', { name: '上余白' })).toHaveValue('6');
    await expect(dialog.getByRole('combobox', { name: '左余白' })).toHaveValue('0');
    await button(page, '閉じる').click();
    await button(page, '元に戻す').click();
    await expect(evidence).toHaveCSS('border-radius', '16px');
    await expect.poll(width).toBe(expanded);
    await button(page, '元に戻す').click();
    await expect.poll(width).toBe(initial);
    expect(await copy(page)).toEqual(records);
  });
});

test('named views on a narrow screen remain recoverable after an empty search', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await page.goto('/insights');
  const region = page.getByRole('region', { name: '集計対象' });
  await button(page, '表示条件を変更').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: '表示条件' }).selectOption('売上平均超');
  await button(page, '変更を確認').click();
  await expect(dialog.getByText(/1件あたりの平均売上/)).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button(page, '変更を適用').click();
  await expect(region).toContainText('売上平均超');
  const original = await summary(page).innerText();
  await page.getByRole('searchbox').fill('見つからない');
  await expect(region).toContainText('0件中、0件');
  await expect(button(page, '表示条件を変更')).toBeDisabled();
  await button(page, '絞り込みを解除').click();
  await expect(region).toContainText('売上平均超');
  await expect(summary(page)).toHaveText(original);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
