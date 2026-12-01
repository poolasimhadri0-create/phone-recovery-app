import { AlertOctagon, RefreshCw } from 'lucide-react';
import { SecondaryButton } from './SecondaryButton';
import './components.css';

export function ErrorState({
  title = 'Unable to load data',
  message = 'Something went wrong while communicating with the UMRN server.',
  onRetry,
  retryLabel = 'Try Again',
}) {
  return (
    <div className="umrn-state-box umrn-state-box--error" role="alert">
      <div className="umrn-state-box__icon" aria-hidden="true">
        <AlertOctagon size={24} />
      </div>
      <div style={{ maxWidth: 420 }}>
        <h3 style={{ margin: '0 0 6px', fontSize: '1.05rem', fontWeight: 700 }}>{title}</h3>
        <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>{message}</p>
      </div>
      {onRetry && (
        <SecondaryButton size="sm" icon={RefreshCw} onClick={onRetry}>
          {retryLabel}
        </SecondaryButton>
      )}
    </div>
  );
}
