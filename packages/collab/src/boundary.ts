/** Validate and detach untrusted wire data before consulting a session policy. */
import type { CellValue } from '@ai-path/tb-core';
import type { CellOp } from './crdt.js';
import type { PresenceState } from './presence.js';
import type { CollabMessage } from './transport.js';

function check(ok: boolean): asserts ok {
  if (!ok) throw new TypeError('Invalid collaboration input');
}

/** Accept only a closed set of own, enumerable data properties. No coercion,
 * inherited defaults, accessors or user-defined serialization hooks. */
export function fields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  check(input !== null && typeof input === 'object' && Object.getPrototypeOf(input) === Object.prototype);
  const out: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    check(typeof key === 'string' && allowed.includes(key));
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    check(descriptor?.enumerable === true && 'value' in descriptor);
    out[key] = descriptor.value;
  }
  return out;
}

function text(input: unknown, max: number): string {
  check(typeof input === 'string' && input.length <= max);
  check(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]/u.test(input));
  return input;
}

export function identifier(input: unknown, max = 128): string {
  const id = text(input, max);
  check(id.length > 0 && id.trim() === id && !/[\t\r\n\u2028-\u202e\u2066-\u2069]/.test(id));
  check(id !== '__proto__' && id !== 'constructor' && id !== 'prototype');
  return id;
}

function cellValue(input: unknown): CellValue {
  if (input === null || typeof input === 'boolean') return input;
  if (typeof input === 'number') {
    check(Number.isFinite(input));
    return input;
  }
  return text(input, 32_767);
}

export function operation(input: unknown, currentClock: number): CellOp {
  const { kind, key, value, clock, site } = fields(input, ['kind', 'key', 'value', 'clock', 'site']);
  check(kind === 'cell' && typeof clock === 'number' && Number.isSafeInteger(clock));
  check(clock > 0 && clock - currentClock <= 1_000_000);
  return Object.freeze({ kind, key: identifier(key, 256), value: cellValue(value), clock, site: identifier(site) });
}

function coordinate(input: unknown): number {
  check(typeof input === 'number' && Number.isInteger(input) && input >= 0 && input <= 0x7fffffff);
  return input;
}

function point(input: unknown) {
  const { row, col } = fields(input, ['row', 'col']);
  return Object.freeze({ row: coordinate(row), col: coordinate(col) });
}

function selection(input: unknown) {
  const { start, end } = fields(input, ['start', 'end']);
  return Object.freeze({ start: point(start), end: point(end) });
}

function color(input: unknown): string {
  const value = text(input, 9);
  check(/^#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})$/i.test(value));
  return value;
}

export function presence(input: unknown): PresenceState {
  const data = fields(input, ['site', 'name', 'color', 'active', 'selection']);
  return Object.freeze({
    site: identifier(data.site),
    ...(data.name === undefined ? {} : { name: identifier(data.name) }),
    ...(data.color === undefined ? {} : { color: color(data.color) }),
    ...(data.active === undefined ? {} : { active: point(data.active) }),
    ...(data.selection === undefined ? {} : { selection: selection(data.selection) }),
  });
}

/** Validate even an untyped transport. Never merge an unscoped message into
 * a named document, or vice versa. Echoes cannot change local state. */
export function received(input: unknown, documentId: string | undefined, clock: number): CollabMessage {
  const data = fields(input, ['type', 'documentId', 'op', 'state', 'site']);
  check(data.documentId === documentId);
  const scope = documentId === undefined ? {} : { documentId };
  const count = Object.hasOwn(data, 'documentId') ? 3 : 2;
  check(Object.keys(data).length === count);
  if (data.type === 'op') {
    return Object.freeze({ ...scope, type: 'op', op: operation(data.op, clock) });
  }
  if (data.type === 'presence') {
    return Object.freeze({ ...scope, type: 'presence', state: presence(data.state) });
  }
  check(data.type === 'leave');
  return Object.freeze({ ...scope, type: 'leave', site: identifier(data.site) });
}
