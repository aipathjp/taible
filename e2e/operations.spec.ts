import { expect, test, type Page } from '@playwright/test';

const projects = (page: Page) => page.getByRole('grid', { name: '案件一覧' });
const actions = (page: Page, row: number) => page.getByRole('group', { name: row + ' 行目の操作', exact: true });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page }) => {
  await page.goto('/operations', { waitUntil: 'networkidle' });
  await expect(projects(page)).toHaveAttribute('aria-rowcount', '10');
});

test('filter selection keeps offscreen keys and excludes confirmed rows, including an empty view', async ({ page }) => {
  const summary = page.getByTestId('taible-selection-summary');
  const all = page.getByRole('checkbox', { name: '表示中の選択可能な行をすべて選択' });
  const first = page.getByRole('checkbox', { name: '1 行目を選択', exact: true });
  await expect(page.getByRole('checkbox', { name: '4 行目を選択' })).toBeDisabled();
  await expect(actions(page, 4).getByText('削除')).toBeDisabled();
  await expect(summary).toHaveText('表示中 10 件・選択可能 8 件中 0 件を選択・対象外 2 件・表示外の選択 0 件');
  await first.check();
  await expect(all).toHaveJSProperty('indeterminate', true);
  await page.getByTestId('lattica-filter-2').click();
  await button(page, 'すべて解除').click();
  await page.getByLabel('値を検索').fill('施工');
  await page.getByTestId('lattica-filter-opt-施工').check();
  await button(page, '適用').click();
  await expect(projects(page)).toHaveAttribute('aria-rowcount', '3');
  await expect(summary).toHaveText('3 件中 0 件を選択・表示外 1 件');
  await all.check();
  await expect(summary).toHaveText('3 件中 3 件を選択・表示外 1 件');
  await button(page, 'Excel と転記').click();
  await button(page, '選択行をコピー（3 件）').click();
  const text = await page.getByRole('textbox', { name: /転記欄/ }).inputValue();
  expect(text.split('\n').map(line => line.split('\t')[0])).toEqual(['P-102', 'P-105', 'P-108']);
  expect(text).toContain('530,000');
  expect(text).toContain("'=A1");
  await all.uncheck();
  await expect(button(page, '選択行をコピー（0 件）')).toBeDisabled();
  await expect(summary).toHaveText('3 件中 0 件を選択・表示外 1 件');
  await all.check();
  await button(page, 'Excel と転記').click();
  await page.getByTestId('lattica-filter-2').click();
  await button(page, 'すべて解除').click();
  await button(page, '適用').click();
  await expect(projects(page)).toHaveAttribute('aria-rowcount', '0');
  await expect(all).toBeDisabled();
  await expect(summary).toHaveText('0 件中 0 件を選択・表示外 4 件');
  await expect(page.getByText(/該当する案件がありません/)).toBeVisible();
  await button(page, '絞り込み・並べ替え解除').click();
  await expect(first).toBeChecked();
  await expect(summary).toHaveText('表示中 10 件・選択可能 8 件中 4 件を選択・対象外 2 件・表示外の選択 0 件');
  await button(page, '選択解除').click();
  await expect(first).not.toBeChecked();
});

