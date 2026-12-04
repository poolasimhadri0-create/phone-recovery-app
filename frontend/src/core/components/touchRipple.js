/**
 * Spawns a clean Material/native-style expanding ripple wave at pointer coordinates.
 * Safe in headless/test environments (no-op when geometry is unavailable).
 */
export function triggerTouchRipple(event) {
  try {
    const el = event?.currentTarget;
    if (!el || typeof el.getBoundingClientRect !== 'function' || typeof document === 'undefined') {
      return;
    }
    if (el.disabled) return;
    const rect = el.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height, 44);
    const hasCoords = typeof event.clientX === 'number' && typeof event.clientY === 'number' && (event.clientX !== 0 || event.clientY !== 0);
    const x = hasCoords ? event.clientX - rect.left - size / 2 : rect.width / 2 - size / 2;
    const y = hasCoords ? event.clientY - rect.top - size / 2 : rect.height / 2 - size / 2;

    const ripple = document.createElement('span');
    ripple.className = 'umrn-ripple-ink';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    el.appendChild(ripple);

    window.setTimeout(() => {
      if (ripple.parentNode) {
        ripple.parentNode.removeChild(ripple);
      }
    }, 520);
  } catch {
    // Ignore ripple failures on constrained platforms
  }
}
