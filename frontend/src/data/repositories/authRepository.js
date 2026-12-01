import { apiClient } from '../../core/api/apiClient';
import { tokenManager } from '../../core/api/tokenManager';
import { API_ENDPOINTS, envConfig } from '../../core/config/env';
import {
  confirmFirebaseOtpAndGetIdToken,
  sendFirebasePhoneOtp,
} from '../../core/firebase/firebaseAuth';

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
  async register({ countryCode, mobileNumber, acceptedTerms, recaptchaContainerId = 'recaptcha-container' }) {
    if (!acceptedTerms) {
      throw new Error('Please accept the Terms of Service and Privacy Policy.');
    }
    const phoneE164 = `${countryCode}${mobileNumber}`;

    if (envConfig.otpChannel === 'dev') {
      return apiClient.post(
        API_ENDPOINTS.AUTH_DEV_OTP_REQUEST,
        { phone_e164: phoneE164, accepted_terms: true },
        { skipAuth: true }
      );
    }

    if (envConfig.otpChannel === 'whatsapp') {
      return apiClient.post(
        API_ENDPOINTS.AUTH_WHATSAPP_OTP_REQUEST,
        { phone_e164: phoneE164, accepted_terms: true },
        { skipAuth: true }
      );
    }

    return sendFirebasePhoneOtp(phoneE164, recaptchaContainerId);
  },

  async verifyOtp({ countryCode, mobileNumber, otp, flow = 'login', challengeId, trustedDeviceLabel }) {
    const phoneE164 = `${countryCode}${mobileNumber}`;

    let data;
    if (envConfig.otpChannel === 'dev') {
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
    } else if (envConfig.otpChannel === 'whatsapp') {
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
        revoke_existing_sessions: true,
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