test('editing and removing a sorted row targets its key and undo restores the exact history', async ({ page }) => {
  await page.getByTestId('lattica-sort-4').click();
  const first = actions(page, 1);
  const dialog = page.getByRole('dialog');
  await first.getByText('詳細').click();
  await expect(dialog).toContainText('P-106');
  await expect(dialog.getByRole('combobox', { name: '進捗' }).locator('option')).toHaveText(['企画中', '準備中', '開催中', '完了']);
  await dialog.getByLabel('案件名').fill('会場ツアー');
  await dialog.getByLabel('実績（円）').fill('62000');
  await button(page, '変更を反映').click();
  await expect(page.getByText('1,563,000 円')).toBeVisible();
  await first.getByText('削除').click();
  await expect(dialog).toContainText('会場ツアー');
  await button(page, 'キャンセル').click();
  await expect(projects(page)).toHaveAttribute('aria-rowcount', '10');
  await first.getByText('削除').click();
  await button(page, '削除する').click();
  await expect(projects(page)).toHaveAttribute('aria-rowcount', '9');
  await button(page, '元に戻す').click();
  await expect(page.getByText('1,563,000 円')).toBeVisible();
  await first.getByText('詳細').click();
  await expect(dialog.getByLabel('案件名')).toHaveValue('会場ツアー');
  await page.keyboard.press('Escape');
  await button(page, '元に戻す').click();
  await expect(page.getByText('1,501,000 円')).toBeVisible();
  await first.getByText('詳細').click();
  await expect(dialog.getByLabel('案件名')).toHaveValue('ギャラリートーク');
  await page.keyboard.press('Escape');
  await button(page, '＋ 追加').click();
  await dialog.getByLabel('案件名').fill('展示パネル');
  await dialog.getByRole('combobox', { name: '区分' }).selectOption('施工');
  await expect(dialog.getByRole('combobox', { name: '進捗' })).toHaveValue('採寸中');
  await button(page, '追加する').click();
  await expect(projects(page)).toHaveAttribute('aria-rowcount', '11');
  await first.getByText('詳細').click();
  await expect(dialog).toContainText('P-111');
  await page.keyboard.press('Escape');
  await button(page, '元に戻す').click();
  await expect(projects(page)).toHaveAttribute('aria-rowcount', '10');
  await button(page, 'やり直す').click();
  await expect(projects(page)).toHaveAttribute('aria-rowcount', '11');
});

