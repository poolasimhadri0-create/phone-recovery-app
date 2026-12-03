/**
 * On-device WebCrypto ECDSA P-256 keypair management.
 * Private keys stay strictly in browser localStorage/WebCrypto and are NEVER sent to the backend.
 * Public keys are exported in SPKI PEM format for /api/v1/devices/enroll.
 */

const PRIVATE_JWK_PREFIX = 'umrn_dev_priv_jwk_';
const PENDING_KEYPAIR_KEY = 'umrn_pending_enroll_keypair';

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function spkiToPem(spkiBuffer) {
  const b64 = arrayBufferToBase64(spkiBuffer);
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
}

/**
 * Converts WebCrypto IEEE P1363 ECDSA (r || s) 64-byte signature to ASN.1 DER
 * required by Python `cryptography` ec.ECDSA(hashes.SHA256()).
 */
function p1363ToDer(signatureBuffer) {
  const sig = new Uint8Array(signatureBuffer);
  const half = sig.length / 2;
  const r = sig.slice(0, half);
  const s = sig.slice(half);

  const encodeInt = (bytes) => {
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i += 1;
    let trimmed = bytes.slice(i);
    if (trimmed[0] & 0x80) {
      const prefixed = new Uint8Array(trimmed.length + 1);
      prefixed[0] = 0;
      prefixed.set(trimmed, 1);
      trimmed = prefixed;
    }
    return new Uint8Array([0x02, trimmed.length, ...trimmed]);
  };

  const rDer = encodeInt(r);
  const sDer = encodeInt(s);
  const seqLen = rDer.length + sDer.length;
  const der = new Uint8Array(2 + seqLen);
  der[0] = 0x30;
  der[1] = seqLen;
  der.set(rDer, 2);
  der.set(sDer, 2 + rDer.length);
  return der.buffer;
}

export async function generateDeviceEnrollmentKeypair() {
  if (typeof window !== 'undefined' && window.UmrnAndroidBridge?.getPublicKeyPem) {
    const publicKeyPem = window.UmrnAndroidBridge.getPublicKeyPem();
    const privateJwk = { androidKeystore: true };
    try {
      localStorage.setItem(PENDING_KEYPAIR_KEY, JSON.stringify({ publicKeyPem, privateJwk }));
    } catch {
      // Ignore storage error
    }
    return { publicKeyPem, privateJwk };
  }

  if (!window.crypto?.subtle) {
    throw new Error('WebCrypto is unavailable in this browser context. Use HTTPS or localhost.');
  }
  const keyPair = await window.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );

  const spki = await window.crypto.subtle.exportKey('spki', keyPair.publicKey);
  const privateJwk = await window.crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const publicKeyPem = spkiToPem(spki);

  try {
    localStorage.setItem(PENDING_KEYPAIR_KEY, JSON.stringify({ publicKeyPem, privateJwk }));
  } catch {
    // Ignore storage error
  }

  return { publicKeyPem, privateJwk };
}

export function bindEnrolledDevicePrivateKey(deviceId, privateJwk) {
  if (!deviceId || !privateJwk) return;
  try {
    localStorage.setItem(`${PRIVATE_JWK_PREFIX}${deviceId}`, JSON.stringify(privateJwk));
    localStorage.removeItem(PENDING_KEYPAIR_KEY);
  } catch {
    // Ignore storage error
  }
}

export function hasLocalDevicePrivateKey(deviceId) {
  try {
    return Boolean(localStorage.getItem(`${PRIVATE_JWK_PREFIX}${deviceId}`));
  } catch {
    return false;
  }
}

export function removeLocalDevicePrivateKey(deviceId) {
  if (!deviceId) return;
  try {
    localStorage.removeItem(`${PRIVATE_JWK_PREFIX}${deviceId}`);
  } catch {
    // Ignore storage removal errors
  }
}

export function getLocallyEnrolledDeviceIds() {
  const ids = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(PRIVATE_JWK_PREFIX)) {
        ids.push(key.slice(PRIVATE_JWK_PREFIX.length));
      }
    }
  } catch {
    // Ignore storage access failures
  }
  return ids;
}

export function detectCurrentDeviceProfile() {
  try {
    if (typeof window !== 'undefined' && window.UmrnAndroidBridge?.getDeviceInfoJson) {
      const parsed = JSON.parse(window.UmrnAndroidBridge.getDeviceInfoJson());
      if (parsed?.deviceName) {
        return {
          deviceName: String(parsed.deviceName),
          platform: String(parsed.platform || 'Android'),
          model: String(parsed.model || parsed.deviceName),
          osVersion: String(parsed.osVersion || 'Android'),
        };
      }
    }
  } catch {
    // Fallback to browser UA detection
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const androidMatch = ua.match(/Android\s+([\d.]+)/i);
  if (androidMatch) {
    const modelMatch = ua.match(/;\s*([^;)]+?)\s*(?:Build\/|\))/i);
    const detectedModel =
      modelMatch && modelMatch[1] && !/^K$/i.test(modelMatch[1].trim())
        ? modelMatch[1].trim()
        : 'Android Phone';
    return {
      deviceName: detectedModel,
      platform: 'Android',
      model: detectedModel,
      osVersion: `Android ${androidMatch[1]}`,
    };
  }
  if (/iPhone/i.test(ua)) {
    return { deviceName: 'iPhone', platform: 'iOS', model: 'iPhone', osVersion: 'iOS' };
  }
  if (/iPad/i.test(ua)) {
    return { deviceName: 'iPad', platform: 'iOS', model: 'iPad', osVersion: 'iPadOS' };
  }
  if (/Windows/i.test(ua)) {
    return { deviceName: 'Windows Browser', platform: 'Web', model: 'Windows PC', osVersion: 'Windows' };
  }
  if (/Mac OS X|Macintosh/i.test(ua)) {
    return { deviceName: 'Mac Browser', platform: 'Web', model: 'Mac', osVersion: 'macOS' };
  }
  return { deviceName: 'My Mobile Device', platform: 'Android', model: 'Smartphone', osVersion: 'Android' };
}

export async function signLocationPayload(deviceId, canonicalMessage) {
  let raw = null;
  try {
    raw = localStorage.getItem(`${PRIVATE_JWK_PREFIX}${deviceId}`);
  } catch {
    raw = null;
  }
  if (!raw) return null;

  try {
    const privateJwk = JSON.parse(raw);
    if (privateJwk?.androidKeystore && typeof window !== 'undefined' && window.UmrnAndroidBridge?.signCanonicalPayload) {
      return window.UmrnAndroidBridge.signCanonicalPayload(canonicalMessage) || null;
    }
    if (!window.crypto?.subtle) return null;

    const privateKey = await window.crypto.subtle.importKey(
      'jwk',
      privateJwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    );
    const encoded = new TextEncoder().encode(canonicalMessage);
    const p1363Sig = await window.crypto.subtle.sign(
      { name: 'ECDSA', hash: { name: 'SHA-256' } },
      privateKey,
      encoded
    );
    const derSig = p1363ToDer(p1363Sig);
    return arrayBufferToBase64(derSig);
  } catch {
    return null;
  }
}
