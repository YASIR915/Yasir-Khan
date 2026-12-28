import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Lock,
  ArrowRight,
  AlertCircle,
  KeyRound,
  Eye,
  EyeOff,
  Wifi,
  WifiOff,
  UserCheck,
  Copy,
  Check,
  ExternalLink,
  Globe,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { firebaseProjectId, getFirebaseAuthorizedDomainsUrl } from '../lib/firebase';
import {
  checkServerLink,
  fetchPublicBranding,
  ServerLinkCheckResult,
} from '../lib/serverAuthClient';
import {
  APP_BUILD_DATE,
  APP_BUILD_NUMBER,
  APP_REVISION_LABEL,
  resolveBrandIdentity,
} from '../lib/version';

export function LoginScreen() {
  const {
    isOnline,
    firebaseUser,
    offlineGoogleAccounts,
    offlineStaffUsernames,
    signInWithGoogle,
    signInWithUsername,
    signInAdminOffline,
    retryProvisioning,
    logout,
    signingIn,
    authError,
  } = useAuth();
  const defaultBrand = resolveBrandIdentity();
  const [erpName, setErpName] = useState(defaultBrand.softwareName);
  const [companyName, setCompanyName] = useState(defaultBrand.companyName);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const pinReadyAdmins = offlineGoogleAccounts.filter((a) => a.hasPin);
  const [showOfflineAdminForm, setShowOfflineAdminForm] = useState(false);
  const [selectedAdminEmail, setSelectedAdminEmail] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [showAdminPin, setShowAdminPin] = useState(false);
  const [checkingLink, setCheckingLink] = useState(false);
  const [linkResult, setLinkResult] = useState<ServerLinkCheckResult | null>(null);
  const [showDomainHelper, setShowDomainHelper] = useState(false);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const currentHostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const authorizedDomainsUrl = getFirebaseAuthorizedDomainsUrl();
  const isUnauthorizedDomainError = Boolean(
    authError &&
      /unauthorized-domain|authorized domains|not authorized/i.test(authError)
  );

  const handleCopyHostname = async () => {
    if (!currentHostname) return;
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(currentHostname);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = currentHostname;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedDomain(true);
      window.setTimeout(() => setCopiedDomain(false), 2000);
    }
  };

  const handleCheckServerLink = async () => {
    setCheckingLink(true);
    try {
      const res = await checkServerLink();
      setLinkResult(res);
    } finally {
      setCheckingLink(false);
    }
  };

  useEffect(() => {
    fetchPublicBranding().then((b) => {
      const resolved = resolveBrandIdentity({ erpName: b.erpName, companyName: b.companyName });
      setErpName(resolved.softwareName);
      setCompanyName(resolved.companyName);
      if (typeof document !== 'undefined') {
        document.title = resolved.headerTitle;
      }
    });
  }, []);

  useEffect(() => {
    if (pinReadyAdmins.length > 0 && !selectedAdminEmail) {
      setSelectedAdminEmail(pinReadyAdmins[0].email);
    }
  }, [pinReadyAdmins, selectedAdminEmail]);

  const handleUsernameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    try {
      await signInWithUsername(username.trim(), password);
    } catch {
      // Error surfaced via authError
    }
  };

  const handleOfflineAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmail = selectedAdminEmail || pinReadyAdmins[0]?.email || '';
    if (!targetEmail || !adminPin.trim()) return;
    try {
      await signInAdminOffline(targetEmail, adminPin);
    } catch {
      // Error surfaced via authError
    }
  };

  const offlinePanelVisible = !isOnline || showOfflineAdminForm;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-between">
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto px-6 py-3 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
              {erpName} ({APP_REVISION_LABEL})
            </div>
            <div className="text-xs font-medium text-slate-500 truncate">
              {companyName}
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <div
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                isOnline
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : 'bg-amber-50 text-amber-900 border-amber-300'
              }`}
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span>{isOnline ? 'Online' : 'Offline Mode'}</span>
            </div>
            <div className="text-right text-[11px] font-mono text-slate-500 whitespace-nowrap">
              Build #{APP_BUILD_NUMBER} · {APP_BUILD_DATE}
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center px-4 py-8">
        {!isOnline && (
          <div className="max-w-4xl w-full mb-5 p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-3 text-xs text-amber-950">
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Offline Login Active:</span> Internet band hone ke bawajood aap apnay saved Staff Username/Password ya Offline Admin PIN se login kar sakte hain. Sab invoices aur cash entries automatically sync queue me save hongi.
            </div>
          </div>
        )}

        {authError && (
          <div className="max-w-4xl w-full mb-5 p-3.5 rounded-xl bg-red-50 border border-red-200 flex flex-col gap-2.5 text-xs text-red-800">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span className="break-words">{authError}</span>
            </div>
            {isUnauthorizedDomainError && currentHostname && (
              <div className="p-3 rounded-lg bg-white border border-red-200 text-slate-800 space-y-2.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <Globe className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                  <span>Firebase Authorized Domain Add Karein</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <code className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-mono text-slate-900 break-all">
                    {currentHostname}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyHostname}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold shrink-0"
                  >
                    {copiedDomain ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Domain</span>
                      </>
                    )}
                  </button>
                  <a
                    href={authorizedDomainsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Firebase Console</span>
                  </a>
                </div>
                <ol className="list-decimal list-inside space-y-0.5 text-[11px] text-slate-600">
                  <li>Upar se <strong>Copy Domain</strong> button dabain (bina <code className="font-mono">https://</code> ke).</li>
                  <li><strong>Open Firebase Console</strong> kholein{firebaseProjectId ? ` (project: ${firebaseProjectId})` : ''} → Authentication → Settings → <strong>Authorized domains</strong>.</li>
                  <li><strong>Add domain</strong> par click karein, paste karke Save karein, phir dobara <strong>Admin Sign in with Google</strong> dabain.</li>
                </ol>
              </div>
            )}
            {firebaseUser && (
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={logout}
                  disabled={signingIn}
                  className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-red-200 text-red-800 font-medium rounded-md disabled:opacity-60"
                >
                  Sign Out
                </button>
                <button
                  type="button"
                  onClick={retryProvisioning}
                  disabled={signingIn}
                  className="px-3 py-1.5 bg-red-700 hover:bg-red-800 text-white font-medium rounded-md disabled:opacity-60"
                >
                  {signingIn ? 'Retrying...' : 'Retry Profile Setup'}
                </button>
              </div>
            )}
          </div>
        )}

        {!authError && firebaseUser && (
          <div className="max-w-4xl w-full mb-5 p-3.5 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-900">
            <span className="break-words">
              Signed in with Google as <strong>{firebaseUser.email || firebaseUser.uid}</strong>. Completing profile setup...
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={logout}
                disabled={signingIn}
                className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-blue-200 text-blue-900 font-medium rounded-md disabled:opacity-60"
              >
                Sign Out
              </button>
              <button
                type="button"
                onClick={retryProvisioning}
                disabled={signingIn}
                className="px-3 py-1.5 bg-blue-700 hover:bg-blue-800 text-white font-medium rounded-md disabled:opacity-60"
              >
                {signingIn ? 'Retrying...' : 'Retry Profile Setup'}
              </button>
            </div>
          </div>
        )}

        <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Primary Staff Username & Password Login (Online + Offline) */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-7 sm:p-8 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-3 mb-5">
                <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h1 className="text-xl font-bold tracking-tight text-slate-900">
                    Sign in to {erpName}
                  </h1>
                  <p className="text-xs text-slate-500">
                    Manager &amp; MR / Field Booker Username &amp; Password Login
                  </p>
                </div>
              </div>

              {offlineStaffUsernames.length > 0 && (
                <div className="mb-4 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-[11px] font-semibold text-slate-600 mb-2 flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Offline-Ready Staff Logins Saved on This Device:</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {offlineStaffUsernames.map((st) => (
                      <button
                        key={st.username}
                        type="button"
                        onClick={() => setUsername(st.username)}
                        className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors ${
                          username.trim().toLowerCase() === st.username
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                        title={`${st.displayName} (${st.role})`}
                      >
                        {st.username}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={handleUsernameSubmit} className="space-y-4">
                <div>
                  <label htmlFor="erp-username" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Username
                  </label>
                  <input
                    id="erp-username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="e.g. abdul.rehman or rifaqat.mr"
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label htmlFor="erp-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="erp-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full px-3.5 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={signingIn}
                  className="w-full flex items-center justify-center gap-2 px-5 py-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  <span>
                    {signingIn
                      ? 'Verifying credentials...'
                      : isOnline
                      ? 'Sign In with Username'
                      : 'Sign In Offline with Username'}
                  </span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              </form>
            </div>

            <div className="mt-6 pt-5 border-t border-slate-200 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0" />
                <span>Pehli dafa online login ke baad offline login automatically enable ho jata hai</span>
              </span>
            </div>
          </section>

          {/* Right: Administrator Google Sign-In & Offline Admin PIN */}
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-7 sm:p-8 flex flex-col justify-between">
            <div>
              <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center mb-5">
                <Lock className="w-5 h-5" />
              </div>
              <h2 className="text-base font-bold text-slate-900 mb-2">
                Administrator Sign-In
              </h2>
              <p className="text-xs text-slate-600 leading-relaxed mb-5">
                Administrators sign in with Google when online, or unlock using their saved Offline Admin PIN when internet is unavailable.
              </p>

              <button
                type="button"
                onClick={signInWithGoogle}
                disabled={signingIn || !isOnline}
                className="w-full flex items-center justify-center gap-3 px-4 py-3 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed text-slate-900 text-sm font-semibold rounded-lg transition-colors"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="currentColor"
                    d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81Z"
                  />
                </svg>
                <span>
                  {signingIn
                    ? 'Verifying session...'
                    : isOnline
                    ? 'Admin Sign in with Google'
                    : 'Google Sign-In Requires Internet'}
                </span>
              </button>

              {isOnline && (
                <div className="mt-3 text-right">
                  <button
                    type="button"
                    onClick={() => setShowOfflineAdminForm((prev) => !prev)}
                    className="text-xs font-medium text-blue-700 hover:underline"
                  >
                    {showOfflineAdminForm ? 'Hide Offline Admin PIN' : 'Unlock with Offline Admin PIN'}
                  </button>
                </div>
              )}

              {offlinePanelVisible && (
                <div className="mt-5 pt-5 border-t border-slate-200">
                  <div className="text-xs font-bold text-slate-900 mb-2">
                    Offline Admin Unlock (PIN / Password)
                  </div>

                  {pinReadyAdmins.length > 0 ? (
                    <form onSubmit={handleOfflineAdminSubmit} className="space-y-3">
                      <div>
                        <label
                          htmlFor="offline-admin-account"
                          className="block text-[11px] font-medium text-slate-600 mb-1"
                        >
                          Saved Admin Account
                        </label>
                        {pinReadyAdmins.length === 1 ? (
                          <div className="px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800 truncate">
                            {pinReadyAdmins[0].email}
                          </div>
                        ) : (
                          <select
                            id="offline-admin-account"
                            value={selectedAdminEmail || pinReadyAdmins[0].email}
                            onChange={(e) => setSelectedAdminEmail(e.target.value)}
                            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                          >
                            {pinReadyAdmins.map((acct) => (
                              <option key={acct.email} value={acct.email}>
                                {acct.displayName} ({acct.email})
                              </option>
                            ))}
                          </select>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="offline-admin-pin"
                          className="block text-[11px] font-medium text-slate-600 mb-1"
                        >
                          Offline PIN / Password
                        </label>
                        <div className="relative">
                          <input
                            id="offline-admin-pin"
                            type={showAdminPin ? 'text' : 'password'}
                            required
                            value={adminPin}
                            onChange={(e) => setAdminPin(e.target.value)}
                            placeholder="Enter saved Offline PIN"
                            className="w-full px-3 py-2 pr-9 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                          />
                          <button
                            type="button"
                            onClick={() => setShowAdminPin((prev) => !prev)}
                            aria-label={showAdminPin ? 'Hide PIN' : 'Show PIN'}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                          >
                            {showAdminPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={signingIn || !adminPin.trim()}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>{signingIn ? 'Verifying PIN...' : 'Unlock Admin Offline'}</span>
                      </button>
                    </form>
                  ) : offlineGoogleAccounts.length > 0 ? (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-950 leading-relaxed">
                      Account <span className="font-mono font-semibold">{offlineGoogleAccounts[0].email}</span> saved hai, lekin <strong>Offline PIN</strong> abhi set nahi hua. Internet ke sath Admin Sign-In karke upar header me <strong>Offline PIN</strong> button se PIN set karein.
                    </div>
                  ) : (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600 leading-relaxed">
                      First time setup ke liye ek dafa online Google Sign-In karein, phir upar header se Offline Admin PIN set karke bina internet Admin login open kar sakeinge.
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-8 pt-5 border-t border-slate-200 space-y-2.5 text-xs text-slate-500">
              <div>· Sales Invoices blocked for non-admin accounts</div>
              <div>· Manager &amp; MR logins managed inside Team &amp; Access</div>
              <div className="pt-1 space-y-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <button
                    type="button"
                    onClick={handleCheckServerLink}
                    disabled={checkingLink}
                    className="text-xs font-semibold text-blue-700 hover:text-blue-800 underline disabled:opacity-60"
                  >
                    {checkingLink ? 'Checking server link...' : 'Check Server Link (APK Test)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDomainHelper((prev) => !prev)}
                    className="text-xs font-semibold text-slate-700 hover:text-slate-900 underline"
                  >
                    {showDomainHelper ? 'Hide Authorized Domain' : 'Authorized Domain Setup'}
                  </button>
                </div>
                {showDomainHelper && currentHostname && (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700 space-y-2">
                    <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                      <span>Current Hostname (Firebase Authorized Domains)</span>
                    </div>
                    <code className="block px-2.5 py-1.5 rounded-md bg-white border border-slate-200 font-mono text-[10px] text-slate-900 break-all">
                      {currentHostname}
                    </code>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleCopyHostname}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold"
                      >
                        {copiedDomain ? (
                          <>
                            <Check className="w-3 h-3" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy Domain</span>
                          </>
                        )}
                      </button>
                      <a
                        href={authorizedDomainsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Firebase Console</span>
                      </a>
                    </div>
                  </div>
                )}
                {linkResult && (
                  <div
                    className={`mt-2 px-3 py-2 rounded-lg border text-[11px] leading-relaxed ${
                      linkResult.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    <div className="font-semibold">
                      {linkResult.ok ? 'Server Linked OK' : 'Server Link Issue'}
                    </div>
                    <div className="mt-0.5">{linkResult.message}</div>
                    <div className="mt-1 font-mono text-[10px] opacity-80 break-all">
                      Target: {linkResult.targetUrl}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
