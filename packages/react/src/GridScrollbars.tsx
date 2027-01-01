import type { CSSProperties, Dispatch, SetStateAction } from 'react';
import { clientFrame, localPoint } from './client-frame.js';
import type { GridController } from './controller.js';
import type { scrollMetrics } from './grid-input.js';
import { uiText, type Locale } from './i18n.js';
import { useMouseDrag } from './mouse-drag.js';
import type { ScrollOffset } from './scroll.js';

interface ScrollbarsProps {
  controller: GridController;
  gridId: string;
  locale?: Locale;
  metrics: ReturnType<typeof scrollMetrics>;
  scroll: ScrollOffset;
  setScroll: Dispatch<SetStateAction<ScrollOffset>>;
  nonce?: string;
  color: string;
}

const styles = [
  '.tb-grid-scrollbar {position:absolute; z-index:4; outline-offset:-2px; cursor:pointer}',
  '.tb-grid-scrollbar > span {position:absolute; border-radius:6px; background:currentColor; opacity:.74}',
  '.tb-grid-scrollbar:hover > span, .tb-grid-scrollbar:focus-visible > span {opacity:1}',
  // The full data surface is a touch target. Narrow mouse tracks must not intercept cell taps.
  '@media (pointer:coarse) { .tb-grid-scrollbar {pointer-events:none} }',
  '@media (forced-colors:active) { .tb-grid-scrollbar > span {background:Highlight; opacity:1; forced-color-adjust:none} }',
  '@media print { .tb-grid-scrollbar {display:none} }',
].join('\n');

function Scrollbar({
  controller, gridId, locale, metrics, scroll, setScroll, color, horizontal, extent, track,
}: ScrollbarsProps & { horizontal: boolean; extent: number; track: CSSProperties }) {
  const { start } = useMouseDrag(controller);
  const axis = horizontal ? 'left' : 'top';
  const max = horizontal ? metrics.maxLeft : metrics.maxTop;
  const page = horizontal ? metrics.pageWidth : metrics.pageHeight;
  const value = Math.min(max, scroll[axis]);
  // Leave a draggable travel distance even on a one-row viewport.
  const size = Math.min(extent - 1, Math.max(Math.min(24, extent / 2), extent * page / (max + page)));
  const travel = extent - size;
  const offset = travel * value / max;
  const move = (next: number) => setScroll(prev => ({ ...prev, [axis]: Math.max(0, Math.min(next, max)) }));
  return (
    <div
      role="scrollbar" data-taible-control="" className="tb-grid-scrollbar" tabIndex={0}
      aria-orientation={horizontal ? 'horizontal' : 'vertical'} aria-controls={gridId}
      aria-label={uiText(locale, horizontal ? 'scroll.horizontal' : 'scroll.vertical')}
      aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}
      style={{ ...track, color }}
      onKeyDown={event => {
        const keys: Record<string, number> = {
          Home: 0, End: max, PageUp: value - page, PageDown: value + page,
          [horizontal ? 'ArrowLeft' : 'ArrowUp']: value - metrics.line,
          [horizontal ? 'ArrowRight' : 'ArrowDown']: value + metrics.line,
        };
        if (!Object.hasOwn(keys, event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        move(keys[event.key]!);
      }}
      onMouseDown={event => {
        if (event.button !== 0 || event.ctrlKey) return;
        event.preventDefault();
        const element = event.currentTarget;
        const frame = clientFrame(element);
        const point = (e: MouseEvent) => localPoint(frame, e)[horizontal ? 'x' : 'y'];
        const down = point(event.nativeEvent);
        const onThumb = down >= offset && down <= offset + size;
        const grab = onThumb ? down - offset : size / 2;
        const drag = (e: MouseEvent) => move(Math.round((point(e) - grab) * max / travel));
        if (!onThumb) drag(event.nativeEvent);
        start(element, drag);
      }}
    >
      <span style={horizontal
        ? { left: offset, bottom: 0, width: size, height: 3 }
        : { top: offset, left: 0, height: size, width: 3 }} />
    </div>
  );
}

/** Overlay only the outer borders. Keep the header buttons, fixed side rails,
 * bottom-right fill handle and the final digits of right-aligned values clear. */
export function GridScrollbars(props: ScrollbarsProps) {
  const { maxLeft, maxTop, top, left, pageWidth, pageHeight } = props.metrics;
  const horizontal = maxLeft > 0 && pageWidth > 14;
  const vertical = maxTop > 0 && pageHeight > 14;
  if (!horizontal && !vertical) return null;
  return <>
    <style nonce={props.nonce}>{styles}</style>
    {horizontal && <Scrollbar {...props} horizontal extent={pageWidth - 12}
      track={{ left: left + 6, bottom: 0, height: 9, width: pageWidth - 12 }} />}
    {vertical && <Scrollbar {...props} horizontal={false} extent={pageHeight - 12}
      track={{ left: 0, top: top + 6, width: 9, height: pageHeight - 12 }} />}
  </>;
}
