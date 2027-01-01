import { expect, test, type Locator } from '@playwright/test';

// Native close() restores focus immediately, but queues the close event.
// Activate the next control in that gap and wait for the real notification.
async function reopenBeforeCloseEvent(next: Locator) {
  await next.evaluate((control: HTMLButtonElement) => {
    const dialog = document.querySelector<HTMLDialogElement>('#weekly-detail[open]')!;
    const closed = new Promise<void>(resolve => dialog.addEventListener('close', () => resolve(), { once: true }));
    dialog.querySelector('button')!.click();
    control.focus();
    control.click();
    return closed;
  });
}

test('the form waits for IME, retries the failed record and leaves the comparison read-only', async ({ page }) => {
  await page.goto('/reports', { waitUntil: 'networkidle' });
  const current = page.getByRole('grid').first();
  const previous = page.getByRole('grid').last();
  const editor = current.getByTestId('lattica-editor');
  const submit = page.getByRole('button', { name: '記録を確定' });
  const dialog = page.getByRole('dialog', { name: '確定した記録' });
  await current.press('Tab');
  await expect(current.getByRole('gridcell')).toHaveAttribute('aria-label', /実績.*408/);
  await current.press('F2');
  await editor.fill('410');
  await editor.press('Tab');
  await current.press('F2');
  await editor.dispatchEvent('compositionstart');
  await submit.click();
  await expect(current.getByRole('alert')).toContainText('変換');
  await expect(dialog).toHaveCount(0);
  await editor.dispatchEvent('compositionend');
  await editor.press('Tab');
  await expect(current.getByRole('gridcell')).toHaveAttribute('aria-label', /2 行目.*実績/);
  await current.press('F2');
  await editor.fill('-1');
  await submit.click();
  await expect(dialog).toHaveCount(0);
  await expect(current.getByRole('alert')).toContainText('保存できません');
  await expect(current.getByRole('gridcell')).toHaveAttribute('aria-label', /2 行目.*実績.*-1/);
  await current.press('F2');
  await editor.fill('460');
  await submit.click();
  await expect(dialog).toContainText('18,515 個');
  await dialog.getByRole('button', { name: '表に戻る' }).click();
  await previous.press('ArrowRight');
  await previous.press('ArrowRight');
  await previous.press('ArrowRight');
  await previous.press('ArrowRight');
  await expect(previous.getByRole('gridcell')).toHaveAttribute('aria-description', /読み取り専用/);
  await previous.press('F2');
  await expect(previous.getByTestId('lattica-editor')).toHaveCount(0);
});

test.describe('server-rendered report', () => {
  test.use({ javaScriptEnabled: false });
  test('holds the zoom control until client events can handle it', async ({ page }) => {
    await page.goto('/reports', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main.reports')).toHaveAttribute('aria-busy', 'true');
    const zoom = page.locator('main.reports header select');
    await expect(zoom).toBeDisabled();
    await expect(zoom).toHaveValue('100');
    // SSR must not expose controls that cannot receive a key yet.
    await expect(page.locator('[data-table-id="previous"] .tb-cell-component')).toHaveCount(0);
  });
});

test('zoom keeps controls, right clicks, releases and editor geometry on the same cell', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/reports', { waitUntil: 'networkidle' });
  const grid = page.getByRole('grid').first();
  const header = (n: number) => grid.getByTestId('lattica-sort-' + n).locator('xpath=ancestor::*[@role="columnheader"]');
  const note = page.getByRole('dialog', { name: '引継ぎの編集' });
  const control = page.getByLabel('倍率');
  const resolution = () => grid.locator('canvas').first().evaluate(canvas => {
    const element = canvas as HTMLCanvasElement;
    return Math.round(100 * element.width / element.clientWidth / devicePixelRatio);
  });
  await expect(page.locator('main.reports')).toHaveAttribute('aria-busy', 'false');
  await expect(control).toBeEnabled();
  await expect.poll(resolution).toBe(100);
  for (const zoom of [125, 200]) {
    await control.selectOption(String(zoom));
    await expect(control).toHaveValue(String(zoom));
    await expect.poll(resolution).toBe(zoom);
    const location = (await header(1).boundingBox())!;
    const x = location.x + location.width / 2;
    const y = location.y + location.height + 12 * zoom / 100;
    await page.mouse.click(x, y, { button: 'right' });
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(note).toHaveCount(0);
    await page.mouse.click(x, y);
    await expect(note).toContainText('S-101');
    await page.keyboard.press('Escape');
    await expect(note).toHaveCount(0);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + location.width, y + 24 * zoom / 100, { steps: 8 });
    await page.mouse.up();
    await expect(note).toHaveCount(0);
    await expect(grid.getByRole('gridcell')).toHaveAttribute('aria-description', /B1 から C2/);
    await grid.press('Tab');
    await grid.press('F2');
    const editor = grid.getByTestId('lattica-editor');
    await expect(editor).toBeVisible();
    const input = (await editor.boundingBox())!;
    const target = (await header(4).boundingBox())!;
    expect(Math.abs(input.x - target.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(input.width - target.width)).toBeLessThanOrEqual(1);
    await editor.press('Escape');
    await grid.press('ArrowLeft');
    await grid.press('ArrowLeft');
    await grid.press('ArrowLeft');
    await grid.press('ArrowLeft');
  }
});

