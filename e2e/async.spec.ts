import { expect, test } from '@playwright/test';
import { movement } from '../examples/playground/app/async/movements';
import { copyByButton, enableClipboardReadback } from './clipboard';

test.beforeEach(async ({ page }) => {
  await page.goto('/async');
  await expect(page.getByTestId('async-status')).toHaveText('表示中');
});

test('loads only the necessary blocks from the first through the millionth row', async ({ page }) => {
  const rows = page.getByTestId('taible-async-grid');
  const grid = rows.getByTestId('lattica-grid');
  const range = page.getByTestId('async-range');
  const detail = page.getByTestId('async-detail');
  await expect(page.getByTestId('async-total')).toHaveText('1,000,000');
  await expect(page.getByTestId('async-fetched')).toHaveText('50 行');
  await expect(grid).toHaveAttribute('aria-rowcount', '10');
  await expect(range).toHaveText('1〜10 行');
  await expect(detail).toContainText('T-0000001');
  await expect(rows.getByRole('button', { name: /sort|filter/ })).toHaveCount(0);
  await page.getByRole('button', { name: '中央' }).click();
  await expect(range).toHaveText('500,001〜500,010 行');
  await expect(detail).toContainText('T-0500001');
  await page.getByRole('button', { name: '末尾' }).click();
  await expect(range).toHaveText('999,991〜1,000,000 行');
  await grid.click({ position: { x: 35, y: 325 } });
  await expect(detail).toContainText('T-1000000');
  await expect(page.getByTestId('async-fetched')).toHaveText('150 行');
  await expect(page.getByTestId('async-cache')).toHaveText('3 / 4 ブロック');
  await page.getByRole('button', { name: '先頭' }).click();
  await expect(detail).toContainText('T-0000001');
  await expect(page.getByTestId('async-requests')).toHaveText('3 回');
  await grid.press('PageDown');
  await expect(range).toHaveText('11〜20 行');
  await page.getByLabel('伝票の並び順').selectOption('desc');
  await expect(detail).toContainText('T-1000000');
  await expect(range).toHaveText('1〜10 行');
  await expect(page.getByTestId('async-fetched')).toHaveText('50 行');
});

