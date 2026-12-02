import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Mail, Phone, ShieldCheck } from 'lucide-react';
import { PrimaryButton, SecondaryButton, TextInput } from '../../core/components';
import { envConfig } from '../../core/config/env';
import { getAuthRepository } from '../../data/repositories';
import { useAuth } from './AuthContext';
import { COUNTRY_CODES, normalizePhoneDigits, validatePhoneNumber } from './countryCodes';

export function RegisterScreen() {
  const navigate = useNavigate();
  const { setPendingAuth } = useAuth();

  const defaultChannel = envConfig.otpChannel === 'email' ? 'email' : envConfig.otpChannel;
  const [channel, setChannel] = useState(defaultChannel);
  const [countryCode, setCountryCode] = useState('+91');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [emailError, setEmailError] = useState('');
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setServerError('');

    const phoneValidation = validatePhoneNumber(mobileNumber, countryCode);
    if (phoneValidation) {
      setFieldError(phoneValidation);
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (channel === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) {
      setEmailError('Enter a valid email address to receive OTP.');
      return;
    }
    if (!acceptedTerms) {
      setServerError('Please accept the Terms of Service and Privacy Policy to continue.');
      return;
    }

    setFieldError('');
    setEmailError('');
    setLoading(true);
    try {
      const cleanNumber = normalizePhoneDigits(mobileNumber, countryCode);
      const res = await getAuthRepository().register({
        countryCode,
        mobileNumber: cleanNumber,
        email: cleanEmail,
        channel,
        acceptedTerms,
      });

      setPendingAuth({
        flow: 'register',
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
      setServerError(err?.message || 'Could not send OTP. Please check your connection and try again.');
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
            <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800 }}>Create UMRN Account</h1>
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Register with your primary mobile number
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="umrn-stack-md" noValidate>
          <div className="umrn-row" style={{ gap: 8 }}>
            <SecondaryButton
              type="button"
              size="sm"
              outline={channel === 'email'}
              onClick={() => {
                setChannel('email');
                setServerError('');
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
                setEmailError('');
                setServerError('');
              }}
              style={{ flex: 1 }}
            >
              SMS / WhatsApp OTP
            </SecondaryButton>
          </div>

          <div className="umrn-field">
            <label htmlFor="reg-country" className="umrn-field__label">
              Country / Region *
            </label>
            <select
              id="reg-country"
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
            label="Mobile Number"
            name="mobileNumber"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            required
            placeholder="9876543210"
            value={mobileNumber}
            onChange={(e) => {
              setMobileNumber(e.target.value);
              if (fieldError) setFieldError('');
            }}
            prefix={<Phone size={16} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />}
            error={fieldError}
            hint="Used to verify ownership and recover access from another smartphone."
          />

          {channel === 'email' && (
            <TextInput
              label="Email Address (for OTP)"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@gmail.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (emailError) setEmailError('');
              }}
              prefix={<Mail size={16} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />}
              error={emailError}
              hint="Your 6-digit verification code will be sent to this email inbox."
            />
          )}

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: '0.84rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={acceptedTerms}
              onChange={(e) => setAcceptedTerms(e.target.checked)}
              style={{ marginTop: 3, width: 16, height: 16 }}
            />
            <span>
              I accept the <strong>UMRN Terms of Service</strong> and <strong>Privacy Policy</strong>, and understand location permissions are opt-in and transparent.
            </span>
          </label>

          {serverError && (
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
              {serverError}
            </div>
          )}

          <PrimaryButton type="submit" fullWidth loading={loading} icon={ArrowRight}>
            Send OTP
          </PrimaryButton>
          <div id="recaptcha-container" />
        </form>

        <div style={{ paddingTop: 8, borderTop: '1px solid var(--border-subtle)', fontSize: '0.84rem', textAlign: 'center' }}>
          <span style={{ color: 'var(--text-muted)' }}>
            Already registered?{' '}
            <Link to="/login" style={{ color: 'var(--color-primary)', fontWeight: 600 }}>
              Sign in
            </Link>
          </span>
        </div>
      </div>
    </main>
  );
}