test('per-row choices, formatted clipboard transfer and live formulas use the visible project', async ({ page }) => {
  const grid = projects(page);
  const select = page.getByTestId('lattica-editor-select');
  await grid.focus();
  await grid.press('F2');
  await expect(grid.getByTestId('lattica-editor')).toHaveCount(0);
  for (let i = 0; i < 3; i++) await grid.press('ArrowRight');
  await grid.press('F2');
  await expect(select.locator('option')).toContainText(['構成中', '制作中', '校正中']);
  await page.keyboard.press('Escape');
  await grid.press('ArrowDown');
  await grid.press('F2');
  await expect(select.locator('option')).toContainText(['採寸中', '手配中', '施工中']);
  await page.keyboard.press('Escape');
  await grid.press('ArrowRight');
  await button(page, 'Excel と転記').click();
  await button(page, '一覧の表示値をコピー').click();
  await expect(page.getByRole('textbox', { name: /転記欄/ })).toHaveValue('530,000');
  await grid.press('ArrowRight');
  await button(page, '一覧に貼り付け').click();
  await expect(page.getByText('1,719,000 円')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  const printed = page.getByTestId('lattica-static-table');
  await expect(printed).toHaveCount(3);
  await expect(printed.nth(1).locator('tbody tr').last()).toContainText('0.0%');
  await expect(printed.nth(2).locator('tbody tr').last()).toContainText('902,000');
  await page.emulateMedia({ media: 'screen' });
  await button(page, '元に戻す').click();
  await expect(page.getByText('1,501,000 円')).toBeVisible();
});

test('responsive themes, tab navigation and compact actions preserve selection and edits', async ({ page }) => {
  const first = page.getByRole('checkbox', { name: '1 行目を選択', exact: true });
  await first.check();
  const grid = projects(page);
  await grid.press('ArrowRight');
  await grid.press('F2');
  await page.getByTestId('lattica-editor').fill('入場券の印刷');
  await page.keyboard.press('Enter');
  await page.setViewportSize({ width: 320, height: 820 });
  await button(page, '表示設定').click();
  const templates = page.getByRole('combobox', { name: 'テンプレート' });
  await expect(templates.locator('option')).toHaveCount(18);
  await templates.selectOption('glassNight');
  await page.getByRole('combobox', { name: '明暗' }).selectOption('dark');
  await page.getByLabel('文字サイズ (px)').fill('26');
  await page.getByLabel('角丸 (px)').fill('32');
  await page.getByRole('spinbutton', { name: '上', exact: true }).fill('14');
  await page.getByRole('combobox', { name: '縦方向の揃え' }).selectOption('bottom');
  await page.getByRole('combobox', { name: '列幅' }).selectOption('amounts');
  await page.getByRole('combobox', { name: '配置' }).selectOption('tabs');
  const tab = page.getByRole('tab', { name: '案件一覧' });
  await tab.press('End');
  await expect(page.getByRole('grid', { name: /区分別/ })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(first).toBeChecked();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('combobox', { name: '1 行目の操作', exact: true }).selectOption('edit');
  await expect(page.getByRole('dialog').getByLabel('案件名')).toHaveValue('入場券の印刷');
  await page.keyboard.press('Escape');
  await button(page, '初期化').click();
  await expect(templates).toHaveValue('liquidGlass');
  await expect(first).toBeChecked();
  await button(page, '元に戻す').click();
  await page.getByRole('combobox', { name: '1 行目の操作', exact: true }).selectOption('edit');
  await expect(page.getByRole('dialog').getByLabel('案件名')).toHaveValue('春の企画展ポスター');
});

test('text codes keep leading zeroes and never execute formulas, while an external copy stays protected', async ({ page }) => {
  const grid = projects(page);
  for (let i = 0; i < 6; i++) await grid.press('ArrowRight');
  await grid.press('F2');
  const editor = page.getByTestId('lattica-editor');
  await expect(editor).toHaveValue('0123');
  await editor.fill('0042');
  await page.keyboard.press('Enter');
  await grid.press('ArrowUp');
  await button(page, 'Excel と転記').click();
  const copy = button(page, '一覧の表示値をコピー');
  const text = page.getByRole('textbox', { name: /転記欄/ });
  await copy.click();
  await expect(text).toHaveValue('0042');
  for (const value of ['48%', '1,000', 'TRUE', '=1+2']) {
    await text.fill(value);
    await button(page, '一覧に貼り付け').click();
    await copy.click();
    await expect(text).toHaveValue(value.startsWith('=') ? "'" + value : value);
  }
  await actions(page, 1).getByText('詳細').click();
  await expect(page.getByLabel('参照コード', { exact: true })).toHaveValue('=1+2');
  await page.keyboard.press('Escape');
  await button(page, '元に戻す').click();
  await copy.click();
  await expect(text).toHaveValue('TRUE');
  await button(page, '＋ 追加').click();
  await page.getByLabel('案件名', { exact: true }).fill('出展案内');
  await page.getByLabel('参照コード', { exact: true }).fill('0000');
  await button(page, '追加する').click();
  await actions(page, 11).getByText('詳細').click();
  await expect(page.getByLabel('参照コード', { exact: true })).toHaveValue('0000');
});

test('individual width roles update immediately without discarding a manual width on another column', async ({ page }) => {
  const grid = projects(page);
  const header = (name: string) => grid.getByRole('columnheader').filter({ hasText: name });
  const width = async (name: string) => (await header(name).boundingBox())!.width;
  const resize = async (name: string, delta: number) => {
    const box = (await header(name).boundingBox())!;
    const x = box.x + box.width - 1;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + delta, y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(() => width(name)).toBeCloseTo(box.width + delta, 0);
  };
  const initial = await width('番号');
  await resize('番号', 36);
  await resize('案件名', -65);
  const narrow = await width('案件名');
  await button(page, '表示設定').click();
  const column = page.getByRole('combobox', { name: '対象列' });
  const role = page.getByRole('combobox', { name: '幅の役割' });
  await column.selectOption('name');
  await expect(role).toHaveValue('name');
  await role.selectOption('note');
  await expect.poll(() => width('案件名')).toBeGreaterThan(narrow);
  await expect.poll(() => width('番号')).toBe(initial + 36);
  await button(page, '手動の幅を解除').click();
  await expect.poll(() => width('番号')).toBe(initial);
  await column.selectOption('estimate');
  await expect(role).toHaveValue('amount');
  await role.selectOption('');
  await column.selectOption('name');
  await expect(role).toHaveValue('note');
  await button(page, 'すべて自動に戻す').click();
  await expect(role).toHaveValue('');
  await page.getByRole('combobox', { name: '列幅', exact: true }).selectOption('balanced');
  await expect(role).toHaveValue('name');
  await expect(button(page, '元に戻す')).toBeDisabled();
  await expect(actions(page, 4).getByText('削除')).toBeDisabled();
});

test.describe('Bounded project rows', () => {
  test.use({ hasTouch: true });

  test('keeps the title, both header tiers and other tables still while navigating the detail rows', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 1024 });
    const grid = projects(page);
    const limit = page.getByRole('combobox', { name: '案件一覧の表示行数' });
    const range = page.getByRole('region', { name: '案件一覧の表示位置' });
    const first = button(page, '先頭へ');
    const last = button(page, '末尾へ');
    await expect(range).toContainText('1〜8 / 10 行');
    await expect(actions(page, 9)).toHaveCount(0);
    await limit.selectOption('4');
    await expect(range).toContainText('1〜4 / 10 行');
    await expect(actions(page, 4).getByText('削除')).toBeDisabled();
    const positions = () => Promise.all([
      page.locator('.tb-group > h2'),
      page.locator('[data-table-id=projects] > h3'),
      grid.getByRole('columnheader').filter({ hasText: '案件情報' }),
      grid.getByRole('columnheader').filter({ hasText: '番号' }),
      page.locator('[data-table-id=costs] > h3'),
      page.getByTestId('taible-selection-summary'),
    ].map(node => node.evaluate(el => el.getBoundingClientRect().top)));
    const before = await positions();
    const box = (await grid.boundingBox())!;
    await page.mouse.move(box.x + 100, box.y + box.height - 20);
    await page.mouse.wheel(0, 600);
    await expect(range).toContainText('7〜10 / 10 行');
    expect(await positions()).toEqual(before);
    const check = page.getByRole('checkbox', { name: '10 行目を選択' });
    await expect(check).toBeVisible();
    const checkbox = (await check.boundingBox())!;
    const action = (await actions(page, 10).boundingBox())!;
    expect(checkbox.y + checkbox.height / 2).toBeCloseTo(action.y + action.height / 2, 0);
    await first.click();
    await expect(range).toContainText('1〜4 / 10 行');
    await last.tap();
    await expect(range).toContainText('7〜10 / 10 行');
    await actions(page, 10).getByText('詳細').click();
    await expect(page.getByRole('dialog')).toContainText('P-110');
    await page.keyboard.press('Escape');
    await first.tap();
    await expect(range).toContainText('1〜4 / 10 行');
    for (let i = 0; i < 9; i++) await grid.press('ArrowDown');
    await expect(range).toContainText('7〜10 / 10 行');
    await expect(page.getByRole('heading', { name: /費用明細.*P-110/ })).toBeVisible();

    await page.getByRole('checkbox', { name: '表示中の選択可能な行をすべて選択' }).check();
    await button(page, 'Excel と転記').click();
    await button(page, '選択行をコピー（8 件）').click();
    const text = await page.getByRole('textbox', { name: /転記欄/ }).inputValue();
    expect(text.split('\n')).toHaveLength(8);
    expect(text).toContain('P-101');
    expect(text).toContain('P-110');
    await page.emulateMedia({ media: 'print' });
    const print = page.locator('[data-table-id=projects]').getByTestId('lattica-static-table');
    await expect(print.locator('tbody tr')).toHaveCount(10);
    await page.emulateMedia({ media: 'screen' });
    await button(page, 'Excel と転記').click();
    await grid.getByTestId('lattica-filter-2').click();
    await button(page, 'すべて解除').click();
    await page.getByTestId('lattica-filter-opt-施工').check();
    await button(page, '適用').click();
    await expect(grid).toHaveAttribute('aria-rowcount', '3');
    await expect(last).toBeDisabled();
    await button(page, '絞り込み・並べ替え解除').click();
    await expect(range).toContainText('1〜4 / 10 行');
    await limit.selectOption('');
    await expect(first).toBeDisabled();
    await expect(actions(page, 1)).toBeVisible();
    await expect(actions(page, 10)).toBeVisible();
    await expect(check).toBeChecked();
  });
});

