import { useEffect, useRef, type RefObject } from 'react';
import { clientFrame } from './client-frame.js';
import { glide } from './momentum.js';
import { maxScroll, summaryBandHeight, type GridGeometry } from './geometry.js';
import { clampScroll, type ScrollOffset } from './scroll.js';

type Move = (dx: number, dy: number, mode: number) => boolean;
type Gesture = { interrupted?: boolean; id: number; x: number; y: number; time: number; speed: number; axis?: 'x' | 'y' };

/** React delegates wheel and touch events passively. Leave native zoom, taps
 * and outward gestures alone. A swipe owns a single direction until lifted. */
export function listenGridInput(
  node: HTMLElement, move: Move, touch: boolean, accepts: (target: Element) => boolean = () => true,
  inertia = false,
) {
  let gesture: Gesture | undefined;
  let stop: (() => boolean) | undefined;
  function wheel(event: WheelEvent) {
    stop?.();
    if (event.ctrlKey || event.defaultPrevented || !accepts(event.target as Element)) return;
    const mode = event.deltaMode;
    if (move(event.deltaX, event.deltaY, mode)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  function end() {
    const moving = stop?.();
    stop = undefined;
    gesture = undefined;
    return moving;
  }
  function release(event: TouchEvent) {
    const swipe = gesture;
    end();
    // A tap intended to stop motion must not also open a link underneath.
    if (swipe?.interrupted && !swipe.axis) event.preventDefault();
    if (inertia && swipe?.axis && event.timeStamp - swipe.time <= 80) {
      stop = glide(node, swipe.speed, swipe.axis === 'x', (dx, dy) => move(dx, dy, 0));
    }
  }
  function start(event: TouchEvent) {
    const interrupted = end();
    if (event.defaultPrevented || event.touches.length !== 1 || !accepts(event.target as Element)) return;
    const point = event.touches[0]!;
    gesture = { interrupted, time: event.timeStamp, speed: 0, id: point.identifier, x: point.clientX, y: point.clientY };
  }
  function swipe(event: TouchEvent) {
    if (!gesture) return;
    if (!event.cancelable || event.defaultPrevented || event.touches.length !== 1) return end();
    const point = event.touches[0]!;
    if (point.identifier !== gesture.id) return end();
    const frame = clientFrame(node);
    const dx = (gesture.x - point.clientX) / frame.sx;
    const dy = (gesture.y - point.clientY) / frame.sy;
    if (!gesture.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
      gesture.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (gesture.axis === 'x' ? dx === 0 : dy === 0) return;
    const moved = gesture.axis === 'x' ? move(dx, 0, 0) : move(0, dy, 0);
    if (!moved) return end();
    gesture.speed = (gesture.axis === 'x' ? dx : dy) / Math.max(12, event.timeStamp - gesture.time);
    gesture.time = event.timeStamp;
    gesture.x = point.clientX;
    gesture.y = point.clientY;
    event.preventDefault();
    event.stopPropagation();
  }
  node.addEventListener('wheel', wheel, { passive: false });
  if (touch) {
    node.addEventListener('touchstart', start, { passive: true });
    node.addEventListener('touchmove', swipe, { passive: false });
    node.addEventListener('touchend', release, { passive: false });
    node.addEventListener('touchcancel', end);
  }
  return () => {
    end();
    node.removeEventListener('wheel', wheel);
    node.removeEventListener('touchstart', start);
    node.removeEventListener('touchmove', swipe);
    node.removeEventListener('touchend', release);
    node.removeEventListener('touchcancel', end);
  };
}

/** Exclude fixed bands from the page step and the moving thumb's track. */
export function scrollMetrics(geom: GridGeometry, width: number, height: number, scroll: ScrollOffset) {
  const frozenHeight = geom.rowSizes.getOffset(geom.frozenRows);
  const top = geom.colHeaderHeight + frozenHeight;
  const left = geom.rowHeaderWidth + geom.colSizes.getOffset(geom.frozenCols);
  return {
    ...maxScroll(geom, width, height), top, left,
    pageWidth: Math.max(1, width - left),
    pageHeight: Math.max(1, height - top - summaryBandHeight(geom)),
    get line() { return geom.rowSizes.getSize(geom.rowSizes.getIndexAt(frozenHeight + scroll.top)); },
  };
}

interface GridInput {
  ref: RefObject<HTMLDivElement | null>;
  controller: object;
  framed: boolean;
  touch: boolean;
  inertia: boolean;
  accepts: (root: HTMLDivElement, target: Element) => boolean;
  geom: GridGeometry;
  width: number;
  height: number;
  scroll: ScrollOffset;
  setScroll: (value: ScrollOffset) => void;
}

export function useGridInput({
  ref, controller, framed, touch, inertia, accepts, geom, width, height, scroll, setScroll,
}: GridInput) {
  const metrics = scrollMetrics(geom, width, height, scroll);
  // Keep the same native listeners through renders. Multiple events may
  // arrive in a single animation frame, before React commits the next offset.
  let position = scroll;
  const move: Move = (dx, dy, mode) => {
    const unit = mode === 1 ? metrics.line : 1;
    const next = clampScroll(geom, {
      left: position.left + dx * (mode === 2 ? metrics.pageWidth : unit),
      top: position.top + dy * (mode === 2 ? metrics.pageHeight : unit),
    }, width, height);
    if (next.left === position.left && next.top === position.top) return false;
    position = next;
    setScroll(next);
    // On full-height reports a small horizontal trackpad component must
    // not trap a vertical page gesture.
    return metrics.maxTop > 0 || Math.abs(dx) >= Math.abs(dy);
  };
  const latest = useRef(move);
  useEffect(() => { latest.current = move; });
  useEffect(() => {
    const root = ref.current!;
    return listenGridInput(root, (dx, dy, mode) => latest.current(dx, dy, mode), touch, target =>
      accepts(root, target) || target.closest('[role="scrollbar"]')?.getAttribute('aria-controls') === root.id, inertia);
  }, [ref, controller, framed, touch, accepts, inertia, width, height, metrics.maxLeft, metrics.maxTop]);
  return metrics;
}
