import { observeSessions, test } from './demo-session';
import { expect, type Page } from '@playwright/test';
import type { ReviewState } from '../examples/playground/app/review/model';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const current = (page: Page) => page.getByTestId('review-current');
const status = (page: Page) => page.getByRole('status');
const meter = (page: Page) => page.locator('.review-meter');

// The distributed sample is a read-only table. In development, exercise
// the complete workflow against the session-bound local server.
function review(method: string, title: string, check: (page: Page) => Promise<void>) {
  test(title + ' / deployed ' + method + ' policy', async ({ page, baseURL }) => {
    const headers = { Origin: new URL(baseURL!).origin };
    // The probe exits before a session is opened. Only this read-only check can
    // retry a reset connection, never a user command or an HTTP error response.
    const probe = await page.request.post('/api/review', { headers, data: { method: 'probe' }, maxRetries: 1 });
    if (probe.status() === 403) {
      const response = await page.request.post('/api/review', { headers, data: { method } });
      expect(response.status()).toBe(403);
      expect(await response.json()).toEqual({ reason: 'local' });
      await page.goto('/review');
      await expect(page.getByText(/閲覧専用画面/)).toBeVisible();
      await expect(page.getByTestId('taible-table')).toBeVisible();
      await expect(button(page, '提案を作る')).toHaveCount(0);
      await page.setViewportSize({ width: 320, height: 740 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    } else {
      expect(probe.status()).toBe(400);
      await page.goto('/');
      await page.getByTestId('card-review').click();
      await expect(current(page)).toContainText('ミニマル');
      await check(page);
    }
  });
}

async function command(page: Page, body: object): Promise<{ code: number; data: ReviewState }> {
  return page.evaluate(async body => {
    const response = await fetch('/api/review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    return { code: response.status, data: await response.json() };
  }, body);
}

async function snapshot(page: Page) {
  const { code, data } = await command(page, { method: 'open' });
  expect(code).toBe(200);
  return data;
}

review('decide', 'previews, applies once, restores with separate approval and records rejection', async page => {
  await button(page, '提案を作る').click();
  await expect(page.locator('.review-diff')).toContainText('ミニマル → 在庫管理');
  const first = await snapshot(page);
  const approve = { method: 'decide', target: 'personal', scope: first.scope, ticket: first.review!.ticket, approved: true };
  for (const patch of [
    { target: 'shared' }, { approved: 'true' }, { changes: { template: 'print' } }, { version: 999 }, { ticket: 'other' },
  ]) expect((await command(page, { ...approve, ...patch })).code).toBe(400);
  expect((await snapshot(page)).versions).toEqual({ personal: 1, shared: 1 });
  await button(page, '共有用').click();
  await expect(button(page, '承認して反映')).toHaveCount(0);
  await button(page, '自分用').click();
  await button(page, '承認して反映').click();
  await expect(current(page)).toContainText('版 2');
  expect((await command(page, approve)).code).toBe(400);
  expect((await snapshot(page)).settings).toEqual({ personal: 'inventory', shared: 'minimal' });
  await button(page, '復元を確認').click();
  await expect(page.locator('.review-diff')).toContainText('在庫管理 → ミニマル');
  await button(page, '承認して反映').click();
  await expect(current(page)).toContainText('版 3');
  await button(page, '提案を作る').click();
  await button(page, '却下').click();
  await expect(status(page)).toContainText('却下しました');
  const after = await snapshot(page);
  expect(after.settings.personal).toBe('minimal');
  expect(after.history.map(record => record.result)).toEqual(['rejected', 'restored', 'applied']);
  expect(JSON.stringify(after.history)).not.toContain(first.review!.ticket);
});

review('withdraw', 'isolates other browsers and invalidates a pending shared change on revocation', async page => {
  const second = await page.context().browser()!.newPage();
  const close = observeSessions(second, page.url());
  try {
    await second.goto(page.url());
    await expect(current(second)).toBeVisible();
    const other = await snapshot(second);
    await button(page, '共有用').click();
    await button(page, '提案を作る').click();
    await button(page, '承認して反映').click();
    await expect(current(page)).toContainText('版 2');
    expect((await snapshot(page)).settings).toEqual({ personal: 'minimal', shared: 'inventory' });
    expect((await snapshot(second)).settings.shared).toBe('minimal');
    await button(page, '復元を確認').click();
    await expect(page.locator('.review-diff')).toBeVisible();
    const offer = await snapshot(page);
    const request = { method: 'decide', approved: true, target: 'shared', scope: offer.scope, ticket: offer.review!.ticket };
    expect((await command(second, request)).code).toBe(401);
    expect((await command(second, { ...request, scope: other.scope })).code).toBe(400);
    await button(page, '共有の変更権限を取り消す').click();
    await expect(page.locator('.review-diff')).toHaveCount(0);
    await expect(button(page, '提案を作る')).toBeDisabled();
    expect((await command(page, request)).code).toBe(400);
    const after = await snapshot(page);
    expect(after.history[0]!.result).toBe('stale');
    expect(after.settings.shared).toBe('inventory');
  } finally {
    try { await close(); }
    finally { await second.close(); }
  }
});

review('propose', 'rejects unauthorized routes, fields and settings before debit, enforces shared totals', async page => {
  async function reject() {
    const decision = page.waitForResponse(response => response.url().endsWith('/api/review') &&
      response.request().postDataJSON().method === 'decide');
    await button(page, '却下').click();
    const reply = await decision;
    expect(reply.status()).toBe(200);
    expect((await reply.json()).result).toBe('rejected');
    await expect(page.locator('.review-diff')).toHaveCount(0);
    await expect(status(page)).toContainText('却下しました');
  }
  const { scope } = await snapshot(page);
  const proposal = { scope, method: 'propose', target: 'personal', version: 1,
    destination: 'local', purpose: 'stock', columns: ['quantity', 'minimum'] };
  for (const patch of [
    { destination: 'unknown' }, { purpose: 'private' }, { columns: ['quantity', 'comment'] },
    { settings: {} }, { maxCredits: 999 }, { actor: 'forged' }, { version: 2 },
  ]) expect((await command(page, { ...proposal, ...patch })).code).toBe(400);
  for (const maxRows of [0, -1, 1.5, 101]) {
    expect((await command(page, { method: 'limits', scope, profile: 'compact', maxRows, maxOutputTokens: 16 })).code).toBe(400);
  }
  expect((await snapshot(page)).usage).toEqual({ calls: 0, credits: 0 });
  await page.getByLabel('利用環境').selectOption('compact');
  await button(page, '上限を反映').click();
  await expect(page.locator('.review-controls')).toContainText('要求 100 → 実効 20');
  await expect(page.locator('.review-controls')).toContainText('要求 512 → 実効 256');
  await button(page, '提案を作る').click();
  await reject();
  await button(page, '既定値に戻す').click();
  await expect(page.locator('.review-controls')).toContainText('実効 100（既定値）');
  await expect(meter(page)).toContainText('2 / 6');
  await page.getByLabel('目的').selectOption('paper');
  for (let i = 0; i < 2; i++) {
    await button(page, '提案を作る').click();
    await expect(page.locator('.review-diff')).toContainText('高コントラスト');
    await reject();
  }
  await expect(meter(page)).toContainText('6 / 6');
  await expect(button(page, '提案を作る')).toBeDisabled();
  expect((await command(page, proposal)).code).toBe(400);
  expect((await snapshot(page)).usage).toEqual({ calls: 3, credits: 6 });
});

review('tool', 'binds a read-only tool session and returns no output after the call limit', async page => {
  const { tools, scope } = await snapshot(page);
  expect(tools.available).toEqual(['get_cell', 'get_range']);
  const different = await command(page, { method: 'tool', scope, book: 'other', name: 'get_cell', input: { row: 0, col: 0 } });
  expect(different.data.result).toBe('denied');
  expect(different.data.tools.output).toBeUndefined();
  await button(page, '設定を読む').click();
  await expect(page.getByText(/ミニマル ／ 共有用/)).toBeVisible();
  await button(page, '書込拒否を確認').click();
  await expect(status(page)).toContainText('拒否');
  expect((await snapshot(page)).settings.personal).toBe('minimal');
  const attempt = { method: 'tool', scope, name: 'get_cell', input: { row: 0, col: 1 } };
  expect((await command(page, attempt)).data.tools.output).toEqual({ value: 'minimal' });
  const blocked = (await command(page, attempt)).data;
  expect(blocked.result).toBe('denied');
  expect(blocked.tools.output).toBeUndefined();
});

review('resume', 'rechecks membership before replay and withdraws presence after disconnect', async page => {
  await button(page, '閲覧者の編集を試す').click();
  await expect(status(page)).toContainText('拒否');
  await button(page, '選択位置を共有').click();
  await expect(page.locator('.review-output')).toContainText('表示中');
  await button(page, '提案を作る').click();
  await expect(page.locator('.review-diff')).toBeVisible();
  await button(page, '切断して変更を保留').click();
  await expect(page.locator('.review-output')).toContainText('保留 1 件 ／ 選択位置 なし');
  await button(page, '再接続して再確認').click();
  await expect(status(page)).toContainText('反映しました');
  expect((await snapshot(page)).rows[0]!.quantity).toBe(19);
  await expect(page.locator('.review-diff')).toHaveCount(0);
  await button(page, '切断して変更を保留').click();
  await button(page, '参加権限を取り消す').click();
  await expect(page.locator('.review-output')).toContainText('権限なし');
  await button(page, '再接続して再確認').click();
  await expect(status(page)).toContainText('拒否');
  const after = await snapshot(page);
  expect(after.rows[0]!.quantity).toBe(19);
  expect(after.peer).toMatchObject({ pending: 0, visibleUntil: 0, canResume: false });
});

review('close', 'drops a delayed tool result after the session ends in another tab', async page => {
  const another = await page.context().newPage();
  await another.goto(page.url());
  await expect(current(another)).toBeVisible();
  const { scope } = await snapshot(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let held = false;
  await page.route('**/api/review', async route => {
    if (route.request().postDataJSON().method !== 'tool') return route.continue();
    const response = await route.fetch();
    held = true;
    await gate;
    await route.fulfill({ response });
  });
  const finish = page.waitForResponse(r => r.url().endsWith('/api/review') && r.request().postDataJSON().method === 'tool');
  await button(page, '設定を読む').click();
  try {
    await expect.poll(() => held).toBe(true);
    await button(another, '接続を終了').click();
    await expect(status(page)).toContainText('接続が終了');
  } finally { release(); }
  await finish;
  await expect(page.getByTestId('taible-table')).toHaveCount(0);
  expect((await command(page, { method: 'refresh', scope })).code).toBe(401);
  await expect(page.locator('.review-output')).toHaveCount(0);
});

review('limits', 'hides expired reviews and closed workspaces on compact screens', async page => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.install();
  await button(page, '選択位置を共有').click();
  await expect(page.locator('.review-output')).toContainText('表示中');
  await page.clock.fastForward(31_000);
  await expect(page.locator('.review-output')).toContainText('選択位置 なし');
  await button(page, '提案を作る').click();
  await expect(page.locator('.review-diff')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.clock.fastForward(65_000);
  await expect(page.locator('.review-diff')).toHaveCount(0);
  await expect(page.getByText('有効期限を過ぎました。提案を作り直してください。')).toBeVisible();
  await page.clock.fastForward(16 * 60_000);
  await expect(page.getByTestId('taible-table')).toHaveCount(0);
  await expect(status(page)).toContainText('接続が終了');
});

review('stock', 'reconciles an unsaved draft against a participant update without losing either value', async page => {
  const local = page.getByLabel('自分の下書き', { exact: true });
  await local.fill('24');
  await button(page, '切断して変更を保留').click();
  await button(page, '再接続して再確認').click();
  await expect(page.locator('.review-stock strong')).toContainText('入力時 18 点 ／ 現在 19 点 ／ 下書き 24 点');
  await expect(local).toHaveValue('24');
  await expect(button(page, '在庫を確定')).toHaveCount(0);
  const { scope } = await snapshot(page);
  expect((await command(page, { scope, method: 'stock', revision: 1, quantity: 24 })).data.result).toBe('conflict');
  expect((await snapshot(page)).rows[0]!.quantity).toBe(19);
  await button(page, '下書きで確定').click();
  await expect(page.locator('.review-stock')).toContainText('確定値 24 点 ／ 版 3');
  expect((await snapshot(page)).rows[0]!.quantity).toBe(24);
  await local.fill('36');
  await button(page, '切断して変更を保留').click();
  await button(page, '再接続して再確認').click();
  await button(page, '確定値を採用').click();
  await expect(local).toHaveValue('25');
  expect((await snapshot(page)).rows[0]!.quantity).toBe(25);
});

review('resolvePending', 'holds stale offline changes until the actor chooses a version after reconnect', async page => {
  const local = page.getByLabel('自分の下書き', { exact: true });
  await button(page, '切断して変更を保留').click();
  await local.fill('30');
  await button(page, '在庫を確定').click();
  await expect(page.locator('.review-stock')).toContainText('確定値 30 点 ／ 版 2');
  await button(page, '再接続して再確認').click();
  await expect(page.locator('.review-stock strong')).toContainText('現在 30 点 ／ 保留分 19 点');
  const { scope } = await snapshot(page);
  const stale = await command(page, { method: 'resolvePending', scope, revision: 1, choice: 'pending' });
  expect(stale.data.result).toBe('conflict');
  expect(stale.data.rows[0]!.quantity).toBe(30);
  await button(page, '確定値を維持').click();
  await expect(status(page)).toContainText('維持');
  expect((await snapshot(page)).stockRevision).toBe(2);
  await button(page, '切断して変更を保留').click();
  await local.fill('45');
  await button(page, '在庫を確定').click();
  await button(page, '再接続して再確認').click();
  await expect(page.locator('.review-stock strong')).toContainText('現在 45 点 ／ 保留分 31 点');
  await button(page, '保留分で確定').click();
  await expect(page.locator('.review-stock')).toContainText('確定値 31 点 ／ 版 4');
  const replay = await command(page, { method: 'resolvePending', scope, revision: 4, choice: 'saved' });
  expect(replay.code).toBe(400);
  expect((await snapshot(page)).stockRevision).toBe(4);
});

review('refresh', 'opening other routes preserves both scopes and a pending decision until explicitly closed', async page => {
  await button(page, '提案を作る').click();
  await expect(page.locator('.review-diff')).toBeVisible();
  const { scope, review } = await snapshot(page);
  const headers = { Origin: new URL(page.url()).origin };
  const records = (data: object) => page.request.post('/api/records', { headers, data });
  const opened = await records({ method: 'open' });
  expect(opened.status()).toBe(200);
  const book = await opened.json();
  const decision = { method: 'decide', target: 'personal', approved: true, ticket: review!.ticket, scope };
  try {
    expect(book.scope).not.toEqual(scope);
    for (const route of ['/records', '/reports', '/entry']) {
      expect((await page.request.get(route)).status()).toBe(200);
      const live = await command(page, { method: 'refresh', scope });
      expect(live.code).toBe(200);
      expect(live.data.review?.ticket).toEqual(review!.ticket);
      const refreshed = await records({ method: 'refresh', scope: book.scope });
      expect(refreshed.status()).toBe(200);
      expect((await refreshed.json()).revision).toBe(book.revision);
    }
    expect((await command(page, decision)).code).toBe(200);
    expect((await command(page, decision)).code).toBe(400);
  } finally {
    expect((await records({ method: 'close', scope: book.scope })).status()).toBe(200);
  }
  expect((await command(page, { method: 'close', scope })).code).toBe(200);
  expect((await records({ method: 'refresh', scope: book.scope })).status()).toBe(401);
  expect((await command(page, decision)).code).toBe(401);
});