test.describe('Project views', () => {
  const examples = (page: Page) => page.getByLabel('絞り込みと並べ替えの例');
  const transfer = (page: Page) => page.getByRole('textbox', { name: /転記欄/ });

  async function expectView(page: Page, ids: string[]) {
    await expect(projects(page)).toHaveAttribute('aria-rowcount', String(ids.length));
    await button(page, '表示中の全行をコピー（' + ids.length + ' 件）').click();
    const rows = (await transfer(page).inputValue()).split('\n').map(line => line.split('\t'));
    expect(rows.map(row => row[0])).toEqual(ids);
    return rows;
  }

  test('named views replace earlier conditions and preserve selection, totals, print and copy order', async ({ page }) => {
    const grid = projects(page);
    await page.getByRole('checkbox', { name: '1 行目を選択', exact: true }).check();
    await page.getByRole('checkbox', { name: '2 行目を選択', exact: true }).check();
    await button(page, 'Excel と転記').click();
    await examples(page).selectOption({ label: '未完了・30万円以上' });
    await expect(page.getByTestId('taible-selection-summary')).toHaveText('4 件中 1 件を選択・表示外 1 件');
    await expect(grid.getByTestId('lattica-sort-2')).toHaveText('▲1');
    await expect(grid.getByTestId('lattica-sort-7')).toHaveText('▲2');
    await expect(page.getByText('1,656,000 円')).toBeVisible();
    await expect(page.getByRole('heading', { name: /費用明細.*P-105/ })).toBeVisible();
    const ids = ['P-105', 'P-102', 'P-107', 'P-110'];
    const rows = await expectView(page, ids);
    expect(rows[0]!.slice(4)).toEqual(['356,000', '362,000', "'=A1", '2027-01-16', '1']);
    await button(page, '選択行をコピー（1 件）').click();
    await expect(transfer(page)).toHaveValue(/^P-102\t/);
    await page.emulateMedia({ media: 'print' });
    const print = page.locator('[data-table-id=projects]').getByTestId('lattica-static-table');
    await expect(print.locator('tbody tr td:first-child')).toHaveText(ids);
    await page.emulateMedia({ media: 'screen' });
    await examples(page).selectOption({ label: '2月の期限順' });
    await expectView(page, ['P-108', 'P-103', 'P-102', 'P-107']);
    await examples(page).selectOption({ label: '見積上位3件' });
    await expectView(page, ['P-102', 'P-107', 'P-105']);
    await expect(grid.getByTestId('lattica-sort-4')).toHaveText('▼');
    await button(page, '絞り込み・並べ替え解除').click();
    await expect(grid).toHaveAttribute('aria-rowcount', '10');
    await expect(button(page, '選択行をコピー（2 件）')).toBeEnabled();
  });

  test('two numeric conditions and a custom multi-key order combine with colors and icon filters', async ({ page }) => {
    const grid = projects(page);
    const panel = page.getByRole('dialog');
    await button(page, 'Excel と転記').click();
    await grid.getByTestId('lattica-filter-4').click();
    await button(page, '条件').click();
    for (const [op, value] of [['gte', '300000'], ['lt', '500000']] as const) {
      await button(page, '条件を追加').click();
      await panel.getByLabel('比較方法').last().selectOption(op);
      await panel.getByLabel('比較する値').last().fill(value);
    }
    await button(page, '並べ替え').click();
    await button(page, '昇順').click();
    await panel.getByLabel('対象列').selectOption('2');
    await panel.getByLabel(/ユーザー指定順/).fill('施工\n制作\n運営');
    await button(page, 'キーを追加').click();
    await panel.getByLabel('対象列').selectOption('4');
    await panel.getByLabel('順序', { exact: true }).selectOption('desc');
    await button(page, '適用').click();
    await expectView(page, ['P-105', 'P-107', 'P-110']);
    await grid.getByTestId('lattica-filter-2').click();
    await button(page, '条件').click();
    await panel.getByRole('button', { name: /背景色.*#dbebff/ }).click();
    await button(page, '適用').click();
    await expectView(page, ['P-107', 'P-110']);
    await grid.getByTestId('lattica-filter-8').click();
    await button(page, '条件').click();
    await panel.getByRole('button', { name: /信号 3\/3/ }).click();
    await button(page, '適用').click();
    await expectView(page, ['P-107']);
    await expect(page.getByText('465,000 円')).toBeVisible();
    await examples(page).selectOption({ label: '評価の低い案件' });
    await expectView(page, ['P-105', 'P-108']);
    await actions(page, 1).getByText('詳細').click();
    await panel.getByLabel('評価（5段階）').selectOption('5');
    await button(page, '変更を反映').click();
    await expectView(page, ['P-108']);
    await button(page, '元に戻す').click();
    await expectView(page, ['P-105', 'P-108']);
  });

  test('editing the date of a filtered record and undoing later keeps its other fields together', async ({ page }) => {
    const grid = projects(page);
    await examples(page).selectOption({ label: '2月の期限順' });
    await actions(page, 1).getByText('詳細').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('P-108');
    await dialog.getByLabel('案件名').fill('受付台');
    await dialog.getByLabel('期限日').fill('2027-03-06');
    await dialog.getByLabel('評価（5段階）').selectOption('5');
    await button(page, '変更を反映').click();
    await button(page, 'Excel と転記').click();
    const visible = await expectView(page, ['P-103', 'P-102', 'P-107']);
    expect(visible[0]!.slice(7)).toEqual(['2027-02-06', '4']);
    await button(page, '期限・評価へ').click();
    const copy = button(page, '一覧の表示値をコピー');
    const paste = button(page, '一覧に貼り付け');
    await transfer(page).fill('8');
    await paste.click();
    await expect(page.getByText('評価は1から5までの整数で入力してください。')).toBeVisible();
    await copy.click();
    await expect(transfer(page)).toHaveValue('4');
    await grid.press('ArrowLeft');
    await transfer(page).fill('2027-02-29');
    await paste.click();
    await expect(page.getByText(/実在する日付/)).toBeVisible();
    await copy.click();
    await expect(transfer(page)).toHaveValue('2027-02-06');
    await button(page, '元に戻す').click();
    const rows = await expectView(page, ['P-108', 'P-103', 'P-102', 'P-107']);
    expect(rows[0]![1]).toBe('受付カウンター');
    expect(rows[0]!.slice(7)).toEqual(['2027-02-03', '2']);
  });

  test('a narrow grid reaches date hierarchy by keyboard and keeps the matching detail', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    const grid = projects(page);
    await button(page, '期限・評価へ').click();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Alt+ArrowDown');
    await button(page, 'すべて解除').click();
    await button(page, '年・月・日').click();
    await button(page, '2027 を開く').click();
    await button(page, '2027-02 を開く').click();
    await page.getByTestId('lattica-filter-date-2027-02-14').check();
    await button(page, '適用').click();
    await expect(grid).toHaveAttribute('aria-rowcount', '1');
    await expect(page.getByRole('heading', { name: /費用明細.*P-102/ })).toBeVisible();
    await button(page, '番号へ').click();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toContainText('P-102');
    await expect(page.getByLabel('期限日', { exact: true })).toHaveValue('2027-02-14');
    await button(page, '閉じる').click();
    await expect(grid).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  });

  test('opening the linked detail cancels dragging, then normal range selection still works', async ({ page }) => {
    await button(page, 'Excel と転記').click();
    const grid = projects(page);
    await grid.getByTestId('lattica-sort-4').click();
    await grid.scrollIntoViewIfNeeded();
    const x = async (name: string) => {
      const box = (await grid.getByRole('columnheader').filter({ hasText: name }).boundingBox())!;
      return box.x + box.width / 2;
    };
    const y = async (row: number) => {
      const box = (await actions(page, row).boundingBox())!;
      return box.y + box.height / 2;
    };
    const first = await y(1), second = await y(2);
    const name = await x('案件名'), category = await x('区分');
    await page.mouse.move(await x('番号'), first);
    await page.mouse.down();
    const dialog = page.getByRole('dialog', { name: '案件の確認' });
    await expect(dialog).toHaveCount(0);
    await page.mouse.up();
    await expect(dialog).toContainText('P-106');
    await expect(dialog.getByLabel('案件名')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(grid).toBeFocused();
    await page.mouse.move(category, second, { steps: 4 });
    await button(page, '一覧の表示値をコピー').click();
    await expect(transfer(page)).toHaveValue('P-106');
    await page.mouse.move(name, first);
    await page.mouse.down();
    await page.mouse.move(category, second, { steps: 4 });
    await page.mouse.up();
    await button(page, '一覧の表示値をコピー').click();
    await expect(transfer(page)).toHaveValue('ギャラリートーク\t運営\n週末のワークショップ\t運営');
  });
});
