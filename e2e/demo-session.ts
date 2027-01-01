import { expect, test as base, type Page, type Response } from '@playwright/test';

/** Follow successful opens only. Never open a session just to clean it up.
 * Tabs in one context share the cookie. A separate browser gets its own owner. */
export function observeSessions(page: Page, baseURL: string) {
  const context = page.context();
  const { origin } = new URL(baseURL);
  const scopes = new Map<string, Promise<string>>();
  const capture = (response: Response) => {
    const url = response.url();
    if (url !== origin + '/api/records' && url !== origin + '/api/review') return;
    const request = response.request();
    if (request.method() !== 'POST' || !response.ok() || request.postDataJSON().method !== 'open') return;
    scopes.set(url, response.json().then(body => body.scope));
  };
  context.on('response', capture);
  return async () => {
    context.off('response', capture);
    for (const [url, value] of scopes) {
      const scope = await value;
      expect(typeof scope).toBe('string');
      const closed = await context.request.post(url, {
        headers: { Origin: origin }, data: { method: 'close', scope },
      });
      // Tests that exercise explicit termination have already lost their cookie.
      expect([200, 401]).toContain(closed.status());
    }
  };
}

export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    const close = observeSessions(page, baseURL!);
    try { await use(page); }
    finally { await close(); }
  },
});
