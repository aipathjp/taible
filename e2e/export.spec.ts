import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { buildZip, readXlsx, writeXlsx } from '../packages/io/dist/index.js';

async function download(page: Page, name: string) {
  const result = page.waitForEvent('download');
  await page.getByRole('button', { name, exact: true }).click();
  return readFile(await (await result).path());
}

function inspect(page: Page, data: Uint8Array) {
  return page.getByLabel('XLSX を選択').setInputFiles({
    name: 'report.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(data),
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/export');
  await expect(page.getByTestId('lattica-grid')).toHaveAttribute('aria-rowcount', '3');
});

test('downloads displayed CSV, typed XLSX and PDF, then opens the exported files locally', async ({ page }) => {
  const csv = (await download(page, 'CSV')).toString('utf8');
  expect(csv).toContain('Widget,Tokyo,"1,240.50"');
  expect(csv).toContain("'@Counter,Osaka,-880.00");
  for (const name of ['XLSX', '書式付き XLSX']) {
    const bytes = await download(page, name);
    expect(readXlsx(bytes).sheets[0]!.rows[2]).toEqual(['@Counter', 'Osaka', -880]);
    await inspect(page, bytes);
    await expect(page.getByRole('status')).toHaveText('4 行 × 3 列');
    await expect(page.getByRole('cell', { name: '@Counter' })).toBeVisible();
    await page.getByRole('button', { name: 'クリア' }).click();
    await expect(page.getByRole('table')).toHaveCount(0);
  }
  expect((await download(page, 'PDF')).subarray(0, 5).toString()).toBe('%PDF-');
});

test('keeps text literal, limits the visible window and switches sheets on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 750 });
  const rows = Array.from({ length: 12 }, () => ['=1+1', '<b>saved</b>', 'A'.repeat(180), 3, 4, 5, 'extra']);
  await inspect(page, writeXlsx({ sheets: [{ name: 'Data', rows }, { name: 'Other', rows: [[42]] }] }));
  const table = page.getByRole('table');
  await expect(page.getByRole('status')).toHaveText('12 行 × 7 列');
  await expect(table.getByRole('cell')).toHaveCount(48);
  await expect(table.getByRole('cell').nth(0)).toHaveText('=1+1');
  await expect(table.getByRole('cell').nth(1)).toHaveText('<b>saved</b>');
  await expect(table.locator('b')).toHaveCount(0);
  await expect(table.getByRole('cell').nth(2)).toHaveText('A'.repeat(120) + '…');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(340);
  await page.getByLabel('表示シート').selectOption({ label: 'Other' });
  await expect(table.getByRole('cell')).toHaveText('42');
});

test('shows cached formula values and clears previews on a limit or format error', async ({ page }) => {
  const message = page.getByRole('main').getByRole('alert');
  const workbook = (address: string) => buildZip([
    { name: 'xl/workbook.xml', data: Buffer.from('<workbook><sheet name="Example" r:id="d"/></workbook>') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from('<Relationship Id="d" Target="worksheets/data.xml"/>') },
    { name: 'xl/worksheets/data.xml', data: Buffer.from('<c r="' + address + '"><f>1+1</f><v>9</v></c>') },
  ]);
  await inspect(page, workbook('A1'));
  await expect(page.getByRole('cell')).toHaveText('9');
  await inspect(page, workbook('Z10000'));
  await expect(message).toContainText('読み込み上限');
  await expect(page.getByRole('table')).toHaveCount(0);
  await inspect(page, Buffer.from('Invalid content'));
  await expect(message).toContainText('読み込めません');
  await expect(message).not.toContainText('Invalid content');
  await inspect(page, Buffer.alloc(4 * 1024 * 1024 + 1));
  await expect(message).toContainText('読み込み上限');
  await inspect(page, workbook('A1'));
  await expect(page.getByRole('cell')).toHaveText('9');
  await expect(message).toHaveCount(0);
});

test('counts protected CSV and TSV cells, requiring a destination before download', async ({ page }) => {
  await expect(page.getByText(/CSV・TSV の文字列保護 1 件/)).toBeVisible();
  const csv = await download(page, 'CSV');
  expect([...csv.subarray(0, 3)]).toEqual([239, 187, 191]);
  await page.getByLabel('受取先').selectOption('unknown');
  for (const name of ['CSV', 'TSV']) await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'XLSX', exact: true })).toBeEnabled();
  await page.getByLabel('受取先').selectOption('sheets');
  const tsv = (await download(page, 'TSV')).toString('utf8');
  expect(tsv).toMatch(/^Item\tRegion\tAmount/);
  expect(tsv).toContain("'@Counter\tOsaka\t-880.00");
  expect(tsv).toContain('Widget\tTokyo\t1,240.50');
});

const storageKey = 'taible:export:approved-sheet:v1';
const approved = (page: Page) => page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? 'null'), storageKey);

