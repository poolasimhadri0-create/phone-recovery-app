import { useNavigate } from 'react-router-dom';
import { ArrowRight, Download, KeyRound, Lock, MapPinned, ShieldCheck, Sparkles } from 'lucide-react';
import { PrimaryButton, SecondaryButton } from '../../core/components';
import { useAuth } from '../auth/AuthContext';

const HIGHLIGHTS = [
  {
    icon: MapPinned,
    title: 'Real-Time Recovery Map',
    detail: 'Track verified coordinates with live, recent, or stale freshness signals.',
  },
  {
    icon: Lock,
    title: 'Instant Lost Mode Lock',
    detail: 'Protect your phone remotely and show a custom return contact banner.',
  },
  {
    icon: KeyRound,
    title: 'Emergency Recovery Codes',
    detail: 'Sign in safely from any trusted device even if your primary phone is missing.',
  },
];

export function WelcomeScreen() {
  const navigate = useNavigate();
  const { completeOnboarding } = useAuth();

  const handleGoToLogin = () => {
    completeOnboarding();
    navigate('/login');
  };

  const handleCreateAccount = () => {
    completeOnboarding();
    navigate('/register');
  };

  return (
    <main className="umrn-welcome-shell" aria-label="Welcome to UMRN App">
      <section className="umrn-welcome-card umrn-stack-lg animate-fade-up">
        <div style={{ textAlign: 'center' }} className="umrn-stack-md">
          <div>
            <span className="umrn-welcome-pill">
              <Sparkles size={13} aria-hidden="true" />
              Mobile Recovery • UMRN
            </span>
          </div>

          <div className="umrn-welcome-emblem-wrap" aria-hidden="true">
            <div className="umrn-welcome-emblem-ring" />
            <div className="umrn-welcome-emblem">
              <ShieldCheck size={32} />
            </div>
          </div>

          <div className="umrn-stack-sm">
            <h1
              style={{
                margin: 0,
                fontSize: 'clamp(1.55rem, 3.8vw, 1.95rem)',
                fontWeight: 800,
                letterSpacing: '-0.025em',
                lineHeight: 1.2,
              }}
            >
              Welcome to UMRN App
            </h1>
            <p
              style={{
                margin: '0 auto',
                maxWidth: 420,
                fontSize: '0.94rem',
                color: 'var(--text-secondary)',
              }}
            >
              AI-powered smartphone protection and privacy-first recovery—built to keep every device within reach.
            </p>
          </div>
        </div>

        <div className="umrn-welcome-features" aria-label="UMRN key highlights">
          {HIGHLIGHTS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="umrn-welcome-feature">
                <div className="umrn-welcome-feature-icon" aria-hidden="true">
                  <Icon size={18} />
                </div>
                <div>
                  <div style={{ fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {item.title}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{item.detail}</div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="umrn-stack-sm">
          <PrimaryButton fullWidth size="lg" onClick={handleGoToLogin}>
            <span>Sign In to Your Account</span>
            <ArrowRight size={18} aria-hidden="true" />
          </PrimaryButton>
          <SecondaryButton fullWidth outline onClick={handleCreateAccount}>
            Create New UMRN Account
          </SecondaryButton>
          <button
            type="button"
            onClick={() => navigate('/onboarding')}
            style={{
              background: 'none',
              border: 'none',
              padding: '6px 4px 0',
              fontSize: '0.82rem',
              fontWeight: 600,
              color: 'var(--color-primary)',
            }}
          >
            Take a quick 4-step feature tour →
          </button>

          {!(typeof window !== 'undefined' && window.UmrnAndroidBridge) && (
            <a
              href="https://mobile-recovery.13.236.98.100.sslip.io/mobile-recovery.apk"
              download="Mobile-Recovery.apk"
              style={{
                marginTop: 6,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                padding: '10px 14px',
                borderRadius: 'var(--radius-md)',
                border: '1px dashed var(--border-strong)',
                background: 'var(--bg-surface-subtle)',
                fontSize: '0.84rem',
                fontWeight: 600,
                color: 'var(--text-primary)',
              }}
            >
              <Download size={16} aria-hidden="true" />
              <span>Download Android App (.apk)</span>
            </a>
          )}
        </div>
      </section>
    </main>
  );
}
