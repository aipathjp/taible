/** One short, axis-locked glide per released touch. Listeners only exist
 * during the glide and stop it as soon as another control takes ownership. */
export function glide(node: HTMLElement, speed: number, horizontal: boolean, move: (x: number, y: number) => boolean) {
  const doc = node.ownerDocument;
  const view = doc.defaultView!;
  const reduce = view.matchMedia('(prefers-reduced-motion: reduce)');
  let running = true;
  const stopEvents = ['mousedown', 'keydown', 'focusin', 'pagehide', 'resize'] as const;
  let frame: number;
  let last = view.performance.now();
  let velocity = Math.max(-2.4, Math.min(2.4, speed));
  function stopOther(event: TouchEvent) {
    if (!node.contains(event.target as Node)) stop();
  }
  function stop() {
    const moving = running;
    running = false;
    view.cancelAnimationFrame(frame);
    view.removeEventListener('touchstart', stopOther, true);
    for (const name of stopEvents) view.removeEventListener(name, stop, true);
    view.removeEventListener('blur', stop);
    doc.removeEventListener('visibilitychange', stop);
    return moving;
  }
  function step(now: number) {
    const dt = Math.max(1, now - last);
    last = now;
    if (dt > 100 || reduce.matches || doc.hidden || !node.isConnected || node.closest('[hidden],[inert]')) return stop();
    const distance = velocity * dt;
    velocity *= Math.exp(-dt / 175);
    if (Math.abs(velocity) < 0.04 || !move(horizontal ? distance : 0, horizontal ? 0 : distance)) return stop();
    frame = view.requestAnimationFrame(step);
  }
  for (const name of stopEvents) view.addEventListener(name, stop, true);
  view.addEventListener('touchstart', stopOther, true);
  view.addEventListener('blur', stop);
  doc.addEventListener('visibilitychange', stop);
  frame = view.requestAnimationFrame(step);
  return stop;
}
