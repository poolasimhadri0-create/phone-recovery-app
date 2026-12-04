import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Check, Copy, KeyRound, RefreshCw, ShieldAlert } from 'lucide-react';
import { PrimaryButton, SecondaryButton, TextInput } from '../../core/components';
import { getAuthRepository } from '../../data/repositories';
import { useAuth } from './AuthContext';

export function RecoveryCodeSetupScreen() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { recoveryCodes, setRecoveryCodes } = useAuth();

  const nextPath = searchParams.get('next') || '/home';
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [customCode, setCustomCode] = useState('');
  const [showAll, setShowAll] = useState(false);

  const primaryCode = recoveryCodes[0] || '';

  useEffect(() => {
    if (recoveryCodes.length > 0) return;
    let active = true;
    setLoading(true);
    getAuthRepository()
      .issueRecoveryCodes()
      .then((res) => {
        if (active && res?.codes?.length) {
          setRecoveryCodes(res.codes);
        }
      })
      .catch((err) => {
        if (active) setError(err?.message || 'Unable to generate recovery code right now.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [recoveryCodes.length, setRecoveryCodes]);

  const handleCopy = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleRegenerate = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await getAuthRepository().issueRecoveryCodes();
      setRecoveryCodes(res?.codes || []);
    } catch (err) {
      setError(err?.message || 'Unable to regenerate recovery codes.');
    } finally {
      setLoading(false);
    }
  };

  const handleSetCustomCode = async (e) => {
    e.preventDefault();
    const cleaned = customCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (cleaned.replace(/-/g, '').length < 4) {
      setError('Enter at least 4 numbers or letters (e.g. 2580 or RAVI24).');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await getAuthRepository().setCustomRecoveryCode(cleaned);
      setRecoveryCodes(res?.codes?.length ? res.codes : [cleaned]);
      setCustomCode('');
    } catch (err) {
      setError(err?.message || 'Unable to save your custom code.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="umrn-main-auth">
      <div className="umrn-card umrn-stack-md animate-fade-up">
        <div className="umrn-row" style={{ gap: 10 }}>
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 'var(--radius-md)',
              background: 'var(--color-primary-soft)',
              color: 'var(--color-primary)',
              display: 'grid',
              placeItems: 'center',
            }}
            aria-hidden="true"
          >
            <KeyRound size={22} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800 }}>Save Your Recovery Code</h1>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Remember or write down this permanent letters-only UMRN code to sign in anytime if your phone is lost
            </p>
          </div>
        </div>

        <div
          style={{
            padding: 16,
            borderRadius: 'var(--radius-md)',
            background: 'var(--color-primary-soft)',
            border: '1px solid var(--color-primary)',
            textAlign: 'center',
          }}
        >
          <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Your Primary Recovery ID
          </div>
          <div
            className="mono"
            style={{
              fontSize: '1.55rem',
              fontWeight: 800,
              letterSpacing: '0.06em',
              margin: '8px 0 12px',
              color: 'var(--text-primary)',
            }}
          >
            {loading && !primaryCode ? 'Generating...' : primaryCode || 'Unavailable'}
          </div>
          {primaryCode && (
            <SecondaryButton
              size="sm"
              icon={copiedKey === 'primary' ? Check : Copy}
              onClick={() => handleCopy(primaryCode, 'primary')}
            >
              {copiedKey === 'primary' ? 'Copied Code!' : 'Copy Recovery Code'}
            </SecondaryButton>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            padding: 12,
            borderRadius: 'var(--radius-md)',
            background: 'var(--status-warning-bg)',
            border: '1px solid var(--status-warning-border)',
            fontSize: '0.82rem',
            color: 'var(--text-secondary)',
          }}
        >
          <ShieldAlert size={18} style={{ color: 'var(--status-warning)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
          <span>
            Your UMRN code uses <strong>only letters</strong> and stays reusable anytime you lose your phone—use <strong>Lost Phone Recovery</strong> on another mobile with your registered number and this code.
          </span>
        </div>

        {recoveryCodes.length > 1 && (
          <div className="umrn-stack-sm">
            <div className="umrn-row-between">
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: 'var(--color-primary)',
                  fontWeight: 600,
                  fontSize: '0.84rem',
                  cursor: 'pointer',
                }}
              >
                {showAll ? 'Hide all 8 backup codes' : `Show all ${recoveryCodes.length} backup codes`}
              </button>
              <button
                type="button"
                onClick={() => handleCopy(recoveryCodes.join('\n'), 'all')}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: 'var(--text-secondary)',
                  fontWeight: 600,
                  fontSize: '0.82rem',
                  cursor: 'pointer',
                }}
              >
                {copiedKey === 'all' ? 'Copied all!' : 'Copy all'}
              </button>
            </div>

            {showAll && (
              <div className="umrn-grid-2">
                {recoveryCodes.map((code) => (
                  <code
                    key={code}
                    className="mono"
                    style={{
                      padding: '6px 8px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-surface-subtle)',
                      border: '1px solid var(--border-subtle)',
                      fontWeight: 700,
                      fontSize: '0.82rem',
                      textAlign: 'center',
                    }}
                  >
                    {code}
                  </code>
                ))}
              </div>
            )}
          </div>
        )}

        {error && (
          <div role="alert" style={{ color: 'var(--status-danger)', fontSize: '0.84rem' }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSetCustomCode} className="umrn-row umrn-wrap" style={{ gap: 8, alignItems: 'flex-end' }}>
          <div style={{ flex: '1 1 min(200px, 100%)' }}>
            <TextInput
              id="setup-custom-code"
              label="Or Set Your Own Easy Code / Number"
              placeholder="e.g. 2580 or RAVI24"
              value={customCode}
              maxLength={16}
              onChange={(e) => setCustomCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))}
            />
          </div>
          <SecondaryButton
            type="submit"
            size="sm"
            loading={loading}
            disabled={customCode.trim().replace(/-/g, '').length < 4}
          >
            Set Custom Code
          </SecondaryButton>
        </form>

        <PrimaryButton
          fullWidth
          icon={ArrowRight}
          disabled={loading}
          onClick={() => navigate(nextPath, { replace: true })}
        >
          I Saved My Code — Continue
        </PrimaryButton>

        <SecondaryButton fullWidth size="sm" icon={RefreshCw} loading={loading} onClick={handleRegenerate}>
          Generate New Codes
        </SecondaryButton>
      </div>
    </main>
  );
}
