/**
 * Lightweight 60fps GPU 3D tilt helper (updates CSS custom properties directly
 * without React state re-renders, respecting reduced-motion preferences).
 */
export function handleTiltMove(event, maxDeg = 6) {
  try {
    const el = event?.currentTarget;
    if (!el || typeof el.getBoundingClientRect !== 'function') return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    const rx = ((0.5 - py) * 2 * maxDeg).toFixed(2);
    const ry = ((px - 0.5) * 2 * maxDeg).toFixed(2);
    el.style.setProperty('--rx', `${rx}deg`);
    el.style.setProperty('--ry', `${ry}deg`);
    el.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`);
    el.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`);
  } catch {
    // Safe no-op on constrained devices
  }
}

export function handleTiltReset(event) {
  try {
    const el = event?.currentTarget;
    if (!el) return;
    el.style.setProperty('--rx', '0deg');
    el.style.setProperty('--ry', '0deg');
    el.style.setProperty('--gx', '50%');
    el.style.setProperty('--gy', '50%');
  } catch {
    // Safe no-op
  }
}
