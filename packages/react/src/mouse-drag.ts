import { useCallback, useEffect, useRef } from 'react';

/** Capture only the active gesture. A dialog or frame can receive the release
 * in a different document, so every move must still prove the button is down. */
export function useMouseDrag(owner: object) {
  const active = useRef<(() => void) | null>(null);
  useEffect(() => () => active.current?.(), [owner]);
  const start = useCallback((
    root: HTMLElement,
    move: (event: MouseEvent) => void,
    finish?: (event: MouseEvent) => void,
  ) => {
    const doc = root.ownerDocument;
    const view = doc.defaultView!;
    const interruptions = ['mousedown', 'pointercancel', 'lostpointercapture', 'dragstart', 'focusin', 'pagehide', 'pageshow'] as const;
    function clear() {
      view.removeEventListener('mousemove', update, true);
      view.removeEventListener('mouseup', release, true);
      view.removeEventListener('keydown', key, true);
      for (const type of interruptions) view.removeEventListener(type, clear, true);
      view.removeEventListener('blur', clear);
      doc.removeEventListener('visibilitychange', clear);
      active.current = null;
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') clear();
    }
    const foreign = (event: MouseEvent) => event.view && event.view !== view;
    function update(event: MouseEvent) {
      if (!(event.buttons & 1) || foreign(event)) return clear();
      move(event);
    }
    function release(event: MouseEvent) {
      clear();
      if (event.button === 0 && !event.ctrlKey && !foreign(event)) finish?.(event);
    }
    active.current = clear;
    view.addEventListener('mousemove', update, true);
    view.addEventListener('mouseup', release, true);
    view.addEventListener('keydown', key, true);
    for (const type of interruptions) view.addEventListener(type, clear, true);
    view.addEventListener('blur', clear);
    doc.addEventListener('visibilitychange', clear);
  }, []);
  return { active, start };
}
