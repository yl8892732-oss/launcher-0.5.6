/** Only the decoration transforms; the focused editor itself changes opacity only. */
export interface TextEditorMotion {
  enter: () => void;
  leave: () => Promise<void>;
  dispose: () => void;
}

export function createTextEditorMotion(
  dialog: HTMLDialogElement,
  input: HTMLTextAreaElement,
  ghost: HTMLDivElement,
  trigger: HTMLElement | null,
  sourceRect: DOMRect | undefined,
): TextEditorMotion {
  const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const originalOpacity = dialog.style.getPropertyValue('opacity');
  const originalPriority = dialog.style.getPropertyPriority('opacity');
  let disposed = false;
  let stop: (() => void) | undefined;

  function restoreOpacity() {
    if (originalOpacity) dialog.style.setProperty('opacity', originalOpacity, originalPriority);
    else dialog.style.removeProperty('opacity');
  }

  function run(leaving: boolean): Promise<void> {
    // Read BEFORE canceling entrance: a quick cancel continues from its current
    // rendered opacity, rather than flashing back to the fully opaque editor.
    const startOpacity = leaving ? getComputedStyle(dialog).opacity : '0';
    stop?.();
    const settle = () => {
      ghost.hidden = true;
      // Keep the departed editor invisible through the parent's unmount commit.
      if (leaving) dialog.style.opacity = '0';
      else restoreOpacity();
    };
    if (disposed) return Promise.resolve();
    // Reduce / missing WAAPI has no JS animation, frame scheduling or delay.
    if (preference.matches || typeof dialog.animate !== 'function' || typeof ghost.animate !== 'function') {
      settle();
      return Promise.resolve();
    }
    const source = leaving && trigger?.isConnected ? trigger.getBoundingClientRect() : sourceRect;
    const target = input.getBoundingClientRect();
    const bounds = dialog.getBoundingClientRect();
    const hasGhost = !!source && source.width > 0 && source.height > 0 && target.width > 0 && target.height > 0;
    let frames: Keyframe[] = [];
    if (hasGhost && source) {
      const height = Math.min(target.height, 64);
      Object.assign(ghost.style, {
        left: `${target.left - bounds.left - dialog.clientLeft}px`,
        top: `${target.top - bounds.top - dialog.clientTop}px`,
        width: `${target.width}px`,
        height: `${height}px`,
      });
      const origin = `translate(${source.left - target.left}px, ${source.top - target.top}px) scale(${source.width / target.width}, ${source.height / height})`;
      frames = leaving
        ? [{ transform: 'none', opacity: 0 }, { transform: 'none', opacity: 0.28, offset: 0.16 }, { transform: origin, opacity: 0 }]
        : [{ transform: origin, opacity: 0.28 }, { opacity: 0.2, offset: 0.7 }, { transform: 'none', opacity: 0 }];
    }
    return new Promise(resolve => {
      const animations: Animation[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (stop !== finish) return;
        stop = undefined;
        if (timer !== undefined) clearTimeout(timer);
        // Set the persistent final state before dropping WAAPI's fill effect.
        settle();
        for (const animation of animations) {
          animation.onfinish = null;
          animation.oncancel = null;
          animation.cancel();
        }
        resolve();
      };
      stop = finish;
      ghost.hidden = !hasGhost;
      try {
        const options: KeyframeAnimationOptions = {
          duration: leaving ? 170 : 240,
          easing: leaving ? 'cubic-bezier(.4, 0, .6, 1)' : 'cubic-bezier(.2, .7, .2, 1)',
          fill: 'both',
        };
        // Shared timeline/duration; opacity never changes focus geometry.
        const fade = dialog.animate([{ opacity: startOpacity }, { opacity: leaving ? '0' : '1' }], options);
        animations.push(fade);
        if (hasGhost) animations.push(ghost.animate(frames, options));
        fade.onfinish = finish;
        for (const animation of animations) animation.oncancel = finish;
        // A backgrounded/interrupted animation must not strand dismissal.
        timer = setTimeout(finish, leaving ? 250 : 320);
      } catch {
        finish(); // Incomplete WAAPI implementations settle immediately.
      }
    });
  }

  const changed = () => { if (preference.matches) stop?.(); };
  if (typeof preference.addEventListener === 'function') preference.addEventListener('change', changed);
  else preference.addListener(changed);
  return {
    enter: () => { void run(false); },
    leave: () => run(true),
    dispose: () => {
      disposed = true;
      stop?.();
      restoreOpacity();
      ghost.hidden = true;
      if (typeof preference.removeEventListener === 'function') preference.removeEventListener('change', changed);
      else preference.removeListener(changed);
    },
  };
}
