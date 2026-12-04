import { Loader2 } from 'lucide-react';
import { triggerTouchRipple } from './touchRipple';
import './components.css';

export function PrimaryButton({
  children,
  onClick,
  onPointerDown,
  type = 'button',
  disabled = false,
  loading = false,
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  icon: Icon,
  ariaLabel,
  className = '',
  ...rest
}) {
  const variantClass = variant === 'danger' ? 'umrn-btn--danger' : 'umrn-btn--primary';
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
      {loading ? <Loader2 size={18} className="spin" aria-hidden="true" /> : Icon ? <Icon size={18} aria-hidden="true" /> : null}
      <span>{children}</span>
    </button>
  );
}
