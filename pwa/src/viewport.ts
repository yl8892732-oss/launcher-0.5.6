export interface VisualFrame { height: number; offsetTop: number }
// Visual viewport already excludes the keyboard. Never subtract keyboard height again.
export function viewportFrame(layoutHeight: number, visual?: VisualFrame | null): VisualFrame {
  const fallback = Number.isFinite(layoutHeight) && layoutHeight > 0 ? layoutHeight : 1;
  const height = visual && Number.isFinite(visual.height) && visual.height > 0 ? visual.height : fallback;
  const offsetTop = visual && Number.isFinite(visual.offsetTop) ? Math.max(0, visual.offsetTop) : 0;
  return { height, offsetTop };
}
