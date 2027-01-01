import { expect, test, type Locator, type Page } from '@playwright/test';

const projects = (page: Page) => page.getByRole('grid', { name: '案件一覧' });

async function point(page: Page, row: number, label: string) {
  const col = await projects(page).getByRole('columnheader').filter({ hasText: label }).boundingBox();
  const check = await page.getByRole('checkbox', { name: row + ' 行目を選択', exact: true }).boundingBox();
  return [col!.x + col!.width / 2, check!.y + check!.height / 2] as const;
}

/** Read the native copy payload without touching the system clipboard. */
async function copied(grid: Locator) {
  return grid.evaluate(node => {
    const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    node.dispatchEvent(event);
    return event.clipboardData!.getData('text/plain').replaceAll('\r\n', '\n');
  });
}

for (const interruption of ['details', 'missed release']) {
  test(interruption + ' leaves one selected cell until the next genuine drag', async ({ page }) => {
    await page.goto('/operations', { waitUntil: 'networkidle' });
    const grid = projects(page);
    await expect(grid).toHaveAttribute('aria-rowcount', '10');
    await grid.scrollIntoViewIfNeeded();
    if (interruption === 'missed release') {
      // A release in a separate document never reaches the grid's listeners.
      await page.evaluate(() => window.addEventListener('mouseup', e => e.stopImmediatePropagation(),
        { capture: true, once: true }));
    }
    await page.mouse.move(...await point(page, 2, '案件名'));
    await page.mouse.down();
    if (interruption === 'details') {
      // Open the real dialog while the press is still held.
      await page.getByRole('group', { name: '2 行目の操作', exact: true }).getByRole('button', { name: '詳細' })
        .evaluate(button => (button as HTMLButtonElement).click());
      await expect(page.getByRole('dialog')).toContainText('P-102');
    }
    await page.mouse.up();
    if (interruption === 'details') {
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await page.mouse.move(...await point(page, 5, '区分'), { steps: 4 });
    expect(await copied(grid)).toBe('エントランス装飾');
    await page.mouse.move(...await point(page, 1, '番号'));
    await page.mouse.down();
    await page.mouse.move(...await point(page, 2, '案件名'), { steps: 5 });
    await page.mouse.up();
    expect(await copied(grid)).toBe('P-101\t春の企画展ポスター\nP-102\tエントランス装飾');
    await expect(page.getByRole('button', { name: '元に戻す', exact: true })).toBeDisabled();
  });
}