test('checks a real workbook in workers, previews corrections and exclusions, then verifies a single approved write', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 830 });
  const workerUrls: string[] = [];
  page.on('worker', worker => workerUrls.push(worker.url()));
  await page.getByRole('button', { name: '検査用サンプル' }).click();
  await expect(page.getByRole('status')).toHaveText('4 行 × 5 列');
  expect(workerUrls.length).toBeGreaterThanOrEqual(2);
  const report = page.getByRole('region', { name: '取込の確認' });
  await expect(report).toContainText('重複候補');
  await expect(report).toContainText('日付を確認');
  await expect(report).toContainText('単位が JPY と不一致');
  await expect(report).toContainText('金額が ±10,000');
  await expect(report).toContainText('必須値の欠落');
  await expect(report).toContainText('先頭ゼロを保持');
  await expect(report).toContainText('数値への変換候補');
  await expect(report).toContainText('JPY の数値合計　-880 → -880');
  expect(await approved(page)).toBeNull();
  await page.getByLabel('C2 を数値に補正').click();
  await expect(report).toContainText('補正 1 件 ・ 除外 0 行');
  await expect(report).toContainText('JPY の数値合計　-880 → 320');
  await page.getByLabel('3 行目を除外').click();
  await expect(report).toContainText('補正 1 件 ・ 除外 1 行');
  await expect(report).toContainText('JPY の数値合計　-880 → 1200');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(340);
  expect(await approved(page)).toBeNull();
  const confirm = page.getByRole('button', { name: '承認してタブに保存' });
  await confirm.click();
  await expect(confirm).toBeDisabled();
  await expect(report).toContainText('保存後に 3 行と全セルの値を照合しました');
  expect(await approved(page)).toEqual([
    ['Item', 'Region', 'Amount', 'Date', 'Unit'],
    ['001', 'Tokyo', 1200, '2024-02-29', 'JPY'],
    ['003', null, 12000, '2025-03-04', 'USD'],
  ]);
  await page.getByRole('button', { name: '検査用サンプル' }).click();
  await expect(report).toContainText('前回保存 3 行');
  await page.evaluate(key => sessionStorage.setItem(key, '[[99]]'), storageKey);
  await confirm.click();
  await expect(report).toContainText('保存先か取込案が変わりました');
  expect(await approved(page)).toEqual([[99]]);
  await page.getByRole('button', { name: '再確認' }).click();
  await expect(report).toContainText('前回保存 1 行');
  await expect(confirm).toBeEnabled();
});

test('a cancelled workbook does not overwrite saved rows, restore a stale preview, or block a new job', async ({ page }) => {
  await page.evaluate(key => sessionStorage.setItem(key, '[[42]]'), storageKey);
  const large = writeXlsx({ sheets: [{ name: 'First', rows: Array.from({ length: 9_900 }, () => [1, 2, 3, 4, 5]) }] });
  const started = page.waitForEvent('worker');
  await inspect(page, large);
  await started;
  await page.getByRole('button', { name: '読み込みを中止' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('中止しました');
  expect(await approved(page)).toEqual([[42]]);
  await inspect(page, writeXlsx({ sheets: [{ name: 'Next', rows: [['ready']] }] }));
  await expect(page.getByRole('cell')).toHaveText('ready');
  expect(await approved(page)).toEqual([[42]]);
});

test('calculations and literal or opt-in pattern search use dedicated workers with deadlines and recovery', async ({ page }) => {
  const area = page.getByRole('region', { name: '計算と検索' });
  const calculate = area.getByRole('button', { name: '計算する' });
  const search = area.getByRole('button', { name: '検索する' });
  const started = page.waitForEvent('worker');
  await calculate.click();
  await started;
  await expect(area).toContainText('計算結果 2411.25');
  await area.getByLabel('検索語').fill('^(Widget|Gizmo)$');
  await search.click();
  await expect(area).toContainText('検索結果 0 件');
  await area.getByLabel('正規表現を使う').check();
  await search.click();
  await expect(area).toContainText('検索結果 2 件　A2、A4');
  await area.getByLabel('検索語').fill('[');
  await search.click();
  await expect(area.getByRole('alert')).toContainText('正規表現を確認');
  await area.getByLabel('計算式').fill('=1/0');
  await calculate.click();
  await expect(area).toContainText('数式エラー #DIV/0!');
  await area.getByLabel('対象').selectOption('large');
  await calculate.click();
  await expect(area).toContainText('計算結果 1250025000');
  await area.getByLabel('読取上限').selectOption('10');
  await calculate.click();
  await expect(area.getByRole('alert')).toContainText('maxVisits');
  await expect(area).toContainText('計算結果 1250025000');
  await search.click();
  await expect(area.getByRole('alert')).toContainText('maxSearchCells');
  await area.getByLabel('読取上限').selectOption('200000');
  await area.getByLabel('制限時間').selectOption('1');
  await calculate.click();
  await expect(area.getByRole('alert')).toContainText('制限時間で中止');
  await expect(area).toContainText('計算結果 1250025000');
  await area.getByLabel('制限時間').selectOption('5000');
  await area.getByLabel('計算式').fill('=7*8');
  await calculate.click();
  await expect(area).toContainText('計算結果 56');
  await search.click();
  await expect(area).toContainText('検索結果 1 件　A50001');
});

test('shows precision, date system and formula losses without contacting links or overwriting an invalid target', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => { if (request.url().includes('example.invalid')) requests.push(request.url()); });
  await page.evaluate(key => sessionStorage.setItem(key, 'not a matrix'), storageKey);
  const workbook = buildZip([
    { name: 'xl/workbook.xml', data: Buffer.from('<workbookPr date1904="1"/><sheet name="Rows" r:id="d"/>') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from('<Relationship Id="d" Target="data.xml"/>' +
      '<Relationship Id="x" TargetMode="External" Target="https://example.invalid/document.xlsx"/>') },
    { name: 'xl/data.xml', data: Buffer.from(
      '<c r="A1"><v>12345678901234567890</v></c><c r="B1"><f>[1]Other!C1</f></c><c r="C1"><f>1+1</f><v>9</v></c>') },
  ]);
  await inspect(page, workbook);
  await expect(page.getByRole('status')).toHaveText('1 行 × 3 列');
  const area = page.getByRole('region', { name: '取込の確認' });
  await expect(area.getByRole('cell').first()).toHaveText('12345678901234567890');
  await expect(area).toContainText('日付基準 1904 年');
  await expect(area).toContainText('A1　元の数字を文字列で保持');
  await expect(area).toContainText('B1　保存値のない数式は空欄');
  await expect(area).toContainText('C1　数式の保存値を使用');
  await expect(area).toContainText('表示と検査だけ利用できます');
  await expect(area.getByRole('button', { name: '承認してタブに保存' })).toBeDisabled();
  expect(await page.evaluate(key => sessionStorage.getItem(key), storageKey)).toBe('not a matrix');
  expect(requests).toEqual([]);
});

