import type { Rect } from './geometry.js';

/** Canvas geometry uses local CSS pixels. Pointer coordinates, portals and
 * public client rectangles use viewport pixels, including ancestor zoom. */
export function clientFrame(node: HTMLElement) {
  const bounds = node.getBoundingClientRect();
  const sx = node.offsetWidth && bounds.width ? bounds.width / node.offsetWidth : 1;
  const sy = node.offsetHeight && bounds.height ? bounds.height / node.offsetHeight : 1;
  return { left: bounds.left, top: bounds.top, sx, sy };
}

export function localPoint(frame: ReturnType<typeof clientFrame>, point: { clientX: number; clientY: number }) {
  return { x: (point.clientX - frame.left) / frame.sx, y: (point.clientY - frame.top) / frame.sy };
}

export function clientRect(node: HTMLElement, rect: Rect): DOMRect {
  const { left, top, sx, sy } = clientFrame(node);
  return new DOMRect(left + sx * rect.x, top + sy * rect.y, rect.width * sx, rect.height * sy);
}
