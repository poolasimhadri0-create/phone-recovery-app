import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Clock, RefreshCw, ShieldCheck } from 'lucide-react';
import { OTPInput, PrimaryButton, SecondaryButton } from '../../core/components';
import { getAuthRepository } from '../../data/repositories';
import { useAuth } from './AuthContext';

export function OtpVerifyScreen() {
  const navigate = useNavigate();
  const { pendingAuth, setPendingAuth, setRecoveryCodes } = useAuth();

  const [otp, setOtp] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(pendingAuth?.expiresInSeconds || 120);
  const [resendCooldown, setResendCooldown] = useState(30);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState('');
  const [verifiedSuccess, setVerifiedSuccess] = useState(false);
  const redirectTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  const isExpired = secondsLeft <= 0;

  useEffect(() => {
    if (!pendingAuth) {
      navigate('/login', { replace: true });
    }
  }, [pendingAuth, navigate]);

  useEffect(() => {
    if (secondsLeft <= 0) return undefined;
    const t = setInterval(() => setSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [secondsLeft]);

  useEffect(() => {
    if (resendCooldown <= 0) return undefined;
    const t = setInterval(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  if (!pendingAuth) return null;

  const maskedPhone = `${pendingAuth.countryCode} ••••••${pendingAuth.mobileNumber.slice(-4)}`;
  const destinationLabel = pendingAuth.channel === 'email' && pendingAuth.email
    ? pendingAuth.email
    : maskedPhone;

  const handleVerify = async (e) => {
    e.preventDefault();
    setError('');

    if (isExpired) {
      setError('This OTP has expired. Please request a new code.');
      return;
    }
    if (otp.length !== 6) {
      setError('Enter the complete 6-digit verification code.');
      return;
    }

    setLoading(true);
    try {
      const verifyRes = await getAuthRepository().verifyOtp({
        countryCode: pendingAuth.countryCode,
        mobileNumber: pendingAuth.mobileNumber,
        email: pendingAuth.email,
        channel: pendingAuth.channel,
        otp,
        flow: pendingAuth.flow,
        challengeId: pendingAuth.challengeId,
      });

      let targetAfterVerify = pendingAuth.flow === 'register' ? '/enroll' : '/home';
      const unusedCount = Number(verifyRes?.user?.unused_recovery_codes_count ?? 0);
      if (unusedCount === 0) {
        try {
          const codesRes = await getAuthRepository().issueRecoveryCodes();
          if (codesRes?.codes?.length) {
            setRecoveryCodes(codesRes.codes);
            targetAfterVerify = `/recovery-code?next=${encodeURIComponent(targetAfterVerify)}`;
          }
        } catch {
          // Proceed even if initial code issuance fails; Home screen also lets the user generate codes
        }
      }

      setVerifiedSuccess(true);
      redirectTimerRef.current = setTimeout(() => {
        navigate(targetAfterVerify, { replace: true });
      }, 650);
    } catch (err) {
      if (err?.code === 'OTP_EXPIRED') {
        setSecondsLeft(0);
      }
      setError(err?.message || 'Invalid OTP code. Please verify and retry.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setError('');
    setResending(true);
    try {
      const res = await getAuthRepository().register({
        countryCode: pendingAuth.countryCode,
        mobileNumber: pendingAuth.mobileNumber,
        email: pendingAuth.email,
        channel: pendingAuth.channel,
        acceptedTerms: true,
      });
      setPendingAuth({
        ...pendingAuth,
        challengeId: res?.challenge_id || pendingAuth.challengeId,
        infoMessage: res?.message || 'A fresh OTP has been sent.',
      });
      setOtp('');
      setSecondsLeft(res?.expires_in_seconds || 120);
      setResendCooldown(30);
    } catch (err) {
      setError(err?.message || 'Failed to resend OTP.');
    } finally {
      setResending(false);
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
              <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800 }}>Verify OTP</h1>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                Sent to <span className="mono">{destinationLabel}</span>
              </p>
            </div>
          </div>

        {pendingAuth.infoMessage && (
          <div
            style={{
              padding: '8px 12px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--status-info-bg)',
              color: 'var(--status-info)',
              fontSize: '0.82rem',
            }}
          >
            {pendingAuth.infoMessage}
          </div>
        )}

        {verifiedSuccess ? (
          <div style={{ textAlign: 'center', padding: '20px 0' }} role="status">
            <CheckCircle2 size={44} style={{ color: 'var(--status-success)', marginBottom: 8 }} />
            <h2 style={{ margin: '0 0 4px', fontSize: '1.1rem' }}>Verification Successful</h2>
            <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
              Redirecting to your protected workspace...
            </p>
          </div>
        ) : (
          <form onSubmit={handleVerify} className="umrn-stack-md" style={{ alignItems: 'center' }}>
            <OTPInput value={otp} onChange={setOtp} error={Boolean(error) || isExpired} disabled={loading} />

            <div className="umrn-row-between" style={{ width: '100%', fontSize: '0.82rem' }}>
              <span className="umrn-row" style={{ gap: 6, color: isExpired ? 'var(--status-danger)' : 'var(--text-muted)' }}>
                <Clock size={14} aria-hidden="true" />
                {isExpired
                  ? 'OTP Expired'
                  : `Expires in ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`}
              </span>

              <button
                type="button"
                onClick={handleResend}
                disabled={resendCooldown > 0 || resending}
                style={{
                  background: 'none',
                  border: 'none',
                  color: resendCooldown > 0 ? 'var(--text-muted)' : 'var(--color-primary)',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                }}
              >
                <RefreshCw size={13} className={resending ? 'spin' : ''} aria-hidden="true" />
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
              </button>
            </div>

            {error && (
              <div
                role="alert"
                style={{
                  width: '100%',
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

            <PrimaryButton type="submit" fullWidth loading={loading} disabled={isExpired || otp.length !== 6}>
              Verify & Continue
            </PrimaryButton>

            <SecondaryButton fullWidth onClick={() => navigate(-1)}>
              Change Mobile Number
            </SecondaryButton>
            <div id="recaptcha-container" />
          </form>
        )}
      </div>
    </main>
  );
}
