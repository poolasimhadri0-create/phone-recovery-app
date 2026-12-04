import { apiClient } from '../../core/api/apiClient';
import { tokenManager } from '../../core/api/tokenManager';
import { API_ENDPOINTS, envConfig } from '../../core/config/env';
import {
  confirmFirebaseOtpAndGetIdToken,
  sendFirebasePhoneOtp,
} from '../../core/firebase/firebaseAuth';

function requestOtpViaWebSocket(wsPath, payload, timeoutMs = 15000) {
  if (typeof WebSocket === 'undefined') {
    return Promise.reject(new Error('WS_UNSUPPORTED'));
  }
  const wsUrl = `${envConfig.wsBaseUrl}${wsPath}`;
  return new Promise((resolve, reject) => {
    let settled = false;
    let acceptedByServer = false;
    let ws;
    let timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        ws?.close();
      } catch {
        // ignore
      }
      const err = new Error(
        acceptedByServer
          ? 'OTP delivery timed out. Please check your inbox/messages or retry.'
          : 'WS_TIMEOUT'
      );
      err.acceptedByServer = acceptedByServer;
      reject(err);
    }, timeoutMs);

    const finish = (fn, arg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        // ignore
      }
      fn(arg);
    };

    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      finish(reject, err);
      return;
    }

    ws.onopen = () => {
      ws.send(JSON.stringify({ action: 'request_otp', ...payload }));
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.status === 'sending') {
          acceptedByServer = true;
          clearTimeout(timer);
          timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try {
              ws?.close();
            } catch {
              // ignore
            }
            const err = new Error('OTP delivery took longer than expected. Please check your inbox or retry.');
            err.acceptedByServer = true;
            reject(err);
          }, 25000);
          return;
        }
        if (data.status === 'sent') {
          finish(resolve, data);
          return;
        }
        if (data.status === 'error') {
          const err = new Error(data.message || 'Could not send OTP.');
          err.code = data.code || 'OTP_DELIVERY_FAILED';
          err.isServerRejection = true;
          finish(reject, err);
        }
      } catch {
        finish(reject, new Error('Invalid WebSocket response from server.'));
      }
    };

    ws.onerror = () => {
      const err = new Error('WS_CONNECTION_ERROR');
      err.acceptedByServer = acceptedByServer;
      finish(reject, err);
    };

    ws.onclose = () => {
      if (!settled) {
        const err = new Error('WS_CLOSED_EARLY');
        err.acceptedByServer = acceptedByServer;
        finish(reject, err);
      }
    };
  });
}

function normalizeUserPayload(rawUser, fallbackPhone) {
  if (!rawUser) return { phone: fallbackPhone };
  return {
    ...rawUser,
    phone: rawUser.phone_e164 || rawUser.phone || fallbackPhone,
    passkeyEnabled: Boolean(rawUser.passkey_enabled ?? rawUser.passkeyEnabled),
    unusedRecoveryCodesCount: Number(
      rawUser.unused_recovery_codes_count ?? rawUser.unusedRecoveryCodesCount ?? 0
    ),
  };
}

