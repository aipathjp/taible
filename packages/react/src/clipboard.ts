import { useCallback, useEffect, useRef, type ClipboardEvent, type SyntheticEvent } from 'react';
import {
  parseClipboard,
  parseNumberInput,
  ClipboardLimitError,
  resolveClipboardLimits,
  toClipboardText,
  toClipboardHtml,
  type ClipboardLimits,
  type ClipboardMode,
} from '@ai-path/tb-core';
import type { GridController } from './controller.js';

export type ClipboardOperation = 'copy' | 'cut' | 'paste';

// HTML importers can split line breaks into rows and discard number formats.
// Match the entire display label so ordinary prose and item names keep HTML.
const formattedValue = /^[\d.,:+%‰/ ()'’\p{Sc}円年月日時分秒-]+$/u;
const clock = /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}[T ])?(?:午前|午後)?\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}| ?[AP]M)?$/i;

function needsPlainText(text: string, mode: ClipboardMode): boolean {
  if (/[\t\r\n]| {2}|^ | $/.test(text)) return true;
  if (mode === 'edit' || !/[0-9０-９]/.test(text)) return false;
  const label = text.normalize('NFKC').trim().replaceAll('−', '-');
  return formattedValue.test(label) || clock.test(label) || parseNumberInput(label) !== null;
}

/**
 * Keyboard shortcuts use the native clipboard event and need no clipboard-read
 * permission. Menu commands and cuts use the async API so a failed write can
 * never clear data. Every operation belongs to exactly one grid and selection.
 */
export function useGridClipboard(
  controller: GridController,
  mode: ClipboardMode,
  disabled: boolean,
  onError?: (operation: ClipboardOperation) => void,
  settings?: ClipboardLimits,
  preview?: (matrix: string[][]) => void,
  onPasteLimit?: (error: ClipboardLimitError) => void,
) {
  const imeSurfaceRef = useRef<HTMLTextAreaElement>(null);
  // React events from portals and other grids also bubble to the host.
  // Only the root and its own IME surface represent the cell selection.
  const ownsInput = useCallback((event: SyntheticEvent<HTMLDivElement>) =>
    event.target === event.currentTarget || event.target === imeSurfaceRef.current, []);
  const generation = useRef(0);
  const cancel = useCallback(() => { generation.current++; }, []);
  useEffect(() => {
    const offChange = controller.on('change', cancel);
    const offEdit = controller.on('edit', cancel);
    return () => {
      cancel();
      offChange();
      offEdit();
    };
  }, [controller, mode, disabled, settings, cancel, preview]);

  const copy = useCallback((operation: 'copy' | 'cut', data?: DataTransfer) => {
    const limits = resolveClipboardLimits(settings, controller.clipboardLimits);
    const cells = controller.copySelection(mode, limits, operation);
    const text = toClipboardText(cells, { mode, limits });
    if (data) {
      const plainOnly = cells.some(row => row.some(cell => needsPlainText(cell, mode)));
      const html = plainOnly ? null : toClipboardHtml(cells, { mode, limits });
      if (plainOnly && data.types.includes('text/html')) data.clearData('text/html');
      data.setData('text/plain', text);
      if (html !== null) data.setData('text/html', html);
    }
    return text;
  }, [controller, mode, settings]);

  const paste = useCallback((input: { text?: string; html?: string }) => {
    const limits = resolveClipboardLimits(settings, controller.clipboardLimits);
    const cells = parseClipboard(input, { limits });
    if (preview) preview(cells);
    else controller.paste(cells, mode, limits);
  }, [controller, mode, settings, preview]);

  const report = useCallback((operation: ClipboardOperation, error: unknown) => {
    onError?.(operation);
    if (operation === 'paste' && error instanceof ClipboardLimitError) onPasteLimit?.(error);
  }, [onError, onPasteLimit]);

  const transfer = useCallback(async (operation: ClipboardOperation) => {
    const request = ++generation.current;
    const revision = controller.dataRevision;
    try {
      let text: string | undefined;
      if (operation === 'paste') text = await navigator.clipboard.readText();
      else await navigator.clipboard.writeText(copy(operation));
      if (request !== generation.current || revision !== controller.dataRevision) return;
      if (text !== undefined) paste({ text });
      else if (operation === 'cut') controller.deleteSelection();
    } catch (error) {
      if (request === generation.current) report(operation, error);
    }
  }, [controller, copy, paste, report]);

  const handleClipboard = (event: ClipboardEvent<HTMLDivElement>): void => {
    if (disabled) return;
    const edit = controller.getEdit();
    if (edit) {
      if (event.type !== 'paste' && controller.restrictsClipboard(edit.col) &&
          (event.target as Element).closest('[data-testid^="lattica-editor"]')) {
        event.preventDefault();
        event.stopPropagation();
        onError?.(event.type as ClipboardOperation);
      }
      return;
    }
    // Text inputs, custom overlays and nested grids own their clipboard data.
    if (!ownsInput(event) || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
    if (event.type === 'cut') {
      void transfer('cut');
      return;
    }
    const operation = event.type === 'copy' ? 'copy' : 'paste';
    try {
      const data = event.clipboardData;
      if (operation === 'copy') {
        copy('copy', data);
      } else {
        const text = data.getData('text/plain');
        paste(text !== '' || data.types.includes('text/plain') ? { text } : { html: data.getData('text/html') });
      }
    } catch (error) {
      report(operation, error);
    }
  };

  return { transfer, handleClipboard, cancel, imeSurfaceRef, ownsInput };
}
