import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';

export function SplashScreen() {
  const navigate = useNavigate();
  const { isAuthenticated, onboarded } = useAuth();

  useEffect(() => {
    const timer = setTimeout(() => {
      if (isAuthenticated) {
        navigate('/home', { replace: true });
      } else if (onboarded) {
        navigate('/login', { replace: true });
      } else {
        navigate('/onboarding', { replace: true });
      }
    }, 1100);
    return () => clearTimeout(timer);
  }, [isAuthenticated, onboarded, navigate]);

  return (
    <main
      className="umrn-main-auth"
      style={{ alignItems: 'center', textAlign: 'center', gap: 20 }}
      aria-label="PHONE RECOVERY UMRN loading"
    >
      <div style={{ position: 'relative', width: 92, height: 92, display: 'grid', placeItems: 'center' }}>
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: '28px',
            background: 'var(--color-primary-soft)',
            animation: 'umrn-pulse-ring 1.6s ease-out infinite',
          }}
          aria-hidden="true"
        />
        <div
          style={{
            width: 78,
            height: 78,
            borderRadius: '22px',
            background: 'linear-gradient(135deg, var(--color-primary), var(--color-accent))',
            color: '#fff',
            display: 'grid',
            placeItems: 'center',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <ShieldCheck size={40} />
        </div>
      </div>

      <div className="animate-fade-up">
        <div className="mono" style={{ fontSize: '0.78rem', fontWeight: 700, letterSpacing: '0.16em', color: 'var(--color-primary)' }}>
          UMRN GLOBAL SECURITY
        </div>
        <h1 style={{ margin: '6px 0 6px', fontSize: '1.65rem', fontWeight: 800, letterSpacing: '-0.02em' }}>
          PHONE RECOVERY UMRN
        </h1>
        <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
          AI-Powered Smartphone Protection & Recovery
        </p>
      </div>

      <div style={{ width: 160, height: 4, borderRadius: 99, background: 'var(--border-subtle)', overflow: 'hidden' }}>
        <div
          style={{
            width: '55%',
            height: '100%',
            background: 'var(--color-primary)',
            borderRadius: 99,
            animation: 'umrn-shimmer 1.1s ease-in-out infinite',
          }}
        />
      </div>
    </main>
  );
}