export const prodAuthRepository = {
  async register({ countryCode, mobileNumber, email, channel, acceptedTerms, recaptchaContainerId = 'recaptcha-container' }) {
    if (!acceptedTerms) {
      throw new Error('Please accept the Terms of Service and Privacy Policy.');
    }
    const phoneE164 = `${countryCode}${mobileNumber}`;
    const activeChannel = channel || envConfig.otpChannel;

    if (activeChannel === 'dev') {
      return apiClient.post(
        API_ENDPOINTS.AUTH_DEV_OTP_REQUEST,
        { phone_e164: phoneE164, accepted_terms: true },
        { skipAuth: true }
      );
    }

    if (activeChannel === 'email') {
      const cleanEmail = String(email || '').trim().toLowerCase();
      try {
        return await requestOtpViaWebSocket(API_ENDPOINTS.AUTH_EMAIL_OTP_WS, {
          phone_e164: phoneE164,
          email: cleanEmail,
        });
      } catch (err) {
        if (err?.isServerRejection || err?.acceptedByServer) {
          throw err;
        }
        return apiClient.post(
          API_ENDPOINTS.AUTH_EMAIL_OTP_REQUEST,
          { phone_e164: phoneE164, email: cleanEmail, accepted_terms: true },
          { skipAuth: true }
        );
      }
    }

    if (activeChannel === 'whatsapp' || activeChannel === 'sms') {
      try {
        return await requestOtpViaWebSocket(API_ENDPOINTS.AUTH_WHATSAPP_OTP_WS, {
          phone_e164: phoneE164,
        });
      } catch (err) {
        if (err?.isServerRejection || err?.acceptedByServer) {
          throw err;
        }
        return apiClient.post(
          API_ENDPOINTS.AUTH_WHATSAPP_OTP_REQUEST,
          { phone_e164: phoneE164, accepted_terms: true },
          { skipAuth: true }
        );
      }
    }

    return sendFirebasePhoneOtp(phoneE164, recaptchaContainerId);
  },

  async verifyOtp({ countryCode, mobileNumber, email, channel, otp, flow = 'login', challengeId, trustedDeviceLabel }) {
    const phoneE164 = `${countryCode}${mobileNumber}`;
    const activeChannel = channel || envConfig.otpChannel;

    let data;
    if (activeChannel === 'dev') {
      data = await apiClient.post(
        API_ENDPOINTS.AUTH_DEV_OTP_VERIFY,
        {
          phone_e164: phoneE164,
          otp,
          challenge_id: challengeId,
          accepted_terms: true,
        },
        { skipAuth: true }
      );
    } else if (activeChannel === 'email') {
      data = await apiClient.post(
        API_ENDPOINTS.AUTH_EMAIL_OTP_VERIFY,
        {
          phone_e164: phoneE164,
          email: String(email || '').trim().toLowerCase(),
          otp,
          challenge_id: challengeId,
          accepted_terms: true,
        },
        { skipAuth: true }
      );
    } else if (activeChannel === 'whatsapp' || activeChannel === 'sms') {
      data = await apiClient.post(
        API_ENDPOINTS.AUTH_WHATSAPP_OTP_VERIFY,
        {
          phone_e164: phoneE164,
          otp,
          challenge_id: challengeId,
          accepted_terms: true,
        },
        { skipAuth: true }
      );
    } else {
      const { idToken } = await confirmFirebaseOtpAndGetIdToken(otp);

      if (flow === 'register') {
        try {
          data = await apiClient.post(
            API_ENDPOINTS.AUTH_REGISTER,
            { firebase_token: idToken, accepted_terms: true },
            { skipAuth: true }
          );
        } catch (err) {
          if (err?.status === 409) {
            data = await apiClient.post(
              API_ENDPOINTS.AUTH_VERIFY,
              {
                firebase_token: idToken,
                trusted_device_label: trustedDeviceLabel || navigator.userAgent.slice(0, 80),
              },
              { skipAuth: true }
            );
          } else {
            throw err;
          }
        }
      } else {
        data = await apiClient.post(
          API_ENDPOINTS.AUTH_VERIFY,
          {
            firebase_token: idToken,
            trusted_device_label: trustedDeviceLabel || navigator.userAgent.slice(0, 80),
          },
          { skipAuth: true }
        );
      }
    }

    if (data?.access_token) {
      tokenManager.setSession({
        accessToken: data.access_token,
        refreshToken: data.refresh_token || null,
        user: normalizeUserPayload(data.user, phoneE164),
      });
    }
    return data;
  },

  async recoverAccount({ countryCode, mobileNumber, recoveryCode, method = 'recovery_code' }) {
    const phoneE164 = `${countryCode}${mobileNumber}`;
    const data = await apiClient.post(
      API_ENDPOINTS.AUTH_RECOVERY,
      {
        method,
        phone_e164: phoneE164,
        recovery_code: recoveryCode,
        revoke_existing_sessions: false,
      },
      { skipAuth: true }
    );
    if (data?.access_token) {
      tokenManager.setSession({
        accessToken: data.access_token,
        refreshToken: data.refresh_token || null,
        user: normalizeUserPayload(data.user, phoneE164),
      });
    }
    return data;
  },

  async issueRecoveryCodes() {
    return apiClient.post(API_ENDPOINTS.AUTH_RECOVERY_CODES, {});
  },

  async setCustomRecoveryCode(code) {
    return apiClient.post(API_ENDPOINTS.AUTH_RECOVERY_CODES_CUSTOM, {
      code: String(code || '').trim().toUpperCase(),
    });
  },

  async getRecoveryCodesStatus() {
    return apiClient.get(API_ENDPOINTS.AUTH_RECOVERY_CODES_STATUS);
  },

  async logout() {
    try {
      await apiClient.post(API_ENDPOINTS.AUTH_LOGOUT, { revoke_all_sessions: false });
    } catch {
      // Clear local session even if token already expired
    } finally {
      tokenManager.clearSession();
    }
  },
};
