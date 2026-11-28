type Stop = () => void;

/**
 * Sizes the app to the visual viewport, so the on-screen keyboard shrinks the table
 * instead of iOS panning the top half off screen.
 */
export function trackVisualViewport(target: HTMLElement = document.documentElement): Stop {
  const viewport = window.visualViewport;
  if (!viewport) return () => undefined; // older browsers: the CSS falls back to 100dvh
  const update = () => {
    target.style.setProperty('--vvh', `${viewport.height}px`);
    target.style.setProperty('--vv-top', `${viewport.offsetTop}px`);
  };
  update();
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  return () => {
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
  };
}

/** Keeps the screen on while the app is visible: the phone lies on the table between people. */
export function keepScreenAwake(): Stop {
  if (!('wakeLock' in navigator)) return () => undefined;
  let sentinel: WakeLockSentinel | null = null;
  const request = () => {
    if (document.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return;
    navigator.wakeLock
      .request('screen')
      .then((s) => (sentinel = s))
      .catch(() => undefined); // denied (battery saver, no gesture yet): the screen may sleep; retried below
  };
  request();
  document.addEventListener('visibilitychange', request);
  document.addEventListener('pointerdown', request); // some browsers only grant it after a user gesture
  return () => {
    document.removeEventListener('visibilitychange', request);
    document.removeEventListener('pointerdown', request);
  };
}
