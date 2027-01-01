export const TOTAL = 1_000_000;
export const PRODUCTS = ['六角ボルト', '座金', '配管継手', '樹脂カバー', '止め輪', '丸棒', '固定金具'];
export const SITES = ['東倉庫', '西倉庫', '南倉庫', '北倉庫'];
export const VERSION = '2';
export const reportScope = (site: number, product: number) => 'movements/' + site + '/' + product;

export function localHost(host: string): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(host);
}

export function quantityFor(sequence: number) {
  const amount = (sequence * 31) % 790 + 10;
  return sequence % 3 === 0 ? -amount : amount;
}

export function movement(sequence: number) {
  const quantity = quantityFor(sequence);
  return {
    code: 'T-' + String(sequence).padStart(7, '0'),
    product: PRODUCTS[(sequence - 1) % PRODUCTS.length]!,
    location: SITES[(sequence - 1) % SITES.length]!,
    direction: quantity > 0 ? '入庫' : '出庫',
    quantity, value: quantity * (80 + (sequence * 23) % 1100),
  };
}
export type Movement = ReturnType<typeof movement>;
