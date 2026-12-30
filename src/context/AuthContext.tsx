import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { isBootstrapAdminEmail, UserProfile, UserRole } from '../types/erp';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  clearActiveOfflineSession,
  isLikelyOfflineError,
  listOfflineGoogleAccounts,
  listOfflineStaffUsernames,
  loadActiveOfflineSession,
  loadOfflineProfile,
  OfflineGoogleAccountSummary,
  removeOfflineGooglePin,
  saveActiveOfflineSession,
  saveOfflineGoogleAccount,
  saveOfflineProfile,
  saveOfflineStaffVerifier,
  setOfflineGooglePin,
  verifyOfflineGooglePin,
  verifyOfflineStaffLogin,
} from '../lib/offlineQueue';
import {
  getMemoryStaffToken,
  setFirebaseTokenProvider,
  setMemoryStaffToken,
  StaffCredentialView,
  staffUsernameLogin,
} from '../lib/serverAuthClient';

export type AuthMode = 'google' | 'staff' | 'offline_admin' | null;

export interface OfflineStaffHint {
  username: string;
  displayName: string;
  role: UserRole;
}

interface AuthContextValue {
  authReady: boolean;
  authMode: AuthMode;
  isOnline: boolean;
  isOfflineSession: boolean;
  offlineAdminEmail: string | null;
  firebaseUser: User | null;
  staffSession: StaffCredentialView | null;
  profile: UserProfile | null;
  effectiveRole: UserRole;
  simulatedRole: UserRole | null;
  setSimulatedRole: (role: UserRole | null) => void;
  authError: string | null;
  signingIn: boolean;
  offlineGoogleAccounts: OfflineGoogleAccountSummary[];
  offlineStaffUsernames: OfflineStaffHint[];
  signInWithGoogle: () => Promise<void>;
  signInWithUsername: (username: string, password: string) => Promise<void>;
  signInAdminOffline: (email: string, pin: string) => Promise<void>;
  verifyPendingStaffOnline: (password: string) => Promise<void>;
  configureOfflineAdminPin: (pin: string) => Promise<void>;
  clearOfflineAdminPin: () => Promise<void>;
  refreshOfflineVaultAccounts: () => Promise<void>;
  retryProvisioning: () => Promise<void>;
  forceAuthReady: () => void;
  logout: () => Promise<void>;
  updateOwnProfile: (updates: { displayName: string; department: string; jobTitle: string }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const inFlightProvisions = new Map<string, Promise<void>>();

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function ensureUserProvisionedOnce(user: User): Promise<void> {
  const existing = inFlightProvisions.get(user.uid);
  if (existing) return existing;
  const promise = ensureUserProvisioned(user).finally(() => {
    inFlightProvisions.delete(user.uid);
  });
  inFlightProvisions.set(user.uid, promise);
  return promise;
}

async function ensureUserProvisioned(user: User): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }
  const userRef = doc(db, 'users', user.uid);
  let snap;
  try {
    try {
      snap = await withTimeout(
        getDoc(userRef),
        12000,
        'Firestore profile lookup'
      );
    } catch (lookupErr) {
      if (isLikelyOfflineError(lookupErr)) {
        console.warn('Firestore profile lookup skipped due to slow/offline network:', lookupErr);
        return;
      }
      const msg = lookupErr instanceof Error ? lookupErr.message.toLowerCase() : String(lookupErr).toLowerCase();
      if (msg.includes('permission')) {
        await user.getIdToken(true);
        snap = await withTimeout(
          getDocFromServer(userRef),
          12000,
          'Firestore profile lookup'
        );
      } else {
        throw lookupErr;
      }
    }
  } catch (error) {
    if (isLikelyOfflineError(error)) {
      console.warn('Firestore profile lookup skipped due to slow/offline network:', error);
      return;
    }
    handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
  }

  const email = (user.email || '').trim().toLowerCase();
  const isBootstrap = isBootstrapAdminEmail(email);
  const displayName = ((user.displayName || '').trim() || email.split('@')[0] || 'Staff Member').slice(0, 100);