test('a narrow keyed overlay owns text input, composition, clipboard and dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto('/reports', { waitUntil: 'networkidle' });
  const button = page.getByRole('button', { name: '引継ぎを編集' });
  const note = page.getByRole('dialog', { name: '引継ぎの編集' });
  await button.click();
  const text = note.getByRole('textbox');
  await text.fill('出荷ABC');
  await text.press('ArrowLeft');
  await text.press('Backspace');
  await expect(text).toHaveValue('出荷AC');
  await text.dispatchEvent('compositionstart');
  await text.dispatchEvent('compositionend');
  await note.getByRole('button', { name: '反映' }).click();
  await expect(note).toHaveCount(0);
  await expect(page.getByRole('grid').first().getByTestId('lattica-ime-surface')).toBeFocused();
  await page.getByLabel('倍率').selectOption('200');
  await button.click();
  await expect(text).toHaveValue('出荷AC');
  const action = note.getByRole('button', { name: '反映' });
  await expect(action).toBeInViewport({ ratio: 1 });
  const box = (await text.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual((await action.boundingBox())!.y + 1);
  await note.getByRole('button', { name: 'キャンセル' }).click();
  await expect(note).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('registered links and badges are confined to their painted hit areas on the comparison grid', async ({ page }) => {
  await page.setViewportSize({ width: 1520, height: 1260 });
  // Press as soon as the link exists, even with a cold JS bundle.
  await page.goto('/reports', { waitUntil: 'commit' });
  const previous = page.getByRole('grid').last();
  const link = previous.getByRole('link', { name: 'S-101' });
  const modal = page.getByRole('dialog', { name: '生産数の比較' });
  await link.press('Enter');
  await expect(modal).toContainText('S-101');
  await expect(modal).toContainText('今週 408 個');
  await expect(page.locator('main.reports')).toHaveAttribute('aria-busy', 'false');
  await reopenBeforeCloseEvent(link);
  await expect(modal).toContainText('S-101');
  await expect(modal).toContainText('今週 408 個');
  await expect(modal.getByRole('button')).toBeFocused();
  await modal.getByRole('button').click();
  await expect(link).toBeFocused();
  const badge = previous.getByTitle('S-101 の生産数を比較');
  const rect = (await badge.boundingBox())!;
  await page.mouse.click(rect.x - 4, rect.y + rect.height / 2);
  await expect(modal).toHaveCount(0);
  await expect(previous.getByRole('gridcell')).toHaveAttribute('aria-label', /1 行目.*差異.*-7/);
  await badge.click();
  await expect(modal).toContainText('前週 413 個');
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  const current = page.getByRole('grid').first();
  await expect(current.getByRole('link')).toHaveCount(0);
});

test('last comparison link and badge keep the selected cell until a real drag begins', async ({ page }) => {
  await page.setViewportSize({ width: 1520, height: 1260 });
  await page.goto('/reports', { waitUntil: 'networkidle' });
  const previous = page.getByRole('grid', { name: '前週 参照用' });
  const modal = page.getByRole('dialog', { name: '生産数の比較' });
  const link = (name: string) => previous.getByRole('link', { name, exact: true });
  const selected = () => previous.evaluate(node => {
    const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    node.dispatchEvent(event);
    return event.clipboardData!.getData('text/plain').replaceAll('\r\n', '\n');
  });

  // Click the space beside a link, then activate a different, newly rendered one.
  const first = (await link('S-101').boundingBox())!;
  await page.mouse.click(first.x - 5, first.y + first.height / 2);
  await expect(modal).toHaveCount(0);
  expect(await selected()).toBe('S-101');
  await previous.locator('[role=scrollbar][aria-orientation=vertical]').press('End');
  await link('S-132').click();
  await expect(modal).toContainText('S-132');
  await expect(modal).toContainText('今週 697 個');
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  const badge = previous.getByTitle('S-131 の生産数を比較');
  await badge.press('Enter');
  await expect(modal).toContainText('S-131');
  await expect(modal).toContainText('前週 645 個');
  await expect(modal.getByRole('button')).toBeFocused();
  await reopenBeforeCloseEvent(link('S-132'));
  await expect(modal).toContainText('S-132');
  await expect(modal).toContainText('今週 697 個');
  await expect(modal.getByRole('button')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(link('S-132')).toBeFocused();
  await badge.press('Enter');
  await expect(modal).toContainText('S-131');
  await modal.getByRole('button').click();
  await expect(modal).toHaveCount(0);
  await expect(badge).toBeFocused();
  await expect(page.locator('#weekly-detail')).toBeEmpty();

  const column = (i: number) => previous.getByTestId('lattica-sort-' + i)
    .locator('xpath=ancestor::*[@role="columnheader"]').boundingBox();
  const plan = (await column(3))!;
  const actual = (await column(4))!;
  const row31 = (await link('S-131').boundingBox())!;
  const row32 = (await link('S-132').boundingBox())!;
  await page.mouse.move(actual.x + 10, row32.y + row32.height / 2);
  expect(await selected()).toBe('S-101');
  await page.mouse.move(plan.x + 10, row31.y + row31.height / 2);
  await page.mouse.down();
  await page.mouse.move(actual.x + 10, row32.y + row32.height / 2, { steps: 4 });
  await page.mouse.up();
  expect(await selected()).toBe('640\t645\n690\t702');
  await expect(modal).toHaveCount(0);
});

test('synchronization is explicit and keeps period and horizontal position independent of column order', async ({ page }) => {
  await page.setViewportSize({ width: 740, height: 1260 });
  await page.goto('/reports', { waitUntil: 'networkidle' });
  const first = page.getByRole('grid').first();
  const second = page.getByRole('grid').last();
  await page.getByText('比較の設定・期間', { exact: true }).click();
  const period = page.getByLabel('今週の期間');
  const other = page.getByLabel('前週の期間');
  await period.selectOption('first');
  await expect(first).toHaveAttribute('aria-rowcount', '15');
  await expect(second).toHaveAttribute('aria-rowcount', '32');
  await page.getByRole('checkbox', { name: '期間', exact: true }).check();
  await period.selectOption('second');
  await expect(second).toHaveAttribute('aria-rowcount', '17');
  await expect(other).toHaveValue('second');
  await page.getByRole('checkbox', { name: '列幅' }).check();
  const header = (index: number) => page.getByRole('grid').nth(index)
    .getByTestId('lattica-sort-1').locator('xpath=ancestor::*[@role="columnheader"]');
  const start = (await header(0).boundingBox())!;
  const edge = start.x + start.width - 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(edge, y);
  await page.mouse.down();
  await page.mouse.move(edge + 39, y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await header(1).boundingBox())!.width).toBeGreaterThan(start.width + 32);
  await page.getByRole('checkbox', { name: '横スクロール' }).check();
  const bar = (index: number) => page.getByRole('grid').nth(index).locator('[role=scrollbar][aria-orientation=horizontal]');
  await bar(0).press('ArrowRight');
  await expect(bar(0)).not.toHaveAttribute('aria-valuenow', '0');
  await expect(bar(1)).toHaveAttribute('aria-valuenow', (await bar(0).getAttribute('aria-valuenow'))!);
  await bar(0).press('Home');
  await expect(bar(1)).toHaveAttribute('aria-valuenow', '0');
});

test('preview and print repeat authorized headers and preserve filtered totals and edits', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1190 });
  await page.goto('/reports', { waitUntil: 'networkidle' });
  const grid = page.getByRole('grid').first();
  await grid.press('Tab');
  await grid.press('F2');
  const editor = grid.getByTestId('lattica-editor');
  await editor.fill('641');
  await editor.press('Tab');
  await page.getByRole('button', { name: '印刷プレビュー' }).click();
  const preview = page.getByRole('region', { name: '印刷プレビュー' });
  const tables = preview.getByRole('table');
  await expect(tables).toHaveCount(6);
  await expect(tables.first().locator('del')).toHaveText('408');
  await expect(tables.first().locator('ins')).toHaveText('641');
  await expect(tables.nth(2).locator('tfoot')).toContainText('18,751');
  await expect(tables.nth(1).locator('thead')).toContainText('実績 (個)');
  await expect(preview.locator('table').first()).not.toContainText('引継ぎ');
  await expect(preview).not.toContainText('午後に再検査');
  await page.getByText('比較の設定・期間', { exact: true }).click();
  await page.getByLabel('今週の期間').selectOption('first');
  await expect(tables).toHaveCount(5);
  const total = (await tables.nth(1).locator('tfoot').textContent())!;
  expect(total).not.toContain('18,751');
  await page.emulateMedia({ media: 'print' });
  const paper = page.locator('.tb-group-print');
  await expect(paper).toHaveCount(5);
  await expect(paper.nth(2).locator('caption')).toContainText('前週');
  await expect(page.locator('[data-table-id="previous"]')).toHaveCSS('break-before', 'page');
  await expect(paper.nth(1).locator('tfoot')).toHaveText(total);
  await expect(page.locator('.report-display')).not.toContainText('午後に再検査');
  await expect(paper.first().locator('ins')).toHaveText('641');
});
