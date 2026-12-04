import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Bell, Moon, Shield, Sun } from 'lucide-react';
import { useTheme } from '../theme/ThemeContext';
import './components.css';

export function AppHeader({ title = 'UMRN', subtitle, showBack = false, rightAction }) {
  const navigate = useNavigate();
  const { resolvedTheme, toggleTheme } = useTheme();

  return (
    <header className="umrn-header">
      <div className="umrn-header__inner">
        <div className="umrn-row" style={{ gap: 10, minWidth: 0, flex: '1 1 0%' }}>
          {showBack ? (
            <button
              type="button"
              onClick={() => navigate(-1)}
              aria-label="Go back"
              style={{
                width: 36,
                height: 36,
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-subtle)',
                background: 'var(--bg-surface)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              <ArrowLeft size={18} />
            </button>
          ) : (
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 'var(--radius-md)',
                background: 'linear-gradient(135deg, var(--color-primary), var(--color-accent))',
                color: '#fff',
                display: 'grid',
                placeItems: 'center',
                flexShrink: 0,
              }}
              aria-hidden="true"
            >
              <Shield size={18} />
            </div>
          )}

          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: '1rem', lineHeight: 1.2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {title}
            </div>
            {subtitle && (
              <div
                style={{
                  fontSize: '0.72rem',
                  color: 'var(--text-muted)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {subtitle}
              </div>
            )}
          </div>
        </div>

        <div className="umrn-row" style={{ gap: 6, flexShrink: 0 }}>
          {rightAction}
          <button
            type="button"
            onClick={() => navigate('/alerts')}
            aria-label="Security Alerts"
            style={{
              width: 36,
              height: 36,
              flexShrink: 0,
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-surface)',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <Bell size={17} />
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={resolvedTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            style={{
              width: 36,
              height: 36,
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-subtle)',
              background: 'var(--bg-surface)',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            {resolvedTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </div>
    </header>
  );
}
