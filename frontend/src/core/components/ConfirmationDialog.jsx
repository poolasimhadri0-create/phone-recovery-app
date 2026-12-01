import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { PrimaryButton } from './PrimaryButton';
import { SecondaryButton } from './SecondaryButton';
import './components.css';

export function ConfirmationDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape' && !loading) onCancel?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, loading, onCancel]);

  if (!open) return null;

  return (
    <div className="umrn-dialog-backdrop" role="presentation" onClick={() => !loading && onCancel?.()}>
      <div
        className="umrn-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="umrn-confirm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="umrn-row" style={{ marginBottom: '12px' }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 'var(--radius-md)',
              display: 'grid',
              placeItems: 'center',
              background: destructive ? 'var(--status-danger-bg)' : 'var(--color-primary-soft)',
              color: destructive ? 'var(--status-danger)' : 'var(--color-primary)',
              flexShrink: 0,
            }}
            aria-hidden="true"
          >
            <AlertTriangle size={20} />
          </div>
          <h2 id="umrn-confirm-title" style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700 }}>
            {title}
          </h2>
        </div>

        <p style={{ margin: '0 0 20px', fontSize: '0.9375rem', color: 'var(--text-secondary)' }}>
          {message}
        </p>

        <div className="umrn-row" style={{ justifyContent: 'flex-end', gap: '10px' }}>
          <SecondaryButton size="sm" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </SecondaryButton>
          <PrimaryButton
            size="sm"
            variant={destructive ? 'danger' : 'primary'}
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </PrimaryButton>
        </div>
      </div>
    </div>
  );
}
