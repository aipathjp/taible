import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { parseDelimited } from '../packages/io/dist/index.js';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const count = (page: Page, n: number) => expect(page.getByTestId('settings-count')).toHaveText(n + ' 件');
async function download(page: Page, name: string) {
  const file = page.waitForEvent('download');
  await button(page, name).click();
  return readFile(await (await file).path(), 'utf8');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/settings');
  await expect(button(page, 'サーバーと照合')).toBeVisible();
});

test('uses the same labels, dates, reading order, totals and CSV across both engines', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 });
  await count(page, 48);
  await expect(page.getByTestId('lattica-grid')).toHaveCount(2);
  await page.getByLabel('検索語').fill('あおい工房');
  await button(page, 'サーバーと照合').click();
  await expect(page.getByText(/合計・CSV が一致/)).toBeVisible();
  await count(page, 16);
  await expect(page.getByTestId('settings-total')).toHaveText('91,700 円');
  const rows = parseDelimited((await download(page, '全件 CSV')).slice(1)).slice(1);
  expect(rows.length).toBe(16);
  expect(rows.map(row => row[1]).slice(0, 2)).toEqual(['あおい　工房', 'ｱｵｲ工房']);
  expect(rows[0]![0]).toBe('00005');
  expect(rows.reduce((sum, row) => sum + Number(row[6]!.replaceAll(',', '')), 0)).toBe(91700);
  await page.getByRole('combobox', { name: '期間', exact: true }).selectOption('thisYear');
  await button(page, '条件を反映').click();
  await count(page, 10);
  await page.getByLabel('日付体系').selectOption('excel1904');
  await button(page, 'サーバーと照合').click();
  await count(page, 8);
  await page.getByLabel('ひらがな・カタカナを同一視').uncheck();
  await button(page, '条件を反映').click();
  await count(page, 4);
  await page.getByLabel('検索語').fill('該当なし');
  await button(page, '条件を反映').click();
  await count(page, 0);
  await expect(button(page, '全件 CSV')).toBeDisabled();
  await expect(page.getByText('該当する伝票はありません。')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test('keeps the last complete result on stale, failed or cancelled comparisons', async ({ page }) => {
  await page.getByLabel('検索する列').selectOption('code');
  await page.getByLabel('検索語').fill('00001');
  await button(page, '条件を反映').click();
  await count(page, 1);
  await page.route('**/api/settings-query', route => route.fulfill({ json: { revision: 'old', rows: [] } }));
  await page.getByLabel('検索語').fill('000');
  await button(page, 'サーバーと照合').click();
  await expect(page.getByText(/前回の結果を保持/)).toBeVisible();
  await count(page, 1);
  await page.unroute('**/api/settings-query');
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/settings-query', async route => {
    await wait;
    await route.continue().catch(() => {});
  });
  await button(page, 'サーバーと照合').click();
  await button(page, '照合を中止').click();
  await page.getByLabel('検索語').fill('0002');
  await button(page, '条件を反映').click();
  release();
  // A contains filter matches 00002 as well as 00020 through 00029.
  await count(page, 11);
  const codes = parseDelimited((await download(page, '全件 CSV')).slice(1)).slice(1).map(row => row[0]).sort();
  expect(codes).toEqual(['00002', ...Array.from({ length: 10 }, (_, i) => '0002' + i)]);
  await expect(page.getByText('端末で集計しました。')).toBeVisible();
});

const select = (page: Page, name: string) => page.getByRole('combobox', { name, exact: true });
const preview = (page: Page) => page.getByRole('region', { name: '適用前の差分' });
const openImport = (page: Page) => page.getByText('Studio の版付き JSON を読み込む', { exact: true }).click();
const compare = async (page: Page, data: unknown) => {
  await page.getByRole('textbox', { name: '読込用 JSON' }).fill(JSON.stringify(data));
  await button(page, '差分を確認').click();
};

