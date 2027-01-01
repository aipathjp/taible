import { expect, test, type Page } from '@playwright/test';

async function longPage(page: Page, route: string) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(route);
  await expect(page.getByRole('grid')).toBeVisible();
  await page.waitForFunction(() => !!document.querySelector('canvas')?.style.width);
  // Put the header in view but the lower part of the grid below the fold.
  await page.addStyleTag({ content: 'main{padding-block:480px 900px !important}' });
  const position = (await page.getByRole('grid').boundingBox())!;
  await page.evaluate(y => window.scrollTo(0, y), position.y - 510);
  const grid = (await page.getByRole('grid').boundingBox())!;
  const scroll = await page.evaluate(() => window.scrollY);
  return { grid, scroll };
}

test('an on-screen sort button keeps the page still from pointer down through click', async ({ page }) => {
  const { grid, scroll } = await longPage(page, '/master-detail');
  const sort = page.getByTestId('lattica-sort-2');
  await page.getByRole('grid').dispatchEvent('wheel', { deltaX: 90 });
  await expect.poll(async () => {
    const rect = (await sort.boundingBox())!;
    return rect.x + rect.width;
  }).toBeLessThanOrEqual(grid.x + grid.width);
  const button = (await sort.boundingBox())!;
  await page.mouse.move(button.x + 4, button.y + 5);
  await page.mouse.down();
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  await page.mouse.up();
  await expect(sort).toHaveText('▲');
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  await page.mouse.dblclick(grid.x + 76, grid.y + 36);
  await expect(page.getByTestId('lattica-editor')).toHaveValue('A-1002');
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('grid')).toBeFocused();
  await page.keyboard.type('abc');
  await expect(page.getByTestId('lattica-editor')).toHaveValue('abc');
});

test('the fifth header, popup and date editor keep the correct keyboard owner', async ({ page }) => {
  const { grid, scroll } = await longPage(page, '/editors');
  const sort = page.getByTestId('lattica-sort-4');
  const button = (await sort.boundingBox())!;
  await page.mouse.click(button.x + 4, button.y + 5);
  await expect(sort).toHaveText('▲');
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);

  const overlay = page.getByTestId('lattica-cell-overlay');
  await page.mouse.click(grid.x + grid.width - 72, grid.y + 181);
  await expect(overlay).toBeVisible();
  const box = (await overlay.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(grid.x + grid.width + 1);
  expect(box.y).toBeGreaterThanOrEqual(grid.y);
  expect(box.y + box.height).toBeLessThanOrEqual(grid.y + 181);
  const close = overlay.getByRole('button');
  await close.evaluate(button => button.focus({ preventScroll: true }));
  await expect(close).toBeFocused();
  // An uncancelled arrow can scroll the page asynchronously after Escape.
  const events = await page.evaluateHandle(() => {
    const arrows: KeyboardEvent[] = [];
    const capture = (event: KeyboardEvent) => { if (event.key.startsWith('Arrow')) arrows.push(event); };
    window.addEventListener('keydown', capture, true);
    return () => {
      window.removeEventListener('keydown', capture, true);
      return arrows.map(event => [event.key, event.defaultPrevented]);
    };
  });
  const arrows = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'];
  for (const key of [...arrows, 'Delete', 'x']) await page.keyboard.press(key);
  expect(await events.evaluate(read => read())).toEqual(arrows.map(key => [key, true]));
  await events.dispose();
  expect(await close.evaluate(button => button.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'ArrowUp', bubbles: true, cancelable: true, shiftKey: true,
  })))).toBe(true);
  await expect(overlay).toBeVisible();
  await expect(page.getByTestId('lattica-editor')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(overlay).toHaveCount(0);
  await expect(page.getByRole('grid')).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);

  await page.mouse.dblclick(grid.x + 254, grid.y + 36);
  const date = page.getByTestId('lattica-editor-date');
  await expect(date).toHaveValue('2024-04-01');
  await date.click({ position: { x: 20, y: 12 } });
  await expect(date).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('grid')).toBeFocused();
});
