import type { ColumnCopyPolicy, ColumnDef } from '@ai-path/tb-core';

/** No cell values are attached to export errors. */
export class ClipboardPolicyError extends Error {
  constructor() {
    super('A column policy prevents this clipboard operation');
    this.name = 'ClipboardPolicyError';
  }
}

export function copyRules(defs: readonly ColumnDef[]) {
  const policies = new Map<number, ColumnCopyPolicy>();
  defs.forEach(({ copyPolicy }, col) => {
    if (copyPolicy === undefined) return;
    if (!['display', 'plainValue', 'formula', 'noCopy', 'redact', 'deny'].includes(copyPolicy)) {
      throw new TypeError('Unknown column copy policy');
    }
    policies.set(col, copyPolicy);
  });
  return policies;
}

export function outputMask(policy?: ColumnCopyPolicy): string | undefined {
  if (policy === 'redact') return '•••';
  if (policy === 'deny') return '';
  return undefined;
}