test('previews portable preferences, scopes persistence to the user, and respects organization policy', async ({ page }) => {
  const file = {
    version: 2, settings: {
      template: 'liquidGlass', material: 'glass', mode: 'dark', layout: 'wrap', fontSize: 16,
      verticalAlign: 'top', cellPadding: { top: 9 }, borderRadius: 14.5, fixedHeaders: true, maxVisibleRows: 3,
      columnRoles: [{ column: 'name', role: 'note' }], includeHeaders: true,
    },
  };
  await page.setViewportSize({ width: 360, height: 820 });
  await openImport(page);
  await page.getByLabel('設定ファイル').setInputFiles({
    name: 'portable.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(preview(page)).toContainText('列幅プリセット');
  await expect(select(page, '個人の明暗')).toHaveValue('light');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await button(page, '取り消す').click();
  await expect(preview(page)).toHaveCount(0);
  await expect(select(page, '取引先の列幅')).toHaveValue('name');
  await compare(page, file);
  await button(page, '確認して適用').click();
  await expect(page.locator('.tb-group[data-material="glass"] .tb-group-track')).toHaveAttribute('data-layout', 'wrap');
  await expect(select(page, '取引先の列幅')).toHaveValue('note');
  await expect(button(page, '見出し付きで明細をコピー')).toBeVisible();
  await page.getByText('設定値と設定元を確認する', { exact: true }).click();
  await expect(page.locator('[data-field="verticalAlign"]')).toContainText('top本人');
  await expect(page.locator('[data-field="headerLevels"]')).toContainText('組織（固定）');
  await expect(page.locator('[data-field="borderRadius"]')).toContainText('14.5');
  expect(JSON.parse(await download(page, '個人設定を書き出す'))).toEqual(file);
  await page.reload();
  await expect(select(page, '個人の明暗')).toHaveValue('dark');
  await select(page, '利用者').selectOption('viewer');
  await expect(select(page, '個人の明暗')).toHaveValue('light');
  await openImport(page);
  await compare(page, file);
  await expect(page.getByRole('region', { name: '表示設定の移植' }).getByRole('alert')).toContainText('固定項目');
  await expect(preview(page)).toHaveCount(0);
  await select(page, '利用者').selectOption('editor');
  await expect(select(page, '個人の明暗')).toHaveValue('dark');
  await button(page, '個人設定を解除').click();
  await page.reload();
  await expect(select(page, '個人の明暗')).toHaveValue('light');
  expect(JSON.parse(await download(page, '個人設定を書き出す'))).toEqual({ version: 2, settings: {} });
});

test('migrates only approved designs, detects stale storage and discards corrupted snapshots', async ({ page }) => {
  await openImport(page);
  for (const settings of [{ maxVisibleRows: 55 }, { permissions: ['write'] }, { columnRoles: [{ column: 'unknown', role: 'note' }] }]) {
    await compare(page, { version: 2, settings });
    await expect(page.getByRole('region', { name: '表示設定の移植' }).getByRole('alert')).toContainText('現在の表示は保持');
    await expect(preview(page)).toHaveCount(0);
  }
  await compare(page, { version: 1, template: 'night', mode: 'dark' });
  await expect(preview(page)).toContainText('デザイン v1 から移行');
  await button(page, '確認して適用').click();
  await expect(select(page, '個人の明暗')).toHaveValue('dark');
  await select(page, '個人の明暗').selectOption('system');
  await expect(preview(page)).toContainText('system');
  await page.evaluate(() => {
    const saved = Object.keys(localStorage).find(key => key.startsWith('taible.preferences.v2/'));
    if (!saved) throw Error('Missing saved preferences');
    localStorage.setItem(saved, '{');
  });
  await button(page, '確認して適用').click();
  await expect(page.getByRole('region', { name: '表示設定の移植' }).getByRole('alert')).toContainText('設定が変わりました');
  await expect(select(page, '個人の明暗')).toHaveValue('dark');
  await page.reload();
  await expect(page.getByText(/古い設定または破損/)).toBeVisible();
  await expect(select(page, '個人の明暗')).toHaveValue('light');
});