  if (snap.exists()) {
    const existingData = snap.data() as Partial<UserProfile>;
    if (isBootstrap && (existingData.role !== 'admin' || existingData.status !== 'active')) {
      try {
        await updateDoc(userRef, {
          role: 'admin',
          status: 'active',
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        if (!isLikelyOfflineError(error)) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
        }
      }
    }
  } else {
    let assignedRole: UserRole = isBootstrap ? 'admin' : 'employee';
    let department = isBootstrap ? 'Executive' : 'Operations';
    let jobTitle = isBootstrap ? 'System Administrator' : 'Operations Associate';
    let inviteId: string | undefined;
    let inviteAllowedModules: unknown[] | undefined;
    let inviteCcvPermissions: unknown[] | undefined;

    if (!isBootstrap && email) {
      try {
        const inviteQuery = query(
          collection(db, 'roleInvites'),
          where('email', '==', email),
          limit(5)
        );
        const inviteSnap = await getDocs(inviteQuery);
        const pendingDoc = inviteSnap.docs.find((d) => d.data().status === 'pending');
        if (pendingDoc) {
          const inviteData = pendingDoc.data();
          assignedRole = (inviteData.assignedRole as UserRole) || 'employee';
          department = String(inviteData.department || 'Operations').slice(0, 60);
          jobTitle = String(inviteData.jobTitle || 'Specialist').slice(0, 80);
          inviteId = pendingDoc.id;
          if (Array.isArray(inviteData.allowedModules)) {
            inviteAllowedModules = inviteData.allowedModules;
          }
          if (Array.isArray(inviteData.ccvPermissions)) {
            inviteCcvPermissions = inviteData.ccvPermissions;
          }
        }
      } catch (error) {
        console.warn('Role invite lookup skipped:', error);
      }
    }

    const profilePayload: Record<string, unknown> = {
      uid: user.uid,
      displayName,
      role: assignedRole,
      department,
      jobTitle,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const avatarUrlClean = (user.photoURL || '').trim().slice(0, 500);
    if (avatarUrlClean.length > 0) {
      profilePayload.avatarUrl = avatarUrlClean;
    }
    if (inviteId) {
      profilePayload.inviteId = inviteId;
    }
    if (inviteAllowedModules !== undefined) {
      profilePayload.allowedModules = inviteAllowedModules;
    }
    if (inviteCcvPermissions !== undefined) {
      profilePayload.ccvPermissions = inviteCcvPermissions;
    }

    try {
      await setDoc(userRef, profilePayload);
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message.toLowerCase() : String(firstErr).toLowerCase();
      if (msg.includes('permission')) {
        try {
          await user.getIdToken(true);
          const recheck = await withTimeout(
            getDocFromServer(userRef),
            8000,
            'Firestore profile recheck'
          );
          if (!recheck.exists()) {
            await setDoc(userRef, profilePayload);
          }
        } catch (retryErr) {
          handleFirestoreError(retryErr, OperationType.CREATE, `users/${user.uid}`);
        }
      } else {
        handleFirestoreError(firstErr, OperationType.CREATE, `users/${user.uid}`);
      }
    }

    if (inviteId) {
      try {
        await updateDoc(doc(db, 'roleInvites', inviteId), {
          status: 'accepted',
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `roleInvites/${inviteId}`);
      }
    }
  }

  // Ensure isolated private contact doc exists for owner & admin (non-blocking metadata)
  if (email) {
    const privateRef = doc(db, 'users', user.uid, 'private', 'contact');
    let privSnap;
    try {
      privSnap = await withTimeout(
        getDoc(privateRef),
        12000,
        'Firestore private contact lookup'
      );
    } catch (getErr) {
      if (isLikelyOfflineError(getErr)) {
        console.warn('Private contact lookup skipped (offline/timeout):', getErr);
        return;
      }
      handleFirestoreError(getErr, OperationType.GET, `users/${user.uid}/private/contact`);
    }

    if (!privSnap.exists()) {
      try {
        await withTimeout(
          setDoc(privateRef, {
            uid: user.uid,
            email: email.slice(0, 160),
            updatedAt: serverTimestamp(),
          }),
          12000,
          'Firestore private contact write'
        );
      } catch (writeErr) {
        if (isLikelyOfflineError(writeErr)) {
          console.warn('Private contact write skipped (offline/timeout):', writeErr);
          return;
        }
        handleFirestoreError(writeErr, OperationType.WRITE, `users/${user.uid}/private/contact`);
      }
    }
  }
}

function buildStaffProfile(user: StaffCredentialView): UserProfile {
  return {
    uid: user.id,
    displayName: user.displayName,
    role: user.role,
    department: user.department,
    jobTitle: user.jobTitle,
    status: user.status,
    allowedModules:
      Array.isArray(user.allowedModules) && user.allowedModules.length > 0
        ? user.allowedModules
        : undefined,
    ccvPermissions:
      Array.isArray(user.ccvPermissions) && user.ccvPermissions.length > 0
        ? user.ccvPermissions
        : undefined,
  };
}

function isNativeCapacitorRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(
      (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
    )
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const initialOfflineSession = React.useMemo(() => {
    const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
    if (!offlineNow && !isNativeCapacitorRuntime()) return null;
    return loadActiveOfflineSession();
  }, []);
  const [authReady, setAuthReady] = useState<boolean>(() => {
    const offlineNow = typeof navigator !== 'undefined' && !navigator.onLine;
    return offlineNow || Boolean(initialOfflineSession);
  });
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [staffSession, setStaffSession] = useState<StaffCredentialView | null>(() =>
    initialOfflineSession?.mode === 'staff' ? initialOfflineSession.staffView : null
  );
  const [offlineAdminEmail, setOfflineAdminEmail] = useState<string | null>(() =>
    initialOfflineSession?.mode === 'offline_admin' ? initialOfflineSession.email : null
  );
  const [profile, setProfile] = useState<UserProfile | null>(() =>
    initialOfflineSession?.profile || null
  );
  const [simulatedRole, setSimulatedRole] = useState<UserRole | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [sessionNonce, setSessionNonce] = useState(0);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineGoogleAccounts, setOfflineGoogleAccounts] = useState<OfflineGoogleAccountSummary[]>([]);
  const [offlineStaffUsernames, setOfflineStaffUsernames] = useState<OfflineStaffHint[]>([]);

  // Holds { username, password } only in volatile RAM if user signed in offline during this tab lifetime
  const pendingStaffOnlineCredsRef = useRef<{ username: string; password: string } | null>(null);

  const refreshOfflineVaultAccounts = useCallback(async () => {
    const [googleAccts, staffList] = await Promise.all([
      listOfflineGoogleAccounts(),
      listOfflineStaffUsernames(),
    ]);
    setOfflineGoogleAccounts(googleAccts);
    setOfflineStaffUsernames(staffList);
  }, []);

  useEffect(() => {
    void refreshOfflineVaultAccounts();
  }, [refreshOfflineVaultAccounts]);

  useEffect(() => {
    setFirebaseTokenProvider(async () => {
      if (auth.currentUser) {
        try {
          return await auth.currentUser.getIdToken();
        } catch {
          return null;
        }
      }
      return null;
    });
    return () => {
      setFirebaseTokenProvider(null);
    };
  }, []);

  const exchangePendingStaffOnline = useCallback(async () => {
    const creds = pendingStaffOnlineCredsRef.current;
    if (!creds || getMemoryStaffToken() || auth.currentUser) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      const { token, user } = await staffUsernameLogin(creds.username, creds.password);
      pendingStaffOnlineCredsRef.current = null;
      setMemoryStaffToken(token);
      setStaffSession(user);
      const staffProfile = buildStaffProfile(user);
      setProfile(staffProfile);
      saveActiveOfflineSession({
        mode: 'staff',
        profile: staffProfile,
        staffView: user,
        signedInAt: new Date().toISOString(),
      });
      await saveOfflineStaffVerifier(user, staffProfile, creds.password);
      void saveOfflineProfile(staffProfile);
      void refreshOfflineVaultAccounts();
    } catch {
      // Keep offline session active if server is still unreachable
    }
  }, [refreshOfflineVaultAccounts]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void exchangePendingStaffOnline();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [exchangePendingStaffOnline]);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    let activeRun = 0;

    const persistGoogleOfflineAccount = async (user: User, nextProfile: UserProfile) => {
      if (!user.email) return;
      await saveOfflineGoogleAccount(user.uid, user.email, nextProfile);
      void refreshOfflineVaultAccounts();
    };

    // Safety fallback: never stay stuck on "Initializing secure session..." when offline (especially in APK WebView)
    const restoreOfflineIfIdle = () => {
      if (getMemoryStaffToken() || auth.currentUser) {
        setAuthReady(true);
        return;
      }
      const activeOffline = loadActiveOfflineSession();
      if (activeOffline && activeOffline.profile.status === 'active') {
        if (activeOffline.mode === 'staff') {
          setStaffSession(activeOffline.staffView);
          setOfflineAdminEmail(null);
          setProfile(activeOffline.profile);
          setSimulatedRole(null);
        } else if (activeOffline.mode === 'offline_admin') {
          setStaffSession(null);
          setOfflineAdminEmail(activeOffline.email);
          setProfile(activeOffline.profile);
          setSimulatedRole(null);
        }
      }
      setAuthReady(true);
    };

    const offlineBootTimer = window.setTimeout(() => {
      restoreOfflineIfIdle();
    }, 1200);

    const attachUserSession = async (user: User) => {
      window.clearTimeout(offlineBootTimer);
      const runId = ++activeRun;
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }
      setAuthError(null);

      const attachSafetyTimer = window.setTimeout(() => {
        if (runId === activeRun) {
          setAuthReady(true);
        }
      }, 1500);

      if (!user.emailVerified) {
        setAuthError('A verified Google account is required for Administrator login.');
        try {
          await signOut(auth);
        } catch {
          // ignore offline signOut errors
        }
        window.clearTimeout(attachSafetyTimer);
        setFirebaseUser(null);
        if (!getMemoryStaffToken()) {
          setProfile(null);
        }
        setAuthReady(true);
        return;
      }

      // Google login supersedes any staff or offline_admin session
      pendingStaffOnlineCredsRef.current = null;
      setMemoryStaffToken(null);
      setStaffSession(null);
      setOfflineAdminEmail(null);
      setFirebaseUser(user);

      const isCurrentlyOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      const cachedProfile = await loadOfflineProfile(user.uid).catch(() => null);
      if (runId !== activeRun) {
        window.clearTimeout(attachSafetyTimer);
        return;
      }
      if (cachedProfile) {
        setProfile(cachedProfile);
        void persistGoogleOfflineAccount(user, cachedProfile).catch(() => {});
      }
      if (isCurrentlyOffline) {
        window.clearTimeout(attachSafetyTimer);
        setAuthReady(true);
        return;
      }

      try {
        await ensureUserProvisionedOnce(user);
        if (runId !== activeRun) {
          window.clearTimeout(attachSafetyTimer);
          return;
        }
        const userRef = doc(db, 'users', user.uid);
        unsubProfile = onSnapshot(
          userRef,
          (snapshot) => {
            window.clearTimeout(attachSafetyTimer);
            if (snapshot.exists()) {
              const nextProfile = snapshot.data() as UserProfile;
              setAuthError(null);
              setProfile(nextProfile);
              void saveOfflineProfile(nextProfile).catch(() => {});
              void persistGoogleOfflineAccount(user, nextProfile).catch(() => {});
            } else if (!cachedProfile) {
              setAuthError(
                `Signed in as ${user.email || 'Google user'}, but your profile record was not found in the database. Click "Retry Profile Setup" to finish signing in.`
              );
            }
            setAuthReady(true);
          },
          (error) => {
            window.clearTimeout(attachSafetyTimer);
            if (isLikelyOfflineError(error) && cachedProfile) {
              setProfile(cachedProfile);
              setAuthReady(true);
              return;
            }
            console.error('Firestore profile listener error:', error);
            const rawMsg = error instanceof Error ? error.message : String(error);
            setAuthError(
              `Profile sync failed (${rawMsg}). Check internet/database access and click "Retry Profile Setup".`
            );
            setAuthReady(true);
          }
        );
      } catch (err) {
        window.clearTimeout(attachSafetyTimer);
        if (runId !== activeRun) return;
        if (cachedProfile && isLikelyOfflineError(err)) {
          setProfile(cachedProfile);
          setAuthReady(true);
          return;
        }
        setAuthError(err instanceof Error ? err.message : 'Failed to initialize staff profile.');
        setAuthReady(true);
      }
    };

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      window.clearTimeout(offlineBootTimer);
      if (!user) {
        activeRun++;
        if (unsubProfile) {
          unsubProfile();
          unsubProfile = null;
        }
        setAuthError(null);
        setFirebaseUser(null);

        // Preserve active in-memory staff session, or restore unlocked offline session across reloads
        if (!getMemoryStaffToken()) {
          const activeOffline = loadActiveOfflineSession();
          if (activeOffline && activeOffline.profile.status === 'active') {
            if (activeOffline.mode === 'staff') {
              setStaffSession(activeOffline.staffView);
              setOfflineAdminEmail(null);
              setProfile(activeOffline.profile);
              setSimulatedRole(null);
              setAuthReady(true);
              return;
            }
            if (activeOffline.mode === 'offline_admin') {
              setStaffSession(null);
              setOfflineAdminEmail(activeOffline.email);
              setProfile(activeOffline.profile);
              setSimulatedRole(null);
              setAuthReady(true);
              return;
            }
          }
          setStaffSession(null);
          setOfflineAdminEmail(null);
          setProfile(null);
          setSimulatedRole(null);
        }
        setAuthReady(true);
        return;
      }
      await attachUserSession(user);
    });

    return () => {
      window.clearTimeout(offlineBootTimer);
      activeRun++;
      unsubAuth();
      if (unsubProfile) unsubProfile();
    };
  }, [sessionNonce, refreshOfflineVaultAccounts]);

  const signInWithGoogle = async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setAuthError('Internet is offline. Use Offline Admin PIN unlock below (if configured) or Staff Username login.');
      return;
    }
    setSigningIn(true);
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (!cred.user) {
        setAuthError('Google Sign-In did not return an account. Please try again.');
        return;
      }
      if (!cred.user.emailVerified) {
        setAuthError('A verified Google account is required for Administrator login.');
        await signOut(auth);
        return;
      }
      await ensureUserProvisionedOnce(cred.user);
      const userRef = doc(db, 'users', cred.user.uid);
      let snap;
      try {
        snap = await withTimeout(
          getDocFromServer(userRef),
          12000,
          'Firestore profile fetch'
        );
      } catch (serverErr) {
        if (isLikelyOfflineError(serverErr)) {
          snap = await getDoc(userRef);
        } else {
          throw serverErr;
        }
      }
      if (snap.exists()) {
        const nextProfile = snap.data() as UserProfile;
        setAuthError(null);
        setOfflineAdminEmail(null);
        setProfile(nextProfile);
        void saveOfflineProfile(nextProfile);
        if (cred.user.email) {
          await saveOfflineGoogleAccount(cred.user.uid, cred.user.email, nextProfile);
          void refreshOfflineVaultAccounts();
        }
      } else {
        setAuthError(
          `Google account (${cred.user.email || cred.user.uid}) signed in, but no ERP profile document exists yet. Click "Retry Profile Setup" below.`
        );
      }
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code || '')
          : '';
      const rawMsg = error instanceof Error ? error.message : String(error || 'Google Sign-In failed.');
      let friendly = rawMsg;
      if (code === 'auth/popup-closed-by-user' || rawMsg.includes('popup-closed-by-user')) {
        friendly =
          'Google Sign-In popup closed before login completed. Please try again, or open the app in a new browser tab if popups close inside the preview frame.';
      } else if (code === 'auth/cancelled-popup-request' || rawMsg.includes('cancelled-popup-request')) {
        friendly = 'Previous Google Sign-In popup was cancelled. Click "Admin Sign in with Google" once and wait for the popup.';
      } else if (code === 'auth/popup-blocked' || rawMsg.includes('popup-blocked')) {
        friendly = 'Browser blocked the Google Sign-In popup. Allow popups for this site or open the app in a new tab.';
      } else if (code === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        friendly = `Yeh domain (${host}) Firebase Authorized Domains mein add nahi hai. Neeche diye gaye steps se domain copy karke Firebase Console → Authentication → Settings → Authorized domains mein add karein, phir dobara Sign In karein.`;
      } else {
        try {
          const parsed = JSON.parse(rawMsg) as { error?: string; operationType?: string; path?: string };
          if (parsed && typeof parsed.error === 'string') {
            friendly = `Database error (${parsed.operationType || 'AUTH'} on ${parsed.path || 'users'}): ${parsed.error}`;
          }
        } catch {
          // keep rawMsg
        }
      }
      setAuthError(friendly);
    } finally {
      setSigningIn(false);
    }
  };

  const retryProvisioning = async () => {
    const activeUser = auth.currentUser;
    if (!activeUser) return;
    setSigningIn(true);
    setAuthError(null);
    try {
      await activeUser.getIdToken(true);
      await ensureUserProvisionedOnce(activeUser);
      const userRef = doc(db, 'users', activeUser.uid);
      const snap = await getDocFromServer(userRef).catch(() => getDoc(userRef));
      if (snap.exists()) {
        const nextProfile = snap.data() as UserProfile;
        setProfile(nextProfile);
        void saveOfflineProfile(nextProfile);
        if (activeUser.email) {
          await saveOfflineGoogleAccount(activeUser.uid, activeUser.email, nextProfile);
          void refreshOfflineVaultAccounts();
        }
      }
      setSessionNonce((prev) => prev + 1);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to initialize staff profile.';
      setAuthError(msg);
    } finally {
      setSigningIn(false);
    }
  };

  const activateStaffState = async (
    user: StaffCredentialView,
    staffProfile: UserProfile,
    token: string | null
  ) => {
    if (auth.currentUser) {
      await signOut(auth);
    }
    setOfflineAdminEmail(null);
    setMemoryStaffToken(token);
    setStaffSession(user);
    setSimulatedRole(null);
    setProfile(staffProfile);
    saveActiveOfflineSession({
      mode: 'staff',
      profile: staffProfile,
      staffView: user,
      signedInAt: new Date().toISOString(),
    });
    void saveOfflineProfile(staffProfile);
  };

  const verifyOfflineStaffAndActivate = async (cleanUsername: string, password: string) => {
    const res = await verifyOfflineStaffLogin(cleanUsername, password);
    if (!res.ok) {
      if (res.reason === 'not_found') {
        throw new Error(
          `No offline login saved for "${cleanUsername}" on this device yet. First sign in once with internet enabled.`
        );
      }
      if (res.reason === 'suspended') {
        throw new Error('This staff account is suspended.');
      }
      throw new Error('Invalid password for offline login.');
    }
    pendingStaffOnlineCredsRef.current = { username: cleanUsername, password };
    await activateStaffState(res.staffView, res.profile, null);
  };

  const signInWithUsername = async (username: string, password: string) => {
    const cleanUsername = username.trim().toLowerCase();
    setSigningIn(true);
    setAuthError(null);
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await verifyOfflineStaffAndActivate(cleanUsername, password);
        return;
      }

      try {
        const { token, user } = await staffUsernameLogin(cleanUsername, password);
        pendingStaffOnlineCredsRef.current = null;
        const staffProfile = buildStaffProfile(user);
        await saveOfflineStaffVerifier(user, staffProfile, password);
        void refreshOfflineVaultAccounts();
        await activateStaffState(user, staffProfile, token);
      } catch (onlineErr) {
        if (isLikelyOfflineError(onlineErr)) {
          await verifyOfflineStaffAndActivate(cleanUsername, password);
          return;
        }
        throw onlineErr;
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Invalid username or password.';
      setAuthError(msg);
      throw error;
    } finally {
      setSigningIn(false);
    }
  };

  const verifyPendingStaffOnline = async (password: string) => {
    if (!staffSession) return;
    await signInWithUsername(staffSession.username, password);
  };

  const signInAdminOffline = async (email: string, pin: string) => {
    const cleanEmail = email.trim().toLowerCase();
    setSigningIn(true);
    setAuthError(null);
    try {
      const res = await verifyOfflineGooglePin(cleanEmail, pin);
      if (!res.ok) {
        if (res.reason === 'not_found') {
          throw new Error('This Google account has not signed in on this device yet.');
        }
        if (res.reason === 'no_pin') {
          throw new Error('Offline Admin PIN is not set for this account yet. Sign in online first and set Offline PIN.');
        }
        if (res.reason === 'suspended') {
          throw new Error('This account is suspended.');
        }
        throw new Error('Invalid Offline Admin PIN.');
      }

      if (auth.currentUser) {
        await signOut(auth);
      }
      pendingStaffOnlineCredsRef.current = null;
      setMemoryStaffToken(null);
      setStaffSession(null);
      setSimulatedRole(null);
      setOfflineAdminEmail(res.email);
      setProfile(res.profile);
      saveActiveOfflineSession({
        mode: 'offline_admin',
        profile: res.profile,
        email: res.email,
        signedInAt: new Date().toISOString(),
      });
      void saveOfflineProfile(res.profile);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Offline Admin unlock failed.';
      setAuthError(msg);
      throw error;
    } finally {
      setSigningIn(false);
    }
  };

  const configureOfflineAdminPin = async (pin: string) => {
    if (!firebaseUser || !firebaseUser.email || !profile) {
      throw new Error('Sign in online with your Google account first to configure an Offline PIN.');
    }
    await setOfflineGooglePin(
      {
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        profile,
      },
      pin
    );
    await refreshOfflineVaultAccounts();
  };

  const clearOfflineAdminPin = async () => {
    const email = firebaseUser?.email || offlineAdminEmail;
    if (!email) return;
    await removeOfflineGooglePin(email);
    await refreshOfflineVaultAccounts();
  };

  const logout = async () => {
    pendingStaffOnlineCredsRef.current = null;
    clearActiveOfflineSession();
    setMemoryStaffToken(null);
    setStaffSession(null);
    setOfflineAdminEmail(null);
    setSimulatedRole(null);
    setAuthError(null);
    if (auth.currentUser) {
      await signOut(auth);
    }
    setFirebaseUser(null);
    setProfile(null);
  };

  const updateOwnProfile = async (updates: {
    displayName: string;
    department: string;
    jobTitle: string;
  }) => {
    if (!firebaseUser || !profile) return;
    const path = `users/${firebaseUser.uid}`;
    try {
      await updateDoc(doc(db, 'users', firebaseUser.uid), {
        displayName: updates.displayName.trim().slice(0, 100) || profile.displayName,
        department: updates.department.trim().slice(0, 60) || profile.department,
        jobTitle: updates.jobTitle.trim().slice(0, 80) || profile.jobTitle,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  const actualRole: UserRole = profile?.role ?? 'employee';
  const effectiveRole: UserRole =
    actualRole === 'admin' && simulatedRole ? simulatedRole : actualRole;

  const authMode: AuthMode = firebaseUser
    ? 'google'
    : staffSession
    ? 'staff'
    : offlineAdminEmail && profile
    ? 'offline_admin'
    : null;

  const isOfflineSession =
    authMode === 'offline_admin' || (authMode === 'staff' && !getMemoryStaffToken());

  return (
    <AuthContext.Provider
      value={{
        authReady,
        authMode,
        isOnline,
        isOfflineSession,
        offlineAdminEmail,
        firebaseUser,
        staffSession,
        profile,
        effectiveRole,
        simulatedRole,
        setSimulatedRole,
        authError,
        signingIn,
        offlineGoogleAccounts,
        offlineStaffUsernames,
        signInWithGoogle,
        signInWithUsername,
        signInAdminOffline,
        verifyPendingStaffOnline,
        configureOfflineAdminPin,
        clearOfflineAdminPin,
        refreshOfflineVaultAccounts,
        retryProvisioning,
        forceAuthReady: () => setAuthReady(true),
        logout,
        updateOwnProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
