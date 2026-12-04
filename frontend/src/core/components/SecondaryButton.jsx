import { Loader2 } from 'lucide-react';
import { triggerTouchRipple } from './touchRipple';
import './components.css';

export function SecondaryButton({
  children,
  onClick,
  onPointerDown,
  type = 'button',
  disabled = false,
  loading = false,
  outline = false,
  size = 'md',
  fullWidth = false,
  icon: Icon,
  ariaLabel,
  className = '',
  ...rest
}) {
  const variantClass = outline ? 'umrn-btn--outline' : 'umrn-btn--secondary';
  const sizeClass = size === 'sm' ? 'umrn-btn--sm' : '';
  const widthClass = fullWidth ? 'umrn-btn--full' : '';

  return (
    <button
      type={type}
      onClick={onClick}
      onPointerDown={(e) => {
        triggerTouchRipple(e);
        if (onPointerDown) onPointerDown(e);
      }}
      disabled={disabled || loading}
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      className={`umrn-btn ${variantClass} ${sizeClass} ${widthClass} ${className}`.trim()}
      {...rest}
    >
      {loading ? <Loader2 size={17} className="spin" aria-hidden="true" /> : Icon ? <Icon size={17} aria-hidden="true" /> : null}
      <span>{children}</span>
    </button>
  );
}
