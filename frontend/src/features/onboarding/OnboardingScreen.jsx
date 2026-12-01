import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, Fingerprint, Lock, MapPinned, ShieldCheck } from 'lucide-react';
import { PrimaryButton, SecondaryButton } from '../../core/components';
import { useAuth } from '../auth/AuthContext';

const SLIDES = [
  {
    icon: ShieldCheck,
    title: 'Protect Your Smartphone',
    body: 'Enroll your trusted devices with zero-IMEI privacy protection and instant account-level recovery readiness.',
  },
  {
    icon: MapPinned,
    title: 'Recover Your Lost Device',
    body: 'View verified live or last-known coordinates on Google Maps with clear freshness labels and Lost Mode remote lock.',
  },
  {
    icon: Fingerprint,
    title: 'Secure Your Device Identity',
    body: 'Access your account from another phone using OTP, recovery codes, or passkey authentication.',
  },
  {
    icon: Bot,
    title: 'AI-Powered Recovery Assistance',
    body: 'Get step-by-step guidance if your phone goes offline, battery dies, or your SIM card is removed.',
  },
];

export function OnboardingScreen() {
  const [step, setStep] = useState(0);
  const navigate = useNavigate();
  const { completeOnboarding } = useAuth();

  const current = SLIDES[step];
  const Icon = current.icon;
  const isLast = step === SLIDES.length - 1;

  const handleContinue = () => {
    if (!isLast) {
      setStep((s) => s + 1);
      return;
    }
    completeOnboarding();
    navigate('/register');
  };

  return (
    <main className="umrn-main-auth" style={{ gap: 20 }}>
      <div className="umrn-card umrn-stack-lg animate-fade-up">
        <div className="umrn-row-between">
          <span className="mono" style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--color-primary)' }}>
            STEP {step + 1} OF {SLIDES.length}
          </span>
          <button
            type="button"
            onClick={() => {
              completeOnboarding();
              navigate('/login');
            }}
            style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '0.85rem', fontWeight: 600 }}
          >
            Sign In
          </button>
        </div>

        <div style={{ textAlign: 'center', padding: '12px 4px' }}>
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: '20px',
              margin: '0 auto 18px',
              background: 'var(--color-primary-soft)',
              color: 'var(--color-primary)',
              display: 'grid',
              placeItems: 'center',
            }}
            aria-hidden="true"
          >
            <Icon size={34} />
          </div>
          <h1 style={{ margin: '0 0 10px', fontSize: '1.45rem', fontWeight: 800 }}>{current.title}</h1>
          <p style={{ margin: 0, fontSize: '0.95rem', color: 'var(--text-secondary)' }}>{current.body}</p>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 10,
            padding: 12,
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-surface-subtle)',
            fontSize: '0.8rem',
            color: 'var(--text-secondary)',
          }}
        >
          <Lock size={16} style={{ color: 'var(--color-primary)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <span>
            <strong>Permission Transparency:</strong> UMRN never collects location secretly. Location and notification permissions are requested explicitly during device enrollment.
          </span>
        </div>

        <div className="umrn-row" style={{ justifyContent: 'center', gap: 6 }}>
          {SLIDES.map((_, idx) => (
            <button
              key={idx}
              type="button"
              aria-label={`Slide ${idx + 1}`}
              onClick={() => setStep(idx)}
              style={{
                width: idx === step ? 24 : 8,
                height: 8,
                borderRadius: 99,
                border: 'none',
                background: idx === step ? 'var(--color-primary)' : 'var(--border-strong)',
                transition: 'width 200ms ease',
              }}
            />
          ))}
        </div>

        <div className="umrn-row" style={{ gap: 10 }}>
          {step > 0 && (
            <SecondaryButton onClick={() => setStep((s) => s - 1)} style={{ flex: 1 }}>
              Back
            </SecondaryButton>
          )}
          <PrimaryButton onClick={handleContinue} style={{ flex: 2 }}>
            {isLast ? 'Continue to Registration' : 'Continue'}
          </PrimaryButton>
        </div>
      </div>
    </main>
  );
}
