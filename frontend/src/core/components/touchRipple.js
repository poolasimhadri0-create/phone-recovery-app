/**
 * Spawns a crisp dual-ring ripple + glow burst at exact tap/click coordinates
 * and triggers a short spring flash class for tactile mobile feedback.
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
    const hasCoords =
      typeof event.clientX === 'number' &&
      typeof event.clientY === 'number' &&
      (event.clientX !== 0 || event.clientY !== 0);
    const x = hasCoords ? event.clientX - rect.left - size / 2 : rect.width / 2 - size / 2;
    const y = hasCoords ? event.clientY - rect.top - size / 2 : rect.height / 2 - size / 2;

    const ripple = document.createElement('span');
    ripple.className = 'umrn-ripple-ink';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    el.appendChild(ripple);

    const burst = document.createElement('span');
    burst.className = 'umrn-ripple-burst';
    burst.style.width = `${Math.round(size * 0.72)}px`;
    burst.style.height = `${Math.round(size * 0.72)}px`;
    burst.style.left = `${x + size * 0.14}px`;
    burst.style.top = `${y + size * 0.14}px`;
    el.appendChild(burst);

    el.classList.add('is-pressed');
    window.setTimeout(() => {
      el.classList.remove('is-pressed');
    }, 320);

    window.setTimeout(() => {
      if (ripple.parentNode) ripple.parentNode.removeChild(ripple);
      if (burst.parentNode) burst.parentNode.removeChild(burst);
    }, 560);
  } catch {
    // Ignore ripple failures on constrained platforms
  }
}
