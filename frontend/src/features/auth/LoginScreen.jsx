import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Fingerprint, KeyRound, Lock, Mail, Phone, ShieldCheck } from 'lucide-react';
import { PrimaryButton, SecondaryButton, TextInput } from '../../core/components';
import { envConfig } from '../../core/config/env';
import { isPasskeySupported } from '../../core/permissions/permissionManager';
import { getAuthRepository } from '../../data/repositories';
import { useAuth } from './AuthContext';
import { COUNTRY_CODES, normalizePhoneDigits, validatePhoneNumber } from './countryCodes';

export function LoginScreen() {
  const navigate = useNavigate();
  const { setPendingAuth } = useAuth();

  const [mode, setMode] = useState('otp'); // 'otp' | 'recovery'
  const [channel, setChannel] = useState(envConfig.otpChannel === 'email' ? 'email' : envConfig.otpChannel);
  const [countryCode, setCountryCode] = useState('+91');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const passkeyAvailable = isPasskeySupported();

  const handleOtpLogin = async (e) => {
    e.preventDefault();
    setError('');
    const phoneErr = validatePhoneNumber(mobileNumber, countryCode);
    if (phoneErr) {
      setError(phoneErr);
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (channel === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      setError('Enter a valid email address to receive OTP.');
      return;
    }

    setLoading(true);
    try {
      const cleanNumber = normalizePhoneDigits(mobileNumber, countryCode);
      const res = await getAuthRepository().register({
        countryCode,
        mobileNumber: cleanNumber,
        email: cleanEmail,
        channel,
        acceptedTerms: true,
      });
      setPendingAuth({
        flow: 'login',
        channel,
        countryCode,
        mobileNumber: cleanNumber,
        email: cleanEmail,
        challengeId: res?.challenge_id || null,
        expiresInSeconds: res?.expires_in_seconds || 120,
        infoMessage: res?.message || null,
      });
      navigate('/verify-otp');
    } catch (err) {
      setError(err?.message || 'Unable to initiate secure sign-in.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecoveryLogin = async (e) => {
    e.preventDefault();
    setError('');
    const phoneErr = validatePhoneNumber(mobileNumber, countryCode);
    if (phoneErr) {
      setError(phoneErr);
      return;
    }
    if (!recoveryCode.trim()) {
      setError('Enter your saved UMRN recovery code.');
      return;
    }
    const cleanCode = recoveryCode.trim().toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(cleanCode) || cleanCode.replace(/-/g, '').length < 4) {
      setError('Enter your 4 to 16 character recovery code or PIN (e.g., 2580 or UMRN-ABCD).');
      return;
    }

    setLoading(true);
    try {
      await getAuthRepository().recoverAccount({
        countryCode,
        mobileNumber: normalizePhoneDigits(mobileNumber, countryCode),
        recoveryCode: cleanCode,
        method: 'recovery_code',
      });
      navigate('/home', { replace: true });
    } catch (err) {
      setError(err?.message || 'Recovery verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasskeyPrompt = async () => {
    setError('');
    if (!passkeyAvailable) {
      setError('Passkeys are not supported on this browser/device.');
      return;
    }
    const phoneErr = validatePhoneNumber(mobileNumber, countryCode);
    if (phoneErr) {
      setError('Enter your registered mobile number first to match your trusted passkey.');
      return;
    }
    setError('Passkey challenge requires a backend WebAuthn challenge from /api/v1/auth/recovery.');
  };

  return (
    <main className="umrn-main-auth">
      <div className="umrn-card umrn-stack-md animate-fade-up">
        <div className="umrn-row-between" style={{ gap: 10 }}>
          <div className="umrn-row" style={{ gap: 10 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 'var(--radius-md)',
                background: 'var(--color-primary-soft)',
                color: 'var(--color-primary)',
                display: 'grid',
                placeItems: 'center',
              }}
              aria-hidden="true"
            >
              <ShieldCheck size={22} />
            </div>
            <div>
              <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800 }}>Sign In to UMRN</h1>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                Access from your phone or another trusted device
              </p>
            </div>
          </div>
          <Link
            to="/welcome"
            style={{
              fontSize: '0.78rem',
              fontWeight: 600,
              color: 'var(--color-primary)',
              whiteSpace: 'nowrap',
            }}
          >
            ← Intro
          </Link>
        </div>

        <div className="umrn-row" style={{ gap: 8 }}>
          <SecondaryButton
            size="sm"
            outline={mode === 'otp'}
            onClick={() => {
              setMode('otp');
              setError('');
            }}
            style={{ flex: 1 }}
          >
            OTP Login
          </SecondaryButton>
          <SecondaryButton
            size="sm"
            outline={mode === 'recovery'}
            onClick={() => {
              setMode('recovery');
              setError('');
            }}
            style={{ flex: 1 }}
          >
            Lost Phone Recovery
          </SecondaryButton>
        </div>

        <form onSubmit={mode === 'otp' ? handleOtpLogin : handleRecoveryLogin} className="umrn-stack-md" noValidate>
          {mode === 'otp' && (
            <div className="umrn-row" style={{ gap: 8 }}>
              <SecondaryButton
                type="button"
                size="sm"
                outline={channel === 'email'}
                onClick={() => {
                  setChannel('email');
                  setError('');
                }}
                style={{ flex: 1 }}
              >
                Email OTP
              </SecondaryButton>
              <SecondaryButton
                type="button"
                size="sm"
                outline={channel !== 'email'}
                onClick={() => {
                  setChannel(envConfig.otpChannel === 'email' ? 'sms' : envConfig.otpChannel);
                  setError('');
                }}
                style={{ flex: 1 }}
              >
                SMS / WhatsApp OTP
              </SecondaryButton>
            </div>
          )}

          <div className="umrn-field">
            <label htmlFor="login-country" className="umrn-field__label">
              Country Code
            </label>
            <select
              id="login-country"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className="umrn-field__control"
              style={{ width: '100%' }}
            >
              {COUNTRY_CODES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <TextInput
            label="Registered Mobile Number"
            name="mobileNumber"
            type="tel"
            inputMode="numeric"
            required
            placeholder="9876543210"
            value={mobileNumber}
            onChange={(e) => setMobileNumber(e.target.value)}
            prefix={<Phone size={16} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />}
          />

          {mode === 'otp' && channel === 'email' && (
            <TextInput
              label="Email Address (for OTP)"
              name="email"
              type="email"
              required
              placeholder="you@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              prefix={<Mail size={16} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />}
            />
          )}

          {mode === 'recovery' && (
            <TextInput
              label="Recovery Code or Custom PIN"
              name="recoveryCode"
              required
              placeholder="e.g. 2580 or UMRN-ABCD"
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ''))}
              prefix={<KeyRound size={16} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />}
              hint="Enter the custom number/code (or generated UMRN code) you set to sign in easily on another mobile."
            />
          )}

          {error && (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--status-danger-bg)',
                border: '1px solid var(--status-danger-border)',
                color: 'var(--status-danger)',
                fontSize: '0.84rem',
              }}
            >
              {error}
            </div>
          )}

          <PrimaryButton type="submit" fullWidth loading={loading}>
            {mode === 'otp' ? 'Continue with OTP' : 'Verify & Recover Account'}
          </PrimaryButton>
          <div id="recaptcha-container" />
        </form>

        {passkeyAvailable && (
          <SecondaryButton fullWidth icon={Fingerprint} onClick={handlePasskeyPrompt}>
            Sign In with Passkey / Trusted Device
          </SecondaryButton>
        )}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: 10,
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-surface-subtle)',
            fontSize: '0.78rem',
            color: 'var(--text-secondary)',
          }}
        >
          <Lock size={14} style={{ color: 'var(--color-primary)', flexShrink: 0 }} aria-hidden="true" />
          <span>Encrypted session tokens protect your recovery dashboard on any device.</span>
        </div>

        <div style={{ paddingTop: 8, borderTop: '1px solid var(--border-subtle)', fontSize: '0.84rem', textAlign: 'center' }}>
          <span style={{ color: 'var(--text-muted)' }}>
            New to UMRN?{' '}
            <Link to="/register" style={{ color: 'var(--color-primary)', fontWeight: 600 }}>
              Create account
            </Link>
          </span>
        </div>
      </div>
    </main>
  );
}
