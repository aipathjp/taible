import type { NextRequest } from 'next/server';
import type { RowBlock } from '@ai-path/tb-data';
import { localHost, movement, PRODUCTS, quantityFor, reportScope, SITES, TOTAL, VERSION, type Movement } from '../../async/movements';

export const dynamic = 'force-dynamic';

const reply = (data: unknown, status = 200) => Response.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
});

function local(request: NextRequest): boolean {
  const header = request.headers;
  const host = header.get('host');
  const peers = (header.get('x-forwarded-for') ?? '').split(',').map(value => value.trim());
  return !!host && localHost(host) &&
    (!header.has('origin') || header.get('origin') === 'http://' + host) &&
    (header.get('sec-fetch-site') ?? 'same-origin') === 'same-origin' &&
    (!header.has('x-forwarded-host') || header.get('x-forwarded-host') === host) &&
    (header.get('x-forwarded-proto') ?? 'http') === 'http' &&
    peers.every(peer => ['', '127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer));
}

// This synthetic data source is immutable within VERSION. A live adapter must
// authorize the query and read the page and totals in the same snapshot.
const partition = Array.from({ length: SITES.length + 1 }, () =>
  PRODUCTS.map(value => ({ value, count: 0, sum: 0 })));
for (let i = 0; i < TOTAL; i++) {
  const product = i % PRODUCTS.length;
  const site = i % SITES.length;
  const quantity = quantityFor(i + 1);
  const group = partition[site + 1]![product]!;
  group.count++;
  group.sum += quantity;
  const all = partition[0]![product]!;
  all.count++;
  all.sum += quantity;
}

// A location and product pair recurs every 28 movements. Only requested
// records are materialized and the read cost is bounded by the page size.
const period = SITES.length * PRODUCTS.length;
const cycle = Array.from({ length: period }, (_, n) => n);
const parameters = ['site', 'product', 'version', 'offset', 'limit', 'mode'];

export function GET(request: NextRequest) {
  if (!local(request)) return reply({ reason: 'local' }, 403);
  const params = request.nextUrl.searchParams;
  if (params.size !== parameters.length || parameters.some(key => !params.has(key))) return reply({ reason: 'query' }, 400);
  const integer = (key: string) => /^(-1|0|[1-9]\d{0,6})$/.test(params.get(key)!) ? Number(params.get(key)) : NaN;
  const site = integer('site');
  const product = integer('product');
  const offset = integer('offset');
  const limit = integer('limit');
  const mode = params.get('mode');
  if (!(site >= -1 && site < SITES.length && product >= -1 && product < PRODUCTS.length &&
      offset >= 0 && offset <= TOTAL && limit >= 1 && limit <= 100 && (mode === 'rows' || mode === 'report'))) {
    return reply({ reason: 'query' }, 400);
  }
  if (params.get('version') !== VERSION) return reply({ reason: 'version' }, 409);
  const groups = partition[site + 1]!.filter((_, index) => product === -1 || product === index);
  const total = groups.reduce((sum, item) => sum + item.count, 0);
  const positions = cycle.filter(i =>
    (site === -1 || i % SITES.length === site) && (product === -1 || i % PRODUCTS.length === product));
  const rows = Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => {
    const index = offset + i;
    const source = Math.floor(index / positions.length) * period + positions[index % positions.length]!;
    return movement(source + 1);
  });
  const page: RowBlock<Movement> = {
    rows, total,
    report: {
      scope: reportScope(site, product), version: VERSION, offset,
      matched: mode === 'rows' ? null : {
        count: total, sum: groups.reduce((sum, item) => sum + item.sum, 0),
        facets: groups.map(({ value, count }) => ({ value, count })),
      },
    },
  };
  return reply(page);
}