test('can interrupt and resume a fresh read without reusing old visible records', async ({ page }) => {
  // Keep this block pending until the real Cancel control is used, even on a busy host.
  await page.clock.install({ time: new Date('2025-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2025-01-01T00:01:00Z'));
  try {
    await page.getByRole('button', { name: '再取得' }).click();
    await expect(page.getByTestId('async-status')).toHaveText('取得中');
    await page.getByRole('button', { name: '取得を中止' }).click();
    await expect(page.getByTestId('async-status')).toHaveText('中止');
    await expect(page.getByTestId('async-detail')).not.toContainText('T-');
    await expect(page.getByTestId('taible-async-grid')).toHaveAttribute('data-loaded-rows', '0');
  } finally {
    await page.clock.resume();
  }
  await page.getByRole('button', { name: '再試行' }).click();
  await expect(page.getByTestId('async-status')).toHaveText('表示中');
  await expect(page.getByTestId('async-detail')).toContainText('T-0000001');
});

test('cancels a partial update, replays real history and applies all ten thousand subsequent changes', async ({ page }) => {
  const update = page.getByRole('button', { name: '10,000セルを更新' });
  const stop = page.getByRole('button', { name: '更新を中止' });
  const undo = page.getByRole('button', { name: '1回戻す' });
  const redo = page.getByRole('button', { name: 'やり直す' });
  const status = page.getByTestId('patch-status');
  const last = page.getByTestId('patch-last');
  const progress = page.getByRole('progressbar');
  await expect(page.getByTestId('patch-grid').getByTestId('lattica-grid')).toHaveAttribute('aria-rowcount', '2500');
  await expect(undo).toBeDisabled();
  await update.click();
  await expect(progress).not.toHaveAttribute('value', '0');
  await expect(undo).toBeDisabled();
  await stop.click();
  await expect(status).toHaveText('更新を中止しました');
  const applied = Number(await progress.getAttribute('value'));
  expect(applied).toBeGreaterThan(0);
  expect(applied).toBeLessThan(10_000);
  await expect(page.getByTestId('patch-remaining')).toHaveText((10_000 - applied).toLocaleString('ja-JP') + ' セル');
  await undo.click();
  await expect(last).toContainText('元に戻した');
  await redo.click();
  await expect(last).toContainText('やり直した');
  await update.click();
  await expect(status).toHaveText('更新完了', { timeout: 15_000 });
  await expect(page.getByTestId('patch-count')).toHaveText('10,000 / 10,000');
  await expect(page.getByTestId('patch-applied')).toHaveText('10,000 セル');
  await expect(page.getByTestId('patch-remaining')).toHaveText('0 セル');
  await expect(last).toContainText('2500 行目の北倉庫');
  await expect(page.getByTestId('async-fetched')).toHaveText('50 行');
});

test('keeps a narrow view within its container and exposes omitted columns in the selected detail', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const grid = page.getByTestId('taible-async-grid').getByTestId('lattica-grid');
  await expect(grid).toHaveAttribute('aria-colcount', '3');
  await expect(page.getByTestId('async-detail')).toContainText('東倉庫');
  await grid.click({ position: { x: 28, y: 102 } });
  await expect(page.getByTestId('async-detail')).toContainText('西倉庫');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('routes both changed performance limits to the real grid operations', async ({ page }) => {
  const reads = page.getByLabel('取得と保持の設定');
  await reads.selectOption({ label: '100行 × 8ブロック' });
  await expect(reads).toBeDisabled();
  await expect(page.getByTestId('async-fetched')).toHaveText('100 行');
  await expect(page.getByTestId('async-cache')).toHaveText('1 / 8 ブロック');
  await expect(page.getByText(/最大800行を保持/)).toBeVisible();
  await page.getByRole('button', { name: '中央' }).click();
  await expect(page.getByTestId('async-fetched')).toHaveText('200 行');
  const chunk = page.getByLabel('分割サイズ');
  await chunk.selectOption('250');
  await expect(page.getByText(/1回に最大250セル/)).toBeVisible();
  await page.getByRole('button', { name: '10,000セルを更新' }).click();
  await expect(chunk).toBeDisabled();
  await expect(page.getByTestId('patch-status')).toHaveText('更新完了', { timeout: 15_000 });
  const chunks = parseInt(await page.getByTestId('patch-chunks').innerText(), 10);
  // A time-budget yield may split a transaction before its cell-count ceiling.
  expect(chunks).toBeGreaterThanOrEqual(40);
  expect(chunks).toBeLessThan(100);
  await expect(chunk).toBeEnabled();
});

test('copies formatted TSV from the ten visible rows only', async ({ page }) => {
  await enableClipboardReadback(page);
  await page.getByRole('button', { name: '末尾' }).click();
  const copy = page.getByRole('button', { name: '表示中の10行をコピー' });
  await expect(page.getByTestId('async-range')).toHaveText('999,991〜1,000,000 行');
  const text = await copyByButton(page, async () => {
    await copy.click();
    await expect(page.getByTestId('async-copy-status')).toHaveText('10 行をコピーしました。');
  });
  const expected = Array.from({ length: 10 }, (_, index) => {
    const row = movement(999_991 + index);
    return [row.code, row.product, row.location, row.direction,
      row.quantity.toLocaleString('ja-JP'), row.value.toLocaleString('ja-JP')].join('\t');
  });
  expect(text.split(/\r?\n/)).toEqual(expected);
  await page.getByRole('button', { name: '先頭' }).click();
  await expect(page.getByTestId('async-copy-status')).toBeEmpty();
});

test('shows the display fallback, estimates each undo step, and holds history if a cell becomes protected', async ({ page }) => {
  const grid = page.getByTestId('patch-grid').getByRole('grid');
  await page.getByLabel('全行表示を試す').check();
  await expect(grid).toHaveAttribute('data-render-limit', /maxRows/);
  await expect(page.getByTestId('layout-plan')).toContainText('6 行以内');
  await page.getByLabel('表示上限').selectOption('16');
  await expect(page.getByTestId('layout-plan')).toContainText('16 行以内');
  await page.getByRole('button', { name: '表示設定を戻す' }).click();
  await expect(page.getByTestId('layout-plan')).toHaveCount(0);
  await page.getByLabel('分割サイズ').selectOption('500');
  await expect(page.getByTestId('history-plan')).toContainText('直近 10 回');
  await page.getByRole('button', { name: '10,000セルを更新' }).click();
  await expect(page.getByTestId('patch-status')).toHaveText('更新完了', { timeout: 15000 });
  await expect(page.getByTestId('history-usage')).toContainText(/破棄した履歴 [1-9]/);
  const lock = page.getByLabel('直近の変更を保護');
  await lock.check();
  await page.getByRole('button', { name: '1回戻す' }).click();
  await expect(page.getByTestId('patch-last')).toContainText('取消を保留');
  await lock.uncheck();
  await page.getByRole('button', { name: '1回戻す' }).click();
  await expect(page.getByTestId('patch-last')).toContainText('元に戻した');
});

test('shares a bounded read and paint budget, with exact keys across the eight-millionth row', async ({ page }) => {
  await page.getByRole('button', { name: '6表を開く' }).click();
  const board = page.getByTestId('shared-views');
  const grids = board.getByTestId('taible-async-grid');
  await expect(grids).toHaveCount(6);
  await expect(board.locator('[data-status=ready]')).toHaveCount(6);
  await expect(page.getByTestId('shared-limits')).toContainText('同時取得 0 ／ 最大 2');
  await expect(page.getByTestId('shared-limits')).toContainText(/最大 [12] 表/);
  await board.getByLabel('匿名計測').check();
  await board.getByRole('button', { name: '表示中の表を再取得' }).click();
  const choose = board.getByLabel('表示する表');
  await choose.selectOption('2');
  await expect(grids).toHaveCount(1);
  await expect(grids).toHaveAttribute('data-status', 'ready');
  await expect(page.getByTestId('shared-metrics')).toContainText('初回の表示待ち');
  const panel = board.getByRole('article', { name: '部材', exact: true });
  await panel.getByRole('button', { name: '800万行目' }).click();
  await expect(grids).toHaveAttribute('data-status', 'ready');
  await expect(panel).toContainText('8,000,000〜');
  await grids.getByRole('grid').click({ position: { x: 32, y: 48 } });
  await expect(panel).toContainText('3-8000000');
  await board.getByLabel('表示倍率').selectOption('125');
  await board.getByLabel('明細行の高さ').selectOption('40');
  await grids.press('ArrowDown');
  await expect(panel).toContainText('8,000,001〜');
  await grids.getByRole('grid').click({ position: { x: 32, y: 68 } });
  await expect(panel).toContainText('3-8000001');
  await grids.press('End');
  await expect(panel).toContainText('1,000,000,000 行');
  await choose.selectOption('0');
  await expect(board).not.toContainText('3-8000001');
  await choose.selectOption('-1');
  await expect(panel).toContainText('3-8000001');
  await page.setViewportSize({ width: 320, height: 740 });
  await board.getByLabel('表示倍率').selectOption('200');
  await expect(board.locator('[data-status=ready]')).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await board.getByLabel('匿名計測').uncheck();
  await expect(page.getByTestId('shared-metrics')).toHaveCount(0);
  await page.getByRole('button', { name: '6表を閉じる' }).click();
  await expect(board).toHaveCount(0);
});

function expectedStock(site: number, product: number, limit = 1_000_000) {
  let count = 0;
  let sum = 0;
  let last = '';
  for (let i = 1; i <= 1_000_000 && count < limit; i++) {
    if ((site !== -1 && (i - 1) % 4 !== site) || (product !== -1 && (i - 1) % 7 !== product)) continue;
    const amount = (i * 31) % 790 + 10;
    sum += i % 3 ? amount : -amount;
    count++;
    last = 'T-' + String(i).padStart(7, '0');
  }
  return { count, sum, last };
}

test('validates the versioned scope and serves a bounded final page without returning all matches', async ({ request }) => {
  const url = '/api/async-report';
  const expected = expectedStock(3, 6);
  const params = { site: 3, product: 6, mode: 'report', version: '2', limit: 50, offset: expected.count - 4 };
  const response = await request.get(url, { params });
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  const result = await response.json();
  expect(result.rows).toHaveLength(4);
  expect(result.rows.at(-1)).toMatchObject({ code: expected.last, product: '固定金具', location: '北倉庫' });
  expect(result.report.matched).toEqual({
    count: expected.count, sum: expected.sum, facets: [{ value: '固定金具', count: expected.count }],
  });
  expect(result.report).toMatchObject({ version: '2', offset: params.offset, scope: 'movements/3/6' });
  const invalidQueries: Record<string, string | number>[] = [
    { limit: 101 }, { offset: -1 }, { site: 4 }, { product: 7 }, { mode: 'write' }, { extra: 1 },
  ];
  for (const patch of invalidQueries) {
    expect((await request.get(url, { params: { ...params, ...patch } })).status()).toBe(400);
  }
  expect((await request.get(url, { params: { ...params, version: '1' } })).status()).toBe(409);
  expect((await request.get(url, { params, headers: { origin: 'https://other.invalid' } })).status()).toBe(403);
});

test('distinguishes visible, cached and matched rows and blocks full totals on partial or stale scope', async ({ page }) => {
  await enableClipboardReadback(page);
  const panel = page.getByTestId('async-report');
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/api/async-report')) requests.push(request.url());
  });
  await page.getByRole('button', { name: '全件をサーバー照合' }).click();
  await expect(panel).toContainText('全件照合済み');
  const compare = async (id: string, site: number, product: number, limit?: number) => {
    const expected = expectedStock(site, product, limit);
    await expect(panel.getByTestId(id)).toContainText(expected.count.toLocaleString('ja-JP') + ' 件');
    await expect(panel.getByTestId(id)).toContainText(expected.sum.toLocaleString('ja-JP') + ' 個');
  };
  await compare('scope-visible', -1, -1, 8);
  await compare('scope-cached', -1, -1, 50);
  await compare('scope-matched', -1, -1);
  const copy = panel.getByRole('button', { name: '全件の集計をコピー' });
  await expect(copy).toBeEnabled();
  await panel.getByRole('button', { name: '次の50件' }).click();
  await compare('scope-cached', -1, -1, 100);
  await compare('scope-matched', -1, -1);
  await panel.getByRole('button', { name: '最後の明細' }).click();
  await expect(panel.getByTestId('taible-async-grid')).toHaveAttribute('data-end', '1000000');
  await expect(panel).toContainText('全件照合済み');
  await expect(panel.getByTestId('scope-cached')).toContainText('100 件');
  await page.getByLabel('照合する倉庫').selectOption('1');
  await compare('scope-matched', 1, -1);
  const candidate = panel.getByRole('button', { name: /座金/ });
  await expect(candidate).toContainText(expectedStock(1, 1).count.toLocaleString('ja-JP') + '件');
  await candidate.click();
  await compare('scope-matched', 1, 1);
  await compare('scope-visible', 1, 1, 8);
  await compare('scope-cached', 1, 1, 50);
  await page.getByLabel('明細だけ取得').check();
  await expect(panel).toContainText('部分集計');
  await expect(copy).toBeDisabled();
  await expect(panel.getByTestId('scope-matched')).toContainText('不明');
  await compare('scope-cached', 1, 1, 50);
  await page.getByRole('button', { name: '旧版で照合を試す' }).click();
  await expect(panel).toContainText('照合失敗');
  await expect(copy).toBeDisabled();
  await expect(panel.getByTestId('scope-cached')).toContainText('不明');
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole('button', { name: '最新版で再取得' }).click();
  await compare('scope-matched', 1, 1);
  const text = await copyByButton(page, async () => {
    await copy.click();
    await expect(panel).toContainText('全件の集計をコピーしました。');
  });
  const { count, sum } = expectedStock(1, 1);
  expect(text.split(/\r?\n/)).toEqual([
    'データ版\t倉庫\t品目\t件数\t数量（個）',
    ['2', '西倉庫', '座金', count.toLocaleString('ja-JP'), sum.toLocaleString('ja-JP')].join('\t'),
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(requests.filter(url => new URL(url).searchParams.get('version') === '1')).toHaveLength(1);
  expect(requests.every(url => Number(new URL(url).searchParams.get('limit')) === 50)).toBe(true);
});

test('reports permission errors when a copy is triggered without user activation', async ({ page, context, browserName }) => {
  // Chromium also supports background writes when the origin is granted access.
  if (browserName === 'chromium') await context.grantPermissions([]);
  const panel = page.getByTestId('async-report');
  await page.getByRole('button', { name: '全件をサーバー照合' }).click();
  await expect(panel).toContainText('全件照合済み');
  const rows = page.getByRole('button', { name: '表示中の10行をコピー' });
  const totals = panel.getByRole('button', { name: '全件の集計をコピー' });
  await expect(rows).toBeEnabled();
  await expect(totals).toBeEnabled();
  // Run both native writes from the same event loop turn, outside a user gesture.
  await rows.or(totals).evaluateAll(async buttons => {
    while (navigator.userActivation?.isActive) await new Promise(requestAnimationFrame);
    for (const button of buttons) {
      if (!(button instanceof HTMLButtonElement)) throw new Error('Expected a copy button');
      button.click();
    }
  });
  const failure = 'コピーできません。ブラウザーの権限を確認してください。';
  await expect(page.getByTestId('async-copy-status')).toHaveText(failure);
  await expect(panel.locator('output')).toHaveText(failure);
});
