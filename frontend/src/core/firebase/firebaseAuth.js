import { envConfig } from '../config/env';

let confirmationHolder = null;
let recaptchaHolder = null;

export function isFirebaseWebConfigured() {
  const cfg = envConfig.firebaseConfig;
  return Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
}

async function loadFirebaseAuthSdk() {
  const cfg = envConfig.firebaseConfig;
  if (!isFirebaseWebConfigured()) {
    throw new Error('Firebase Web configuration is missing in frontend/.env.');
  }
  const [{ initializeApp, getApps }, { getAuth, RecaptchaVerifier, signInWithPhoneNumber }] =
    await Promise.all([import('firebase/app'), import('firebase/auth')]);
  const app = getApps().length ? getApps()[0] : initializeApp(cfg);
  return {
    auth: getAuth(app),
    RecaptchaVerifier,
    signInWithPhoneNumber,
  };
}

export function clearRecaptchaVerifier(containerId = 'recaptcha-container') {
  if (recaptchaHolder) {
    try {
      recaptchaHolder.clear();
    } catch {
      // Ignore Firebase cleanup errors
    }
    recaptchaHolder = null;
  }

  if (typeof document !== 'undefined') {
    const host = document.getElementById(containerId);
    if (host) {
      host.innerHTML = '';
    }
  }
}

function mapFirebaseError(err) {
  const code = err?.code || '';
  if (code === 'auth/billing-not-enabled') {
    return new Error(
      'Firebase Phone Auth requires Blaze billing for live SMS. Use a whitelisted test number from Firebase Console -> Authentication -> Phone -> Phone numbers for testing.'
    );
  }
  if (code === 'auth/operation-not-allowed') {
    return new Error(
      'Enable Phone Sign-In and allow your region (or add a Test Phone Number) in Firebase Console.'
    );
  }
  if (code === 'auth/invalid-phone-number') {
    return new Error('Invalid phone number format. Check your country code and mobile digits.');
  }
  if (code === 'auth/invalid-verification-code') {
    return new Error('Invalid 6-digit OTP code. Please verify and try again.');
  }
  if (code === 'auth/code-expired') {
    return new Error('OTP code has expired. Please resend a new verification code.');
  }
  if (code === 'auth/too-many-requests' || code === 'auth/quota-exceeded') {
    return new Error('SMS quota or rate limit exceeded. Wait a few minutes or check Firebase Phone Auth quota.');
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error('This domain is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains.');
  }
  if (code === 'auth/captcha-check-failed') {
    return new Error('reCAPTCHA verification failed. Refresh the page and ensure localhost is in Firebase Authorized domains.');
  }
  return err;
}

export async function sendFirebasePhoneOtp(phoneE164, containerId = 'recaptcha-container') {
  const { auth, RecaptchaVerifier, signInWithPhoneNumber } = await loadFirebaseAuthSdk();
  clearRecaptchaVerifier(containerId);

  const host = document.getElementById(containerId);
  if (!host) {
    throw new Error('reCAPTCHA container not found in DOM.');
  }

  // Create a fresh unique child node so Google reCAPTCHA never collides with a previously rendered widget
  const widgetNode = document.createElement('div');
  widgetNode.id = `umrn-recaptcha-${Date.now()}`;
  host.appendChild(widgetNode);

  recaptchaHolder = new RecaptchaVerifier(auth, widgetNode, {
    size: 'invisible',
  });

  try {
    confirmationHolder = await signInWithPhoneNumber(auth, phoneE164, recaptchaHolder);
    return {
      expires_in_seconds: 120,
      message: `Verification OTP sent to ${phoneE164} via Firebase Phone Auth.`,
    };
  } catch (err) {
    clearRecaptchaVerifier(containerId);
    throw mapFirebaseError(err);
  }
}

export async function confirmFirebaseOtpAndGetIdToken(otpCode) {
  if (!confirmationHolder) {
    throw new Error('OTP session expired or not initiated. Please request a new OTP.');
  }
  try {
    const credential = await confirmationHolder.confirm(otpCode);
    const idToken = await credential.user.getIdToken(true);
    confirmationHolder = null;
    clearRecaptchaVerifier();
    return {
      idToken,
      phoneNumber: credential.user.phoneNumber,
      uid: credential.user.uid,
    };
  } catch (err) {
    throw mapFirebaseError(err);
  }
}
