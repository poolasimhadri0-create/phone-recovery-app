import { Inbox } from 'lucide-react';
import { PrimaryButton } from './PrimaryButton';
import './components.css';

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  actionLabel,
  onAction,
}) {
  return (
    <div className="umrn-state-box" role="status">
      <div className="umrn-state-box__icon" aria-hidden="true">
        <Icon size={24} />
      </div>
      <div style={{ maxWidth: 380 }}>
        <h3 style={{ margin: '0 0 6px', fontSize: '1.05rem', fontWeight: 700 }}>{title}</h3>
        {description && (
          <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>{description}</p>
        )}
      </div>
      {actionLabel && onAction && (
        <PrimaryButton size="sm" onClick={onAction}>
          {actionLabel}
        </PrimaryButton>
      )}
    </div>
  );
}
