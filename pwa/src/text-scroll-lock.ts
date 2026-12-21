/** Gesture guard scoped to the lifetime of the topmost text editor, not a blanket app lock. */
export interface ScrollMetrics { scrollHeight: number; clientHeight: number; scrollTop: number }
export function textScrollDecision(area: ScrollMetrics, delta: number): { native: boolean; clampTo?: number } {
  const max = Math.max(0, area.scrollHeight - area.clientHeight);
  const top = Math.max(0, Math.min(max, area.scrollTop));
  if (!Number.isFinite(delta) || delta === 0 || max <= 1) return { native: false };
  const available = delta > 0 ? max - top : top;
  if (available <= 1) return { native: false, clampTo: top };
  if (Math.abs(delta) > available) return { native: false, clampTo: delta > 0 ? max : 0 };
  return { native: true };
}
export function installTextScrollLock(dialog: HTMLDialogElement, textarea: HTMLTextAreaElement | HTMLInputElement, root: Document = document): () => void {
  let touch: { id: number; x: number; y: number } | null = null;
  const active = () => dialog.open && dialog.isConnected;
  const inText = (event: Event) => event.target === textarea || event.composedPath().includes(textarea);
  const stop = (event: Event) => { if (event.cancelable) event.preventDefault(); };
  const consume = (event: Event, delta: number) => {
    if (!inText(event)) { stop(event); return; }
    const decision = textScrollDecision(textarea, delta);
    if (!decision.native) {
      if (decision.clampTo !== undefined) textarea.scrollTop = decision.clampTo;
      stop(event);
    }
  };
  const start = (event: TouchEvent) => {
    touch = active() && event.touches.length === 1 ? { id: event.touches[0].identifier, x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
  };
  const move = (event: TouchEvent) => {
    if (!active() || event.touches.length !== 1 || !touch) return; // Preserve deliberate pinch zoom.
    const current = event.touches[0];
    if (current.identifier !== touch.id) { touch = null; return; }
    const dx = current.clientX - touch.x, dy = current.clientY - touch.y;
    touch = { id: current.identifier, x: current.clientX, y: current.clientY };
    // Do not steal predominantly horizontal caret/selection gestures inside the field.
    if (inText(event) && Math.abs(dx) > Math.abs(dy) * 2 && Math.abs(dy) < 4) return;
    consume(event, -dy);
  };
  const end = () => { touch = null; };
  const wheel = (event: WheelEvent) => {
    if (!active() || event.ctrlKey || event.metaKey) return; // Preserve browser zoom shortcuts.
    consume(event, event.deltaY);
  };
  root.addEventListener('touchstart', start, { capture: true, passive: true });
  root.addEventListener('touchmove', move, { capture: true, passive: false });
  root.addEventListener('touchend', end, { capture: true, passive: true });
  root.addEventListener('touchcancel', end, { capture: true, passive: true });
  root.addEventListener('wheel', wheel, { capture: true, passive: false });
  const options = { capture: true };
  return () => {
    root.removeEventListener('touchstart', start, options); root.removeEventListener('touchmove', move, options);
    root.removeEventListener('touchend', end, options); root.removeEventListener('touchcancel', end, options);
    root.removeEventListener('wheel', wheel, options); touch = null;
  };
}
