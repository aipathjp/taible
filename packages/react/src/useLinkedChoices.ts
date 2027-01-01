import { useEffect, useMemo, useReducer, useState } from 'react';
import type { CellValue, CodecOption } from '@ai-path/tb-core';
import type { RowKey } from './row-controls.js';

export interface LinkedChoicesOptions {
  rowKey: RowKey;
  parent: CellValue;
  /** Stable loader. Use the supplied signal to cancel pending work. */
  load: (rowKey: RowKey, parent: CellValue, signal: AbortSignal) => Promise<readonly CodecOption[]>;
  /** Caller-owned selection, with the primary choice first. */
  selected: readonly string[];
}

export interface LinkedChoicesState {
  status: 'pending' | 'ready' | 'empty' | 'failed';
  choices: readonly CodecOption[];
  /** Previous selections absent from a completed request, never silently removed. */
  unavailable: readonly string[];
  reload: () => void;
}

/** New requests hide old options immediately, including during React's
 * render before the previous effect is cleaned up. */
export function useLinkedChoices({ rowKey, parent, load, selected }: LinkedChoicesOptions): LinkedChoicesState {
  const [generation, reload] = useReducer(n => n + 1, 0);
  const request = useMemo(() => ({ rowKey, parent, load, generation }), [rowKey, parent, load, generation]);
  const [result, setResult] = useState<{ request: typeof request; choices?: readonly CodecOption[] }>();
  useEffect(() => {
    const control = new AbortController();
    async function fetchOptions() {
      try {
        const choices = await request.load(request.rowKey, request.parent, control.signal);
        const keys = new Set(choices.map(item => item.value));
        if (keys.size !== choices.length) throw new Error('Duplicate option');
        if (!control.signal.aborted) setResult({ request, choices });
      } catch {
        if (!control.signal.aborted) setResult({ request });
      }
    }
    void fetchOptions();
    return () => control.abort();
  }, [request]);
  if (result?.request !== request) return { status: 'pending', choices: [], unavailable: [], reload };
  if (!result.choices) return { status: 'failed', choices: [], unavailable: [], reload };
  const choices = result.choices;
  const available = new Set(choices.map(item => item.value));
  return {
    status: choices.length ? 'ready' : 'empty', choices,
    unavailable: selected.filter(value => !available.has(value)), reload,
  };
}
