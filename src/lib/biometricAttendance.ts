export interface BiometricSupportInfo {
  supported: boolean;
  platformAvailable: boolean;
  enrolledCredentialId: string | null;
}

const CRED_PREFIX = 'atlas_biometric_cred_v1_';

function toBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const buffer = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function randomBytes(len: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(len);
  const bytes = new Uint8Array(buffer);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function getStoredCredentialId(uid: string): string | null {
  try {
    return localStorage.getItem(`${CRED_PREFIX}${uid}`);
  } catch {
    return null;
  }
}

export function saveStoredCredentialId(uid: string, credentialId: string): void {
  try {
    localStorage.setItem(`${CRED_PREFIX}${uid}`, credentialId);
  } catch {
    // ignore storage errors
  }
}

export async function checkBiometricSupport(uid: string): Promise<BiometricSupportInfo> {
  const enrolledCredentialId = getStoredCredentialId(uid);
  if (typeof window === 'undefined' || !('PublicKeyCredential' in window) || !navigator.credentials) {
    return { supported: false, platformAvailable: false, enrolledCredentialId };
  }
  try {
    const platformAvailable = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return { supported: true, platformAvailable, enrolledCredentialId };
  } catch {
    return { supported: true, platformAvailable: false, enrolledCredentialId };
  }
}

export async function enrollDeviceFingerprint(
  uid: string,
  email: string,
  displayName: string
): Promise<{ ok: true; credentialId: string } | { ok: false; iframeBlocked: boolean; message: string }> {
  if (typeof window === 'undefined' || !('PublicKeyCredential' in window) || !navigator.credentials) {
    return {
      ok: false,
      iframeBlocked: false,
      message: 'This browser does not support WebAuthn phone fingerprint sensors.',
    };
  }

  try {
    const userIdBytes = new TextEncoder().encode(uid.slice(0, 64));
    const userBuffer = new ArrayBuffer(userIdBytes.length);
    new Uint8Array(userBuffer).set(userIdBytes);

    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge: randomBytes(32),
        rp: { name: 'Atlas ERP Field Attendance' },
        user: {
          id: new Uint8Array(userBuffer),
          name: email || uid,
          displayName: displayName || 'Field Rep',
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!cred) {
      return { ok: false, iframeBlocked: false, message: 'Fingerprint enrollment was cancelled.' };
    }

    const credentialId = toBase64Url(cred.rawId);
    saveStoredCredentialId(uid, credentialId);
    return { ok: true, credentialId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const iframeBlocked =
      msg.toLowerCase().includes('publickey-credentials') ||
      msg.toLowerCase().includes('permissions policy') ||
      msg.toLowerCase().includes('not enabled in this document');
    return {
      ok: false,
      iframeBlocked,
      message: iframeBlocked
        ? 'Embedded preview blocks fingerprint sensor; open installed PWA / direct tab on phone for true Fingerprint sensor.'
        : msg || 'Fingerprint verification could not complete.',
    };
  }
}

export async function verifyDeviceFingerprint(
  uid: string,
  email: string,
  displayName: string
): Promise<{
  verified: boolean;
  authMethod: 'webauthn_fingerprint' | 'gps_verified';
  credentialId?: string;
  note?: string;
}> {
  let credId = getStoredCredentialId(uid);

  if (!credId) {
    const enrolled = await enrollDeviceFingerprint(uid, email, displayName);
    if (enrolled.ok) {
      return {
        verified: true,
        authMethod: 'webauthn_fingerprint',
        credentialId: enrolled.credentialId,
      };
    }
    if (enrolled.iframeBlocked) {
      return {
        verified: true,
        authMethod: 'gps_verified',
        note: enrolled.message,
      };
    }
    return {
      verified: false,
      authMethod: 'gps_verified',
      note: enrolled.message,
    };
  }

  try {
    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        allowCredentials: [
          {
            type: 'public-key',
            id: fromBase64Url(credId),
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return {
        verified: false,
        authMethod: 'gps_verified',
        note: 'Fingerprint prompt cancelled.',
      };
    }

    credId = toBase64Url(assertion.rawId);
    return {
      verified: true,
      authMethod: 'webauthn_fingerprint',
      credentialId: credId,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const iframeBlocked =
      msg.toLowerCase().includes('publickey-credentials') ||
      msg.toLowerCase().includes('permissions policy') ||
      msg.toLowerCase().includes('not enabled in this document');
    if (iframeBlocked) {
      return {
        verified: true,
        authMethod: 'gps_verified',
        note: 'Iframe preview permissions blocked WebAuthn; recorded with live GPS verification.',
      };
    }
    return {
      verified: false,
      authMethod: 'gps_verified',
      note: msg || 'Fingerprint check failed. Try enrolling fingerprint again.',
    };
  }
}

export function captureCurrentPosition(): Promise<{
  lat: number;
  lng: number;
  accuracyMeters: number;
  speedKmh?: number;
}> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('GPS Geolocation is not supported on this device/browser.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const speedMs = pos.coords.speed;
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: Math.round(pos.coords.accuracy || 15),
          speedKmh: typeof speedMs === 'number' && speedMs >= 0 ? Number((speedMs * 3.6).toFixed(1)) : undefined,
        });
      },
      (err) => {
        reject(new Error(err.message || 'Location permission denied. Enable GPS to mark field attendance.'));
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 10000,
      }
    );
  });
}
