import { expect, type Locator, type Page } from '@playwright/test';

const canReadClipboard = (page: Page) => page.context().browser()!.browserType().name() === 'chromium';

export async function enableClipboardReadback(page: Page) {
  if (canReadClipboard(page)) await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
}

/**
 * Observe the exact payload of a successful native write in engines without
 * programmatic read permission. A failed write stays a failure for the page.
 */
export async function copyByButton(page: Page, clickAndVerify: () => Promise<void>) {
  if (canReadClipboard(page)) {
    await clickAndVerify();
    return page.evaluate(() => navigator.clipboard.readText());
  }
  const observer = await page.evaluateHandle(() => {
    const clipboard = navigator.clipboard;
    const native = clipboard.writeText;
    let payload: string | undefined;
    clipboard.writeText = async function (text) {
      await native.call(this, text);
      payload = text;
    };
    return { read: () => payload, restore: () => { clipboard.writeText = native; } };
  });
  try {
    await clickAndVerify();
    const text = await observer.evaluate(record => record.read());
    expect(text).toBeDefined();
    return text!;
  } finally {
    await observer.evaluate(record => record.restore());
    await observer.dispose();
  }
}

/** Require the focused grid to supply text and take ownership of the event. */
export async function copySelectedCell(grid: Locator) {
  const page = grid.page();
  await expect(grid).toBeFocused();
  const text = await grid.evaluate(node => {
    const event = new ClipboardEvent('copy', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    node.dispatchEvent(event);
    if (!event.defaultPrevented) throw Error('The grid did not handle copy');
    return event.clipboardData!.getData('text/plain');
  });
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+C' : 'Control+C');
  if (canReadClipboard(page)) await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  return text;
}
