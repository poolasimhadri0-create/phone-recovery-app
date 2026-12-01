import './components.css';

const TONE_MAP = {
  online: 'success',
  live: 'success',
  protected: 'success',
  success: 'success',
  recent: 'info',
  info: 'info',
  stale: 'warning',
  warning: 'warning',
  attention_needed: 'warning',
  limited: 'warning',
  offline: 'neutral',
  neutral: 'neutral',
  lost_mode: 'danger',
  danger: 'danger',
  critical: 'danger',
  unavailable: 'danger',
};

export function StatusBadge({ label, tone, showDot = true, className = '' }) {
  const resolvedTone = TONE_MAP[tone] || 'neutral';
  return (
    <span className={`umrn-badge umrn-badge--${resolvedTone} ${className}`.trim()}>
      {showDot && <span className="umrn-badge__dot" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}
