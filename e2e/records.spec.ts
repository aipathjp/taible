import { readFile } from 'node:fs/promises';
import { observeSessions, test } from './demo-session';
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { Screen } from '../examples/playground/app/records/model';

// A deployed example is read-only. Exercise its actual denial and the local
// reading UI for each method. The default dev server runs the storage paths.
function records(
  method: string, title: string,
  check: (args: { page: Page; browser: Browser; context: BrowserContext }) => Promise<void>,
) {
  test(title + ' / deployed ' + method + ' boundary', async ({ page, browser, context, baseURL }) => {
    const headers = { Origin: new URL(baseURL!).origin };
    const probe = await page.request.post('/api/records', { headers, data: { method: 'probe' } });
    if (probe.status() === 403) {
      const blocked = await page.request.post('/api/records', { headers, data: { method } });
      expect(blocked.status()).toBe(403);
      expect(await blocked.json()).toEqual({ reason: 'local' });
      await page.goto('/records');
      await expect(page.getByText(/閲覧のみ可能です/)).toBeVisible();
      await expect(page.getByTestId('taible-table')).toBeVisible();
      await expect(page.getByRole('button', { name: '保存して照合' })).toHaveCount(0);
      await page.getByTestId('lattica-sort-2').click();
      await page.setViewportSize({ width: 320, height: 740 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    } else {
      expect(probe.status()).toBe(400);
      await check({ page, browser, context });
    }
  });
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first();
const version = (page: Page, n: number) => expect(page.locator('.rec-badge')).toHaveText('保存先の版 ' + n);
const details = (page: Page) => page.locator('dialog[open]');

async function snapshot(page: Page): Promise<Screen> {
  return page.evaluate(async () => {
    const response = await fetch('/api/records', {
      method: 'POST', body: JSON.stringify({ method: 'open' }), headers: { 'Content-Type': 'application/json' },
    });
    if (!response.ok) throw new Error('Local service unavailable');
    return response.json();
  });
}

async function enter(page: Page) {
  await page.goto('/records');
  await version(page, 1);
}
async function edit(page: Page, value: string) {
  const grid = page.getByTestId('lattica-grid').first();
  const header = page.getByTestId('lattica-filter-2').first();
  const label = (await header.boundingBox())!;
  const record = (await button(page, '詳細').boundingBox())!;
  const bounds = (await grid.boundingBox())!;
  await grid.dblclick({ position: {
    x: label.x - bounds.x - 10, y: record.y - bounds.y + record.height / 2,
  } });
  const editor = page.getByTestId('lattica-editor');
  await editor.fill(value);
  await editor.press('Enter');
}

records('open', 'isolates anonymous sessions, preserves empty text, zero and null and checks every revision', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByTestId('card-records').click();
  await version(page, 1);
  const another = await browser.newPage();
  const close = observeSessions(another, page.url());
  try {
    await another.goto(page.url());
    await version(another, 1);
    expect((await snapshot(another)).scope !== (await snapshot(page)).scope).toBe(true);
    await button(page, '詳細').click();
    await details(page).getByLabel('品名').fill('');
    await details(page).getByLabel('数量').fill('-1');
    await details(page).getByLabel('時刻').fill('');
    await button(page, '明細を保存').click();
    await expect(details(page).getByRole('alert')).toBeVisible();
    expect((await snapshot(page)).revision).toBe(1);
    await details(page).getByLabel('数量').fill('０');
    await button(page, '明細を保存').click();
    await version(page, 2);
    const result = await snapshot(page);
    expect(result.rows[0]!.values).toMatchObject({ name: '', quantity: 0, time: null });
    expect(result.audit[0]).toMatchObject({ count: 3, result: 'saved' });
    expect((await snapshot(another)).rows[0]!.values.quantity).toBe(12);
    await button(page, '元に戻す').click();
    await version(page, 3);
    expect((await snapshot(page)).rows[0]!.values).toMatchObject({ name: '平袋', quantity: 12, time: '09:00' });
    await button(page, 'やり直す').click();
    await version(page, 4);
    expect((await snapshot(page)).rows[0]!.values.quantity).toBe(0);
    await page.setViewportSize({ width: 320, height: 760 });
    await expect(page.getByTestId('taible-table')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  } finally {
    try { await close(); }
    finally { await another.close(); }
  }
});

records('save', 'saves the physical key after sorting, protects locked fields, cancels drafts and restores deleted rows', async ({ page }) => {
  await enter(page);
  await page.getByTestId('lattica-sort-2').click();
  await page.getByTestId('lattica-sort-2').click();
  await edit(page, '９８');
  const summary = page.locator('.rec-pending').first();
  await expect(summary).toContainText('98');
  const key = (await summary.locator('strong').innerText()).split(' ')[0]!;
  await button(page, '保存して照合').click();
  await version(page, 2);
  const result = await snapshot(page);
  expect(result.rows.find(row => row.key === key)?.values.quantity).toBe(98);
  expect(result.rows[0]!.values.quantity).toBe(12);
  await button(page, '＋ 明細を追加').click();
  await button(page, '下書きを取り消す').click();
  expect((await snapshot(page)).revision).toBe(2);
  await page.reload();
  await version(page, 2);
  await button(page, '複製').click();
  await button(page, '保存して照合').click();
  await version(page, 3);
  expect((await snapshot(page)).rows.at(-1)!.values.name).toBe('平袋');
  await page.reload();
  await version(page, 3);
  await button(page, '削除').click();
  await button(page, '閉じる').click();
  expect((await snapshot(page)).revision).toBe(3);
  await page.getByRole('button', { name: '削除', exact: true }).nth(2).click();
  await button(page, '削除する').click();
  await version(page, 4);
  expect((await snapshot(page)).rows[2]!.deletedAt).not.toBeNull();
  await button(page, '元に戻す').click();
  await version(page, 5);
  expect((await snapshot(page)).rows[2]!.deletedAt).toBeNull();
});

records('refresh', 'two tabs compare conflicting edits and merge only explicitly accepted changes', async ({ page, context }) => {
  await enter(page);
  const other = await context.newPage();
  await enter(other);
  await button(page, '詳細').click();
  await button(other, '詳細').click();
  await details(page).getByLabel('品名').fill('変更後');
  await details(other).getByLabel('数量').fill('１８');
  await button(page, '明細を保存').click();
  await version(page, 2);
  await button(other, '明細を保存').click();
  await expect(other.locator('.rec-pending')).toContainText('変更後');
  await expect(other.locator('.rec-pending')).toContainText('18');
  await button(other, '自分の変更分で保存').click();
  await version(other, 3);
  expect((await snapshot(page)).rows[0]!.values).toMatchObject({ name: '変更後', quantity: 18 });
  await button(page, '再読込').click();
  await version(page, 3);
  await button(page, '元に戻す').click();
  await expect(page.locator('.rec-message')).toContainText('保存先の版');
  expect((await snapshot(page)).revision).toBe(3);
});

records('receipt', 'lost response blocks navigation and reconciles the original receipt without writing twice', async ({ page }) => {
  await enter(page);
  let writes = 0;
  let checks = 0;
  await page.route('**/api/records', async route => {
    const method = route.request().postDataJSON().method;
    if (method === 'receipt') checks++;
    if (method === 'save') {
      writes++;
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  await edit(page, '５００');
  await button(page, '詳細').click();
  await expect(page.locator('.rec-pending')).toContainText('要照合');
  await expect(details(page)).toHaveCount(0);
  await button(page, '受領状況を照会して再試行').click();
  await expect(page.locator('.rec-pending')).toHaveCount(0);
  expect(writes).toBe(1);
  expect(checks).toBe(1);
  const result = await snapshot(page);
  expect(result.revision).toBe(2);
  expect(result.rows[0]!.values.quantity).toBe(500);
  expect(result.audit).toHaveLength(1);
});

records('close', 'denies untrusted grants, unauthorized fields, stale versions and closed scopes at storage', async ({ page }) => {
  await enter(page);
  const data = await snapshot(page);
  const results = await page.evaluate(async scope => {
    async function post(body: object) {
      const response = await fetch('/api/records', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      return response.ok ? (await response.json())?.result : response.status;
    }
    const change = { scope, key: 'R001', baseRevision: 1, operationId: crypto.randomUUID(), action: 'update', changes: { name: 'hidden value' } };
    const command = { method: 'save', scope, change };
    return [
      await post({ ...command, isAdmin: true }),
      await post({ ...command, scope: 'another' }),
      await post({ ...command, change: { ...change, changes: { confirmed: false } } }),
      await post({ ...command, change: { ...change, key: 'R009' } }),
      await post({ ...command, change: { ...change, baseRevision: 0 } }),
      await post({ ...command, change: { ...change, changes: { quantity: -1 } } }),
    ];
  }, data.scope);
  expect(results).toEqual([400, 403, 'forbidden', 'forbidden', 'conflict', 'invalid']);
  const after = await snapshot(page);
  expect(after.rows).toEqual(data.rows);
  expect(JSON.stringify(after.audit)).not.toContain('hidden value');
  const another = await page.context().newPage();
  await enter(another);
  await button(another, '接続を終了').click();
  await button(page, '再読込').click();
  await expect(page.getByTestId('taible-table')).toHaveCount(0);
});

records('evidence', 'matches page totals, drill records, CSV and reset on a new filter', async ({ page }) => {
  await enter(page);
  const report = page.locator('.rec-report');
  await expect(report.locator('.rec-result')).toContainText('保存先と一致');
  const data = (await snapshot(page)).rows.filter(row => row.values.period === '2027-01');
  const sum = data.reduce((total, r) => total + Number(r.values.quantity), 0);
  await expect(report.locator('.rec-total')).toContainText('条件一致 24 件');
  await button(page, '総計の明細').click();
  await expect(report.getByText('根拠 24 件', { exact: false })).toContainText(sum.toLocaleString('ja-JP') + ' 点');
  await button(page, '北・梱包の明細').click();
  await expect(report.locator('.rec-pending')).toContainText('根拠 2 件');
  await button(page, '次のページ').click();
  await expect(report.getByText(/表示 7–12/)).toBeVisible();
  const download = page.waitForEvent('download');
  await button(page, '条件一致全件を CSV 保存').click();
  const csv = await readFile(await (await download).path(), 'utf8');
  const lines = csv.trim().split(/\r?\n/).slice(1);
  expect(lines.length).toBe(24);
  expect(lines.reduce((total, line) => total + Number(line.split(',')[4]), 0)).toBe(sum);
  await report.getByRole('combobox', { name: '地区', exact: true }).selectOption('北');
  await button(page, '条件を適用').click();
  await expect(report.locator('.rec-total')).toContainText('条件一致 6 件');
  await expect(report.getByText(/表示 1–6/)).toBeVisible();
  await report.getByLabel('数量の下限').fill('999999');
  await button(page, '条件を適用').click();
  await expect(report.getByText('該当する明細はありません。')).toBeVisible();
  await expect(report.getByRole('button', { name: '対象を確認' })).toHaveCount(0);
});

records('apply', 'confirms one matching-set update across pages and excludes protected and unchecked records', async ({ page }) => {
  await enter(page);
  const report = page.locator('.rec-report');
  await button(page, '対象を確認').click();
  await expect(report.getByText(/対象 .* 件 ・ 除外 0/)).toBeVisible();
  await report.getByLabel('条件一致全件', { exact: true }).check();
  const excluded = report.locator('.rec-items input:enabled').first();
  const key = (await excluded.getAttribute('aria-label'))!.split(' ')[0];
  await excluded.check();
  await button(page, '次のページ').click();
  await button(page, '対象を確認').click();
  await expect(report.getByText('対象 21 件 ・ 除外 1 ・ 重複 0 ・ 保護 2')).toBeVisible();
  const sent = page.waitForRequest(r => r.url().endsWith('/api/records') && r.postDataJSON().method === 'apply');
  await button(page, '確認した明細を更新').click();
  await version(page, 22);
  const data = await snapshot(page);
  expect(data.rows.filter(r => r.values.time === '14:00')).toHaveLength(21);
  expect(data.rows.filter(r => r.key === key || r.values.confirmed || r.values.period !== '2027-01')
    .every(r => r.revision === 1)).toBe(true);
  const status = await page.evaluate(async body => (await fetch('/api/records', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
  })).status, (await sent).postData()!);
  expect(status).toBe(409);
  expect((await snapshot(page)).revision).toBe(22);
});

records('preview', 'rejects a stale preview after a different tab has saved', async ({ page, context }) => {
  await enter(page);
  const second = await context.newPage();
  await enter(second);
  await button(page, '対象を確認').click();
  await expect(button(page, '確認した明細を更新')).toBeVisible();
  await edit(second, '44');
  await button(second, '保存して照合').click();
  await version(second, 2);
  await button(page, '確認した明細を更新').click();
  await expect(page.locator('.rec-report [role=alert]')).toBeVisible();
  const data = await snapshot(page);
  expect(data.revision).toBe(2);
  expect(data.rows.filter(r => r.values.time === '14:00')).toHaveLength(0);
  await button(page, '集計を再読込').click();
  await version(page, 2);
  await expect(button(page, '確認した明細を更新')).toHaveCount(0);
});

records('report', 'retries temporary reads and recovers only the current scope', async ({ page }) => {
  let loads = 0;
  await page.route('**/api/records', async route => {
    if (route.request().postDataJSON().method === 'report' && ++loads === 1) {
      return route.fulfill({ status: 503, headers: { 'Retry-After': '0' } });
    }
    return route.continue();
  });
  await enter(page);
  await expect(page.locator('.rec-result')).toContainText('保存先と一致');
  expect(loads).toBe(2);
  await page.locator('.rec-report select[name=period]').selectOption('2026-12');
  await button(page, '条件を適用').click();
  await expect(page.locator('.rec-report .rec-total')).toContainText('条件一致 12 件');
  await button(page, '接続を終了').click();
  await expect(page.locator('.rec-report')).toHaveCount(0);
});

async function paste(page: Page, input: string) {
  const panel = page.locator('.rec-paste');
  if (!await panel.locator('textarea').isVisible()) {
    await panel.locator('summary').click();
  }
  await page.getByLabel('貼り付ける表示値').fill(input);
  await button(page, '貼り付けを確認').click();
  await expect(panel.getByRole('table')).toBeVisible();
  return panel;
}

records('paste', 'previews native paste, corrects a value and reconciles one lost atomic reply', async ({ page }) => {
  await enter(page);
  await page.getByLabel('入力後に自動保存').check();
  const grid = page.getByTestId('lattica-grid');
  const header = (await page.getByTestId('lattica-filter-1').boundingBox())!;
  const row = (await button(page, '詳細').boundingBox())!;
  const bounds = (await grid.boundingBox())!;
  await grid.click({ position: { x: header.x - bounds.x - 12, y: row.y - bounds.y + row.height / 2 } });
  const native = () => grid.evaluate(element => {
    const event = new ClipboardEvent('paste', { clipboardData: new DataTransfer(), cancelable: true, bubbles: true });
    event.clipboardData!.setData('text/plain', '変更\t０\t\n別の品名\t-1\t９４５');
    element.dispatchEvent(event);
  });
  await native();
  await expect(page.getByLabel('修正 5')).toBeVisible();
  await expect(button(page, '承認して保存')).toBeDisabled();
  await button(page, '貼り付けを取り消す').click();
  await native();
  await page.getByLabel('修正 5').fill('１，５００');
  await button(page, '修正内容を再確認').click();
  await expect(page.locator('.rec-paste table')).toContainText('09:45');
  await expect(page.locator('.rec-paste table')).toContainText('1500');
  expect((await snapshot(page)).revision).toBe(1);
  const calls: string[] = [];
  await page.route('**/api/records', async route => {
    const method = route.request().postDataJSON().method;
    if (method === 'pasteReceipt' || method === 'paste' || method === 'save') calls.push(method);
    if (method === 'paste') {
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  await button(page, '承認して保存').click();
  await expect(page.locator('.rec-paste')).toContainText('一括保存 2 件');
  expect(calls).toEqual(['paste', 'pasteReceipt']);
  await version(page, 3);
  await page.reload();
  await version(page, 3);
  const after = await snapshot(page);
  expect(after.rows[0]!.values).toMatchObject({ name: '変更', quantity: 0, time: null });
  expect(after.rows[1]!.values).toMatchObject({ name: '別の品名', quantity: 1500, time: '09:45' });
  expect(after.audit).toHaveLength(2);
  const panel = await paste(page, '変更\t\t');
  await expect(panel).toContainText('変更 0 セル');
  await expect(button(page, '承認して保存')).toBeDisabled();
  await page.setViewportSize({ width: 320, height: 740 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

records('pasteReceipt', 'a rejected second row rolls back every atomic row, receipt and audit', async ({ page }) => {
  await enter(page);
  const first = await snapshot(page);
  const denied = await page.evaluate(async scope => {
    const results = [];
    for (const [key, changes, baseRevision] of [
      ['R009', { quantity: 3 }, 1], ['R002', { quantity: -3 }, 1],
      ['R002', { confirmed: true }, 1], ['R002', { quantity: 3 }, 2],
    ]) {
      const operationId = crypto.randomUUID();
      const batch = [{ key: 'R001', changes: { quantity: 0 }, baseRevision: 1 }, { key, changes, baseRevision }];
      for (const method of ['paste', 'pasteReceipt']) {
        const response = await fetch('/api/records', {
          method: 'POST', body: JSON.stringify({ method, scope, revision: 1, operationId, batch }),
          headers: { 'Content-Type': 'application/json' },
        });
        results.push(response.ok ? (await response.json()).count : response.status);
      }
    }
    return results;
  }, first.scope);
  expect(denied).toEqual([409, 0, 409, 0, 409, 0, 409, 0]);
  expect(await snapshot(page)).toEqual(first);
  const panel = await paste(page, Array.from({ length: 9 }, () => '改定').join('\n'));
  await expect(panel.locator('table')).toContainText('保護');
  await expect(button(page, '承認して保存')).toBeDisabled();
  await panel.getByLabel('行ごとに保存').check();
  await panel.getByLabel('反映できるセルだけを保存').check();
  await button(page, '承認して保存').click();
  await version(page, 9);
  expect((await snapshot(page)).rows[8]!.revision).toBe(1);
});

records('save', 'resumes only unconfirmed rows after a delayed first write and a lost reply', async ({ page }) => {
  await enter(page);
  const panel = await paste(page, '前半\t45\n後半\t46\n末尾\t47');
  await panel.getByLabel('行ごとに保存').check();
  let proceed!: () => void;
  const release = new Promise<void>(resolve => { proceed = resolve; });
  const writes: string[] = [];
  await page.route('**/api/records', async route => {
    const { method, change } = route.request().postDataJSON();
    if (method === 'save') {
      writes.push(change.key);
      if (writes.length === 1) await release;
      if (writes.length === 2) {
        await route.fetch();
        return route.abort();
      }
    }
    return route.continue();
  });
  await button(page, '承認して保存').click();
  try {
    await expect.poll(() => writes.length).toBe(1);
    await button(page, '保存を中断').click();
  } finally { proceed(); }
  await expect(panel).toContainText('未確認 2 件');
  await version(page, 2);
  await button(page, '未確認分を再照合して保存').click();
  await expect(page.locator('.rec-pending').first()).toContainText('要照合');
  await version(page, 3);
  await button(page, '未確認分を再照合して保存').click();
  await version(page, 4);
  expect(writes).toEqual(['R001', 'R002', 'R003']);
  expect((await snapshot(page)).rows.slice(0, 3).map(row => row.values.quantity)).toEqual([45, 46, 47]);
  await expect(page.locator('.rec-pending')).toHaveCount(0);
});

records('paste', 'an approved paste cannot change its physical target on sort or overwrite a later edit', async ({ page, context }) => {
  await enter(page);
  const second = await context.newPage();
  await enter(second);
  const panel = await paste(page, '変更候補');
  await page.getByTestId('lattica-sort-2').dblclick();
  await button(page, '承認して保存').click();
  await expect(panel).toContainText('再読込してから');
  expect((await snapshot(page)).revision).toBe(1);
  await page.reload();
  await version(page, 1);
  await paste(page, '変更候補');
  let proceed!: () => void;
  const release = new Promise<void>(resolve => { proceed = resolve; });
  let sending = false;
  await page.route('**/api/records', async route => {
    if (route.request().postDataJSON().method === 'paste') { sending = true; await release; }
    return route.continue();
  });
  await button(page, '承認して保存').click();
  try {
    await expect.poll(() => sending).toBe(true);
    await edit(second, '47');
    await button(second, '保存して照合').click();
    await version(second, 2);
  } finally { proceed(); }
  await expect(panel).toContainText('一括保存の受領記録がありません');
  await version(page, 2);
  expect((await snapshot(page)).rows[0]!.values).toMatchObject({ name: '平袋', quantity: 47 });
});

records('report', 'authorized facet counts follow other filters and clear stale options when no rows match', async ({ page }) => {
  await enter(page);
  const report = page.locator('.rec-report');
  const area = report.getByRole('combobox', { name: '地区' });
  const section = report.getByRole('combobox', { name: '工程' });
  await expect(area).toContainText('北（6件）');
  await expect(section).toContainText('梱包（8件）');
  await area.selectOption('北');
  await button(page, '条件を適用').click();
  await expect(section).toContainText('梱包（2件）');
  await section.selectOption('検品');
  await button(page, '条件を適用').click();
  await expect(area).toContainText('北（2件）');
  await expect(report.locator('.rec-total')).toContainText('条件一致 2 件');
  await report.getByLabel('数量の下限').fill('999999');
  await button(page, '条件を適用').click();
  await expect(report).toContainText('該当する明細はありません');
  await expect(area).toContainText('候補なし');
  await expect(section.locator('option')).toHaveCount(1);
  await expect(area.locator('option')).toHaveCount(1);
  await button(page, '集計を再読込').click();
  await expect(section).toContainText('候補なし');
});
