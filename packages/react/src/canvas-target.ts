import type { Canvas2D } from './painter.js';

/** A ref may be detached during a view change and a 2D context may be
 * unavailable. Use the pixel ratio of the canvas's own document. */
export function canvasTarget(canvas: HTMLCanvasElement | null) {
  if (!canvas) return null;
  const ctx = canvas.getContext('2d') as Canvas2D | null;
  if (!ctx) return null;
  const ratio = canvas.ownerDocument.defaultView?.devicePixelRatio ?? 1;
  return { canvas, ctx, dpr: Number.isFinite(ratio) && ratio > 0 ? ratio : 1 };
}

/** Fixed-size grids have no container resize observer to refresh their pixels. */
export function watchCanvasDensity(canvas: HTMLCanvasElement, redraw: () => void) {
  const owner = canvas.ownerDocument.defaultView;
  if (!owner) return;
  let previous = owner.devicePixelRatio;
  const resized = () => {
    if (previous === owner.devicePixelRatio) return;
    previous = owner.devicePixelRatio;
    redraw();
  };
  owner.addEventListener('resize', resized);
  return () => owner.removeEventListener('resize', resized);
}
