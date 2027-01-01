import { expect, test, type Locator } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/async');
  await expect(page.getByTestId('async-status')).toHaveText('表示中');
  await page.getByRole('button', { name: '負荷設定を試す' }).click();
  await expect(page.getByTestId('profile-setup').getByTestId('taible-async-grid')).toHaveAttribute('data-status', 'ready');
});

const field = async (panel: Locator, name: string, value: string) => {
  await panel.getByRole('checkbox', { name: name + 'を指定' }).check();
  const input = panel.getByRole('spinbutton', { name: name + 'の要求値' });
  await input.fill(value);
  return input;
};

test('previews device, network and organization limits and keeps the selected row through explicit apply and reset', async ({ page }) => {
  const panel = page.getByTestId('profile-setup');
  const grid = panel.getByTestId('taible-async-grid');
  await grid.getByRole('grid').click({ position: { x: 35, y: 72 } });
  const selected = panel.getByTestId('profile-selection');
  await expect(selected).toContainText('T-0000002');
  const read = panel.getByTestId('profile-reads');
  await expect(read).toContainText('1回 100 行');
  const apply = panel.getByRole('button', { name: '負荷設定を適用' });
  await expect(apply).toBeDisabled();
  await panel.getByRole('combobox', { name: '用途' }).selectOption('large');
  await panel.getByRole('combobox', { name: '端末' }).selectOption('mobile');
  await panel.getByRole('combobox', { name: '回線' }).selectOption('limited');
  await expect(panel.locator('[data-field="maxCells"]')).toContainText('組織');
  await expect(panel.locator('[data-field="maxCachedBlocks"]')).toContainText('端末');
  await expect(panel.locator('[data-field="blockSize"]')).toContainText('回線');
  await expect(read).toContainText('1回 100 行');
  await apply.click();
  await expect(read).toContainText('1回 25 行');
  const fetch = panel.getByRole('button', { name: '4ブロックを取得' });
  await fetch.click();
  await expect(read).toContainText('同時取得 1 件 ／ 保持 3 ブロック');
  await expect(selected).toContainText('T-0000002');
  await panel.getByRole('button', { name: '初期値に戻す' }).click();
  await expect(read).toContainText('1回 25 行');
  await apply.click();
  await fetch.click();
  await expect(read).toContainText('1回 100 行');
  await expect(read).toContainText('同時取得 2 件 ／ 保持 5 ブロック');
  await expect(selected).toContainText('T-0000002');
});

test('validates manual limits and applies patch and history settings without discarding edited quantities', async ({ page }) => {
  const panel = page.getByTestId('profile-setup');
  const quantity = panel.getByTestId('profile-quantity');
  const history = panel.getByTestId('profile-history');
  const apply = panel.getByRole('button', { name: '負荷設定を適用' });
  const update = panel.getByRole('button', { name: '12品目に各1個追加' });
  const input = await field(panel, '更新セル上限', '');
  for (const value of ['', '-1', '1.2', '250001']) {
    await input.fill(value);
    await expect(panel.getByRole('alert')).toContainText('更新セル上限');
    await expect(apply).toBeDisabled();
    await expect(quantity).toContainText('A-1　10 個');
  }
  await input.fill('11');
  await apply.click();
  await update.click();
  await expect(panel).toContainText('更新セル上限を超えたため、変更していません。');
  await expect(history).toContainText('取消可能 0 回');
  await input.fill('12');
  await field(panel, '1回の更新セル数', '2');
  await field(panel, '履歴の回数', '1');
  await apply.click();
  await update.click();
  await expect(quantity).toContainText('A-1　11 個');
  await expect(quantity).toContainText('A-12　22 個');
  await expect(history).toContainText('取消可能 1 回');
  await panel.getByRole('button', { name: '更新を1回戻す' }).click();
  await expect(quantity).toContainText('A-1　11 個');
  await expect(quantity).toContainText('A-12　21 個');
  await panel.getByRole('button', { name: '直前の取消をやり直す' }).click();
  await expect(quantity).toContainText('A-12　22 個');
  await field(panel, '同時取得数', '1');
  await apply.click();
  await expect(history).toContainText('取消可能 1 回');
  await panel.getByRole('button', { name: '初期値に戻す' }).click();
  await expect(apply).toBeDisabled();
  await panel.getByRole('checkbox', { name: /在庫数を引き継ぎ/ }).check();
  await apply.click();
  await expect(quantity).toContainText('A-1　11 個');
  await expect(quantity).toContainText('A-12　22 個');
  await expect(history).toContainText('取消可能 0 回');
  await expect(page.getByTestId('patch-count')).toContainText('0 / 10,000');
});

test('exposes profile inputs and warnings inside a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 790 });
  const panel = page.getByTestId('profile-setup');
  await field(panel, '履歴のバイト数', '1048576');
  const input = await field(panel, '同時取得数', '0');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(panel.getByRole('alert')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await input.fill('1');
  await panel.getByRole('button', { name: '負荷設定を適用' }).click();
  await panel.getByRole('button', { name: '4ブロックを取得' }).click();
  await expect(panel.getByTestId('profile-reads')).toContainText('同時取得 1 件');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
