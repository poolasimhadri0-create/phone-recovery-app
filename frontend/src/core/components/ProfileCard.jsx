import { KeyRound, Phone, ShieldCheck, User } from 'lucide-react';
import { StatusBadge } from './StatusBadge';
import './components.css';

export function ProfileCard({ user, deviceCount = 0 }) {
  const displayName = user?.name || 'UMRN Account Holder';
  const phone = user?.phone || 'Not verified';

  return (
    <section className="umrn-card" aria-label="User Profile Summary">
      <div className="umrn-row" style={{ gap: 16 }}>
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 'var(--radius-full)',
            background: 'var(--color-primary-soft)',
            color: 'var(--color-primary)',
            display: 'grid',
            placeItems: 'center',
            flexShrink: 0,
          }}
          aria-hidden="true"
        >
          <User size={26} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="umrn-row umrn-wrap" style={{ gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700 }}>{displayName}</h2>
            <StatusBadge label="Verified Account" tone="success" showDot={false} />
          </div>
          <div className="umrn-row" style={{ gap: 6, marginTop: 4, color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
            <Phone size={14} aria-hidden="true" />
            <span className="mono">{phone}</span>
          </div>
          <div className="umrn-row umrn-wrap" style={{ gap: 12, marginTop: 10, fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            <span className="umrn-row" style={{ gap: 4 }}>
              <ShieldCheck size={14} /> {deviceCount} Enrolled Device{deviceCount === 1 ? '' : 's'}
            </span>
            <span className="umrn-row" style={{ gap: 4 }}>
              <KeyRound size={14} /> {user?.passkeyEnabled ? 'Passkey Ready' : 'OTP Protected'}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
