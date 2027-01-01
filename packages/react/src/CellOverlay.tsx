import { useEffect, useLayoutEffect, useRef, type KeyboardEventHandler, type ReactNode } from 'react';
import { clientFrame } from './client-frame.js';
import type { Rect } from './geometry.js';

const usePlacement = typeof window === 'undefined' ? useEffect : useLayoutEffect;

interface Props {
  anchor: Rect;
  width: number;
  height: number;
  children: ReactNode;
  onKeyDown: KeyboardEventHandler<HTMLDivElement>;
}

/** Keep the public cell rect root-relative. Only move the floating content. */
export function CellOverlay({ anchor, width, height, children, onKeyDown }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const { x, y, height: cellHeight } = anchor;
  usePlacement(() => {
    const layer = ref.current!;
    const host = layer.parentElement!;
    const viewport = window.visualViewport;
    const place = () => {
      const bounds = clientFrame(host);
      const vx = ((viewport?.offsetLeft ?? 0) - bounds.left) / bounds.sx;
      const vy = ((viewport?.offsetTop ?? 0) - bounds.top) / bounds.sy;
      let left = Math.max(0, vx);
      let top = Math.max(0, vy);
      let right = Math.min(width, vx + (viewport?.width ?? window.innerWidth) / bounds.sx);
      let bottom = Math.min(height, vy + (viewport?.height ?? window.innerHeight) / bounds.sy);
      for (let parent = host.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        const box = parent.getBoundingClientRect();
        if (box.width && /auto|scroll|hidden|clip/.test(style.overflowX)) {
          left = Math.max(left, (box.left - bounds.left) / bounds.sx);
          right = Math.min(right, (box.right - bounds.left) / bounds.sx);
        }
        if (box.height && /auto|scroll|hidden|clip/.test(style.overflowY)) {
          top = Math.max(top, (box.top - bounds.top) / bounds.sy);
          bottom = Math.min(bottom, (box.bottom - bounds.top) / bounds.sy);
        }
      }
      layer.style.maxWidth = Math.max(0, right - left) + 'px';
      layer.style.left = Math.max(left, Math.min(x, right - layer.offsetWidth)) + 'px';

      const below = bottom - (y + cellHeight);
      const above = y - top;
      const flip = below < layer.scrollHeight && above > below;
      // If neither side fits, overlapping the anchor keeps the action row
      // reachable. The child may use the same height to shrink its editor.
      const room = Math.max(above, below) < layer.scrollHeight ? bottom - top : flip ? above : below;
      const limit = Math.max(0, Math.min(room, bottom - top));
      layer.style.maxHeight = limit + 'px';
      layer.style.setProperty('--tb-overlay-height', limit + 'px');
      const start = flip ? y - layer.offsetHeight : y + cellHeight;
      layer.style.top = Math.max(top, Math.min(start, bottom - layer.offsetHeight)) + 'px';
    };
    const reveal = () => {
      place();
      // Bring the grid into view once on open or keyboard resize. Never
      // counteract a deliberate page scroll in the placement listener.
      const limit = parseFloat(layer.style.maxHeight);
      if (limit < Math.min(height, Math.max(132, layer.scrollHeight)) && host.offsetHeight) {
        layer.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        place();
      }
    };
    reveal();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(layer);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', reveal);
    viewport?.addEventListener('resize', reveal);
    viewport?.addEventListener('scroll', place);
    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', reveal);
      viewport?.removeEventListener('resize', reveal);
      viewport?.removeEventListener('scroll', place);
    };
  }, [x, y, cellHeight, width, height]);

  return (
    <div
      ref={ref}
      data-taible-control=""
      data-testid="lattica-cell-overlay"
      onMouseDown={event => event.stopPropagation()}
      onKeyDown={onKeyDown}
      style={{
        position: 'absolute', left: x, top: y + cellHeight, zIndex: 6,
        width: 'max-content', overflow: 'auto', overscrollBehavior: 'contain',
      }}
    >
      {children}
    </div>
  );
}