test('warns about type inference before export and keeps the literal codes in every spreadsheet', async ({ page }) => {
  await page.setViewportSize({ width: 340, height: 790 });
  const toggle = page.getByLabel('番号と日付の列を追加');
  await expect(page.getByText(/型が変わる可能性 0 セル/)).toBeVisible();
  await toggle.check();
  await expect(page.getByText(/型が変わる可能性 9 セル/)).toBeVisible();
  await expect(page.getByText(/先頭ゼロ 3 件 ・ 有効数字 15 桁超 3 件 ・ 日付状 3 件/)).toBeVisible();
  await expect(page.getByText(/文字列として保存する XLSX をお勧めします/)).toBeVisible();
  await expect(page.getByTestId('lattica-grid')).toHaveAttribute('aria-colcount', '6');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(340);
  const identifiers = ['00053', '12345678901234567890', '2026-06-01'];
  for (const name of ['CSV', 'TSV']) {
    const delimiter = name === 'CSV' ? ',' : '\t';
    const text = (await download(page, name)).toString('utf8');
    expect(text.split(/\r?\n/)[1]!.split(delimiter).slice(-3)).toEqual(identifiers);
  }
  for (const name of ['XLSX', '書式付き XLSX']) {
    const bytes = await download(page, name);
    expect(readXlsx(bytes).sheets[0]!.rows[1]).toEqual(['Widget', 'Tokyo', 1240.50, ...identifiers]);
    await inspect(page, bytes);
    await expect(page.getByRole('status')).toHaveText('4 行 × 6 列');
    for (const value of identifiers) await expect(page.getByRole('cell', { name: value, exact: true })).toHaveCount(1);
  }
  await toggle.uncheck();
  await expect(page.getByText(/型が変わる可能性 0 セル/)).toBeVisible();
  await expect(page.getByTestId('lattica-grid')).toHaveAttribute('aria-colcount', '3');
});

test('shows XML line endings from resaved workbooks without losing explicit carriage returns', async ({ page }) => {
  await inspect(page, buildZip([
    { name: 'xl/workbook.xml', data: Buffer.from('<sheet name="Example" r:id="d"/>') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from('<Relationship Id="d" Target="worksheets/data.xml"/>') },
    { name: 'xl/worksheets/data.xml', data: Buffer.from('<c r="A1" t="s"><v>0</v></c>') },
    { name: 'xl/sharedStrings.xml', data: Buffer.from('<si><t>一\r\n二\r三&#13;四</t></si>') },
  ]));
  await expect(page.getByRole('status')).toHaveText('1 行 × 1 列');
  expect(await page.getByRole('cell').textContent()).toBe('一\n二\n三\r四');
});
