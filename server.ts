import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import nodemailer from 'nodemailer';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  APP_BUILD_DATE,
  APP_BUILD_NUMBER,
  APP_REVISION_LABEL,
  APP_SOFTWARE_NAME,
  APP_VERSION,
  VERSION_HISTORY,
  resolveBrandIdentity,
} from './src/lib/version.ts';
import {
  assertNoDuplicateLockedInvoices,
  formatCcvCopyBadge,
  formatCcvNumber,
  makeCcvLockDocId,
  serializeCcvChecklistState,
  validateCcvTransition,
} from './src/lib/ccvEngine.ts';
import {
  computeShiftDurationMinutes,
  computeWorkplaceCheckInStatus,
  evaluateWorkplaceGeofence,
  isValidLatLng,
  parseTimeToMinutes,
  type WorkplaceAttendanceRecord,
  type WorkplaceAttendanceStatus,
  type WorkplaceGeofenceZone,
  type WorkplaceZoneType,
} from './src/lib/workplaceGeofenceEngine.ts';
import { validateSalesmanSelection } from './src/lib/salesmanEngine.ts';
import type { InvoiceDiscountLineEntry, InvoiceDiscountPoolEntry } from './src/lib/discountPoolEngine.ts';
import {
  DEFAULT_CREDIT_POLICY,
  normalizePolicyKey,
  sanitizeCreditPolicy,
  type CreditPolicyConfig,
} from './src/lib/creditPolicyEngine.ts';
import {
  isAllowedAutoMailReportType,
  isValidEmail,
  stripHeaderCrlf,
  type AutoMailDateScope,
  type AutoMailFrequency,
  type AutoMailRecipientRule,
  type AutoMailRecipientType,
  type AutoMailReportType,
  type AutoMailSendLog,
} from './src/lib/autoMailEngine.ts';
import {
  DEFAULT_LOCAL_BRANCH,
  DEFAULT_LOCAL_OWNER,
  DEFAULT_LOCAL_REPO,
  DEFAULT_UPSTREAM_BRANCH,
  DEFAULT_UPSTREAM_OWNER,
  DEFAULT_UPSTREAM_REPO,
  buildDefaultRepoSyncUrls,
  classifySyncRelation,
  findOverlapFiles,
  isSafeGitHubUrl,
  type RepoSyncCommitItem,
  type RepoSyncDirection,
  type RepoSyncFileChange,
  type RepoSyncStatusPayload,
} from './src/lib/repoSyncEngine.ts';
import { getCustomDomainOrigins, isValidDomain, normalizeDomainInput } from './src/lib/domainUtils.ts';
import {
  isBlockedByPortalReadOnly,
  PORTAL_READ_ONLY_MESSAGE,
} from './src/lib/devotechPortalMode.ts';
import type {
  CCVDocument,
  CCVInvoiceLock,
  CCVInvoiceRef,
  CCVNotification,
  CCVPermissionKey,
  SalesmanDocument,
} from './src/types/erp.ts';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();
const DATA_DIR = path.join(ROOT_DIR, '.data');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const STATE_FILE = path.join(DATA_DIR, 'erp-state.json');
function resolveAppBuildId(): string {
  const base = `${APP_VERSION}-${APP_BUILD_NUMBER}`;
  try {
    const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
    if (process.env.NODE_ENV === 'production' && fs.existsSync(distIndex)) {
      const hash = crypto
        .createHash('sha256')
        .update(fs.readFileSync(distIndex))
        .digest('hex')
        .slice(0, 12);
      return `${base}-${hash}`;
    }
  } catch {
    // fallback to version + build number
  }
  return base;
}

const APP_BUILD_ID = resolveAppBuildId();
const APP_STARTED_AT = new Date().toISOString();

const BOOTSTRAP_ADMINS = new Set<string>([
  'paracha.910@gmail.com',
  'alharramenterprises@gmail.com',
]);

// Load or persist a random signing secret in .data/ when ERP_SESSION_SECRET is not provided in environment
function resolveSessionSecret(): string {
  if (process.env.ERP_SESSION_SECRET) return process.env.ERP_SESSION_SECRET;
  const secretFile = path.join(DATA_DIR, 'session-secret');
  try {
    ensureDataDir();
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}
const SESSION_SECRET = resolveSessionSecret();
const SESSION_TTL_MS = 1000 * 60 * 60 * 16; // 16 hours

// Load Firebase projectId solely for verifyIdToken() (no IAM needed)
let firebaseProjectId = '';
try {
  const cfgPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const rawCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    firebaseProjectId = rawCfg.projectId || '';
  }
} catch {
  firebaseProjectId = '';
}

const adminApp =
  firebaseProjectId
    ? getApps().length > 0
      ? getApp()
      : initializeApp({ projectId: firebaseProjectId })
    : null;

export interface StoredStaffCredential {
  id: string;
  username: string;
  displayName: string;
  role: 'admin' | 'manager' | 'employee';
  department: string;
  jobTitle: string;
  repId?: string;
  allowedModules?: string[];
  ccvPermissions?: string[];
  status: 'active' | 'suspended';
  passwordSalt: string;
  passwordHash: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PendingMutation {
  id: string;
  collection: 'bookerOrders' | 'attendanceLogs' | 'repLocations' | 'itemRates' | 'investments' | 'salesReps' | 'salesRepTargets' | 'warehouseReceipts' | 'pharmaReturns' | 'partyLedgerNotes';
  docId: string;
  op: 'set' | 'update';
  data: Record<string, unknown>;
  actorUid: string;
  actorName: string;
  createdAt: string;
}

export interface BookerRecoveryRequest {
  id: string;
  requestNo: string;
  requestDate: string;
  bookerUid: string;
  bookerName: string;
  repId?: string;
  custCode: string;
  custName: string;
  area?: string;
  linkedInvoiceNo?: string;
  amount: number;
  paymentMethod: 'Cash' | 'Cheque' | 'Online Transfer' | 'Bank Deposit' | 'JazzCash / EasyPaisa';
  referenceNo?: string;
  remarks?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedByUid?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
  postedVoucherNo?: string;
  createdAt: string;
  updatedAt: string;
}

interface PersistedServerState {
  credentials: StoredStaffCredential[];
  workspace: {
    settings?: Record<string, unknown>;
    customers?: unknown[];
    vendors?: unknown[];
    products?: unknown[];
    invoices?: unknown[];
    purchaseOrders?: unknown[];
    expenses?: unknown[];
    distributionSales?: unknown[];
    stockBatches?: unknown[];
    itemRates?: unknown[];
    customerTargets?: unknown[];
    investments?: unknown[];
    cashBookEntries?: unknown[];
    salesReps?: unknown[];
    salesRepTargets?: unknown[];
    bookerOrders?: unknown[];
    attendanceLogs?: unknown[];
    repLocations?: unknown[];
    recoveryVouchers?: unknown[];
    partyLedgerNotes?: unknown[];
    salarySlips?: unknown[];
    ccvs?: CCVDocument[];
    ccvInvoiceLocks?: CCVInvoiceLock[];
    ccvCounters?: Record<string, number>;
    ccvNotifications?: CCVNotification[];
    salesmen?: SalesmanDocument[];
    warehouseReceipts?: unknown[];
    pharmaReturns?: unknown[];
    banks?: unknown[];
    fieldRecoveries?: unknown[];
    routeBreadcrumbs?: unknown[];
    shopCheckIns?: unknown[];
    trackingAlerts?: unknown[];
    devotechMeta?: Record<string, unknown> | null;
    lastSyncedAt?: string;
    syncedBy?: string;
  };
  extensions?: Record<string, unknown>;
  pendingMutations: PendingMutation[];
  recoveryRequests?: BookerRecoveryRequest[];
  workplaceGeofences?: WorkplaceGeofenceZone[];
  workplaceAttendance?: WorkplaceAttendanceRecord[];
  invoiceDiscountAdjustments?: InvoiceDiscountPoolEntry[];
  creditPolicy?: CreditPolicyConfig;
  autoMailRules?: AutoMailRecipientRule[];
  autoMailLogs?: AutoMailSendLog[];
  devotechPortalReadOnly?: boolean;
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }
}

function isSafeBackupFileName(name: string): boolean {
  return /^[a-zA-Z0-9._-]+\.json$/.test(name) && !name.includes('..');
}

function loadState(): PersistedServerState {
  ensureDataDir();
  if (!fs.existsSync(STATE_FILE)) {
    return {
      credentials: [],
      workspace: {},
      pendingMutations: [],
      recoveryRequests: [],
      workplaceGeofences: [],
      workplaceAttendance: [],
      invoiceDiscountAdjustments: [],
      creditPolicy: { ...DEFAULT_CREDIT_POLICY },
      autoMailRules: [],
      autoMailLogs: [],
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Partial<PersistedServerState>;
    return {
      credentials: Array.isArray(parsed.credentials) ? parsed.credentials : [],
      workspace: parsed.workspace && typeof parsed.workspace === 'object' ? parsed.workspace : {},
      extensions: parsed.extensions && typeof parsed.extensions === 'object' ? parsed.extensions : undefined,
      pendingMutations: Array.isArray(parsed.pendingMutations) ? parsed.pendingMutations : [],
      recoveryRequests: Array.isArray(parsed.recoveryRequests) ? parsed.recoveryRequests : [],
      workplaceGeofences: Array.isArray(parsed.workplaceGeofences) ? parsed.workplaceGeofences : [],
      workplaceAttendance: Array.isArray(parsed.workplaceAttendance) ? parsed.workplaceAttendance : [],
      invoiceDiscountAdjustments: Array.isArray(parsed.invoiceDiscountAdjustments) ? parsed.invoiceDiscountAdjustments : [],
      creditPolicy: sanitizeCreditPolicy(parsed.creditPolicy),
      autoMailRules: Array.isArray(parsed.autoMailRules) ? parsed.autoMailRules : [],
      autoMailLogs: Array.isArray(parsed.autoMailLogs) ? parsed.autoMailLogs : [],
      devotechPortalReadOnly:
        typeof parsed.devotechPortalReadOnly === 'boolean'
          ? parsed.devotechPortalReadOnly
          : Boolean((parsed.workspace?.devotechMeta as { replaceAll?: boolean } | null | undefined)?.replaceAll),
    };
  } catch {
    return {
      credentials: [],
      workspace: {},
      pendingMutations: [],
      recoveryRequests: [],
      workplaceGeofences: [],
      workplaceAttendance: [],
      invoiceDiscountAdjustments: [],
      creditPolicy: { ...DEFAULT_CREDIT_POLICY },
      autoMailRules: [],
      autoMailLogs: [],
    };
  }
}

function saveState(state: PersistedServerState): void {
  ensureDataDir();
  const tmpFile = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state), 'utf8');
  fs.renameSync(tmpFile, STATE_FILE);
}

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { salt: actualSalt, hash: derived };
}

function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(storedHash, 'hex');
  if (derivedBuf.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, storedBuf);
}

interface SessionPayload {
  uid: string;
  username: string;
  displayName: string;
  role: 'admin' | 'manager' | 'employee';
  department: string;
  jobTitle: string;
  repId?: string;
  allowedModules?: string[];
  ccvPermissions?: string[];
  exp: number;
}

function signSessionToken(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

interface AuthenticatedCaller {
  kind: 'firebase' | 'staff';
  uid: string;
  email?: string;
  username?: string;
  displayName: string;
  role: 'admin' | 'manager' | 'employee';
  department: string;
  jobTitle: string;
  repId?: string;
  allowedModules?: string[];
  ccvPermissions?: string[];
}

type CallerFailureReason =
  | 'missing_token'
  | 'staff_inactive'
  | 'no_admin_app'
  | 'email_unverified'
  | 'invalid_token';

async function resolveCallerDetailed(
  req: Request
): Promise<{ caller: AuthenticatedCaller | null; reason?: CallerFailureReason; detail?: string }> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { caller: null, reason: 'missing_token' };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { caller: null, reason: 'missing_token' };
  }

  // 1. Check server-issued staff session token first
  const staffPayload = verifySessionToken(token);
  if (staffPayload) {
    const state = loadState();
    const cred = state.credentials.find((c) => c.id === staffPayload.uid);
    if (!cred || cred.status !== 'active') {
      return { caller: null, reason: 'staff_inactive' };
    }
    return {
      caller: {
        kind: 'staff',
        uid: cred.id,
        username: cred.username,
        displayName: cred.displayName,
        role: cred.role,
        department: cred.department,
        jobTitle: cred.jobTitle,
        repId: cred.repId,
        allowedModules: cred.allowedModules,
        ccvPermissions: cred.ccvPermissions,
      },
    };
  }

  // 2. Otherwise verify Firebase ID token (zero IAM needed)
  if (!adminApp) {
    return { caller: null, reason: 'no_admin_app' };
  }
  const lowerToken = token.toLowerCase();
  if (lowerToken === 'null' || lowerToken === 'undefined' || token.split('.').length !== 3) {
    return { caller: null, reason: 'invalid_token', detail: 'Malformed bearer token.' };
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    if (!decoded.email_verified) {
      return { caller: null, reason: 'email_unverified' };
    }
    const emailLower = (decoded.email || '').toLowerCase();
    const role: 'admin' | 'manager' | 'employee' = BOOTSTRAP_ADMINS.has(emailLower) ? 'admin' : 'manager';
    return {
      caller: {
        kind: 'firebase',
        uid: decoded.uid,
        email: emailLower,
        displayName: String(decoded.name || emailLower.split('@')[0] || 'Staff'),
        role,
        department: 'Executive',
        jobTitle: role === 'admin' ? 'Administrator' : 'Staff',
      },
    };
  } catch (err) {
    const code = (err as { code?: string })?.code;
    const detail =
      code === 'auth/id-token-expired'
        ? 'Your Google Admin session expired. Refresh the page and sign in again.'
        : 'Admin session verification failed. Please refresh the page and sign in again with Google.';
    return { caller: null, reason: 'invalid_token', detail };
  }
}

async function resolveCaller(req: Request): Promise<AuthenticatedCaller | null> {
  const result = await resolveCallerDetailed(req);
  return result.caller;
}

function sendAdminAuthError(
  res: Response,
  authResult: { caller: AuthenticatedCaller | null; reason?: CallerFailureReason; detail?: string }
): void {
  if (!authResult.caller) {
    if (authResult.reason === 'missing_token') {
      res.status(401).json({
        error: 'Online Admin session required. Please sign in online with your Google Admin account (not Offline PIN).',
      });
      return;
    }
    if (authResult.reason === 'invalid_token') {
      res.status(401).json({
        error:
          authResult.detail ||
          'Admin session verification failed. Please refresh the page and sign in again with Google.',
      });
      return;
    }
    if (authResult.reason === 'email_unverified') {
      res.status(403).json({
        error: 'Your Google account email is not verified. Verify your email and sign in again.',
      });
      return;
    }
    if (authResult.reason === 'no_admin_app') {
      res.status(500).json({
        error: 'Server Firebase verification is not configured (missing projectId in firebase-applet-config.json).',
      });
      return;
    }
    res.status(401).json({ error: 'Authentication required. Please sign in again as Admin.' });
    return;
  }
  const who = authResult.caller.email || authResult.caller.username || authResult.caller.displayName;
  res.status(403).json({
    error: `Administrator access required. Signed in as ${who} (${authResult.caller.role}).`,
  });
}

// Login brute-force throttle map: key -> timestamps[]
const loginFailures = new Map<string, number[]>();
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 10;

function isLoginRateLimited(key: string): boolean {
  const now = Date.now();
  const list = (loginFailures.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  loginFailures.set(key, list);
  return list.length >= MAX_LOGIN_FAILURES;
}

function recordLoginFailure(key: string): void {
  const now = Date.now();
  const list = (loginFailures.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  list.push(now);
  loginFailures.set(key, list);
}

function clearLoginFailures(key: string): void {
  loginFailures.delete(key);
}

function sanitizeCredential(c: StoredStaffCredential) {
  return {
    id: c.id,
    username: c.username,
    displayName: c.displayName,
    role: c.role,
    department: c.department,
    jobTitle: c.jobTitle,
    repId: c.repId || '',
    allowedModules: Array.isArray(c.allowedModules) ? c.allowedModules : [],
    ccvPermissions: Array.isArray(c.ccvPermissions) ? c.ccvPermissions : [],
    status: c.status,
    createdBy: c.createdBy,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

function upsertWorkspaceArrayItem(list: unknown[] | undefined, idKey: string, docId: string, item: Record<string, unknown>, op: 'set' | 'update'): unknown[] {
  const arr = Array.isArray(list) ? [...list] : [];
  const idx = arr.findIndex((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    return String((entry as Record<string, unknown>)[idKey] || '') === docId;
  });
  if (idx >= 0) {
    const prev = arr[idx] as Record<string, unknown>;
    arr[idx] = op === 'update' ? { ...prev, ...item, [idKey]: docId } : { ...item, [idKey]: docId };
  } else {
    arr.unshift({ ...item, [idKey]: docId });
  }
  return arr;
}

async function createServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', true);
  app.use(express.json({ limit: '120mb' }));

  // Allow native Capacitor APK WebViews to call /api/* on this server when VITE_API_BASE_URL is configured
  const CAPACITOR_ALLOWED_ORIGINS = new Set<string>([
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
  ]);
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = String(req.headers.origin || '');
    if (origin) {
      let allowed = CAPACITOR_ALLOWED_ORIGINS.has(origin);
      if (!allowed) {
        const state = loadState();
        const savedDomain = (state.workspace.settings as { customDomain?: string } | undefined)?.customDomain;
        if (savedDomain && getCustomDomainOrigins(savedDomain).includes(origin)) {
          allowed = true;
        }
      }
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type');
        res.setHeader('Access-Control-Max-Age', '86400');
        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }
      }
    }
    next();
  });

  // Devotech Portal Read-Only Guard: block operational entry mutations while keeping reads, exports, auth, and SQL imports open
  app.use('/api/erp', (req: Request, res: Response, next: NextFunction) => {
    const cleanPath = (req.originalUrl || req.path || '').split('?')[0];
    if (isBlockedByPortalReadOnly(req.method, cleanPath)) {
      const state = loadState();
      if (state.devotechPortalReadOnly) {
        res.status(423).json({
          error: PORTAL_READ_ONLY_MESSAGE,
          portalReadOnly: true,
        });
        return;
      }
    }
    next();
  });

  // ---------------------------------------------------------------------------
  // Real-Time Multi-Device Live Sync Hub (SSE) — same LAN IP & hosted clients
  // ---------------------------------------------------------------------------
  interface LiveSseClient {
    id: string;
    uid: string;
    res: Response;
  }
  const MAX_LIVE_SSE_CLIENTS = 250;
  const liveClients = new Set<LiveSseClient>();
  let liveServerSeq = 0;
  let lastWorkspaceSyncBroadcastAt = 0;

  const broadcastLiveEvent = (params: {
    id?: string;
    module: string;
    action: string;
    targetId?: string;
    actorUid?: string;
    actorName?: string;
    sourceClientId?: string;
  }): number => {
    liveServerSeq += 1;
    const payload = {
      id:
        typeof params.id === 'string' && params.id.trim()
          ? params.id.trim().slice(0, 80)
          : `srv_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      serverSeq: liveServerSeq,
      module: String(params.module || 'erp').slice(0, 40),
      action: String(params.action || 'change').slice(0, 80),
      targetId: typeof params.targetId === 'string' ? params.targetId.slice(0, 120) : undefined,
      actorUid: typeof params.actorUid === 'string' ? params.actorUid.slice(0, 120) : undefined,
      actorName: typeof params.actorName === 'string' ? params.actorName.slice(0, 80) : undefined,
      sourceClientId:
        typeof params.sourceClientId === 'string' ? params.sourceClientId.slice(0, 40) : undefined,
      ts: new Date().toISOString(),
    };
    const frame = `event: erp_change\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of Array.from(liveClients)) {
      try {
        client.res.write(frame);
      } catch {
        liveClients.delete(client);
      }
    }
    return liveServerSeq;
  };

  app.get('/api/erp/live-events', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required for live sync stream.' });
      return;
    }
    if (liveClients.size >= MAX_LIVE_SSE_CLIENTS) {
      res.status(503).json({ error: 'Live sync stream capacity reached. Retry shortly.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const client: LiveSseClient = {
      id: crypto.randomBytes(6).toString('hex'),
      uid: caller.uid,
      res,
    };
    liveClients.add(client);

    res.write(
      `event: connected\ndata: ${JSON.stringify({ serverSeq: liveServerSeq, ts: new Date().toISOString() })}\n\n`
    );

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
        liveClients.delete(client);
      }
    }, 20000);

    const cleanup = () => {
      clearInterval(keepAlive);
      liveClients.delete(client);
    };
    req.on('close', cleanup);
    res.on('error', cleanup);
  });

  app.post('/api/erp/live-emit', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const moduleName = typeof body.module === 'string' && body.module.trim() ? body.module.trim() : 'erp';
    const action = typeof body.action === 'string' && body.action.trim() ? body.action.trim() : 'change';
    const targetId = typeof body.targetId === 'string' ? body.targetId.trim() : undefined;
    const sourceClientId = typeof body.sourceClientId === 'string' ? body.sourceClientId.trim() : undefined;
    const eventId = typeof body.id === 'string' ? body.id.trim() : undefined;

    const seq = broadcastLiveEvent({
      id: eventId,
      module: moduleName,
      action,
      targetId,
      actorUid: caller.uid,
      actorName: caller.displayName,
      sourceClientId,
    });
    res.json({ ok: true, serverSeq: seq, clients: liveClients.size });
  });

  // Public app build/version check for automatic client updates without manual reinstall
  app.get('/api/app-version', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      buildId: APP_BUILD_ID,
      startedAt: APP_STARTED_AT,
      softwareName: APP_SOFTWARE_NAME,
      version: APP_VERSION,
      revision: APP_REVISION_LABEL,
      buildNumber: APP_BUILD_NUMBER,
      buildDate: APP_BUILD_DATE,
      history: VERSION_HISTORY,
    });
  });

  // Public branding endpoint (strictly non-sensitive display names only)
  app.get('/api/branding', (_req: Request, res: Response) => {
    const state = loadState();
    const s = (state.workspace.settings || {}) as { erpName?: string; companyName?: string; customDomain?: string };
    const brand = resolveBrandIdentity(s);
    const cleanDomain = normalizeDomainInput(s.customDomain);
    res.json({
      erpName: brand.softwareName,
      companyName: brand.companyName,
      customDomain: isValidDomain(cleanDomain) ? cleanDomain : '',
      version: brand.version,
      revision: brand.revision,
      buildNumber: brand.buildNumber,
      buildDate: brand.buildDate,
    });
  });

  // Staff Username & Password Login
  app.post('/api/auth/login', (req: Request, res: Response) => {
    const usernameRaw = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const rateKey = `${req.ip || 'unknown'}:${usernameRaw}`;

    if (isLoginRateLimited(rateKey)) {
      res.status(429).json({ error: 'Too many login attempts. Please wait 15 minutes and try again.' });
      return;
    }

    if (!usernameRaw || !password || usernameRaw.length > 64 || password.length > 128) {
      recordLoginFailure(rateKey);
      res.status(400).json({ error: 'Enter a valid username and password.' });
      return;
    }

    const state = loadState();
    const user = state.credentials.find((c) => c.username.toLowerCase() === usernameRaw);

    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      recordLoginFailure(rateKey);
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    if (user.status !== 'active') {
      res.status(403).json({ error: 'This account has been suspended by an Administrator.' });
      return;
    }

    clearLoginFailures(rateKey);
    const exp = Date.now() + SESSION_TTL_MS;
    const payload: SessionPayload = {
      uid: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      department: user.department,
      jobTitle: user.jobTitle,
      repId: user.repId,
      allowedModules: user.allowedModules,
      ccvPermissions: user.ccvPermissions,
      exp,
    };
    const token = signSessionToken(payload);

    res.json({
      token,
      expiresAt: new Date(exp).toISOString(),
      user: sanitizeCredential(user),
    });
  });

  // Validate current staff session
  app.get('/api/auth/me', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    res.json({ user: caller });
  });

  // Admin: List staff username/password credentials (password hashes NEVER returned)
  app.get('/api/auth/credentials', async (req: Request, res: Response) => {
    const authResult = await resolveCallerDetailed(req);
    if (!authResult.caller || authResult.caller.role !== 'admin') {
      sendAdminAuthError(res, authResult);
      return;
    }
    const state = loadState();
    res.json({ credentials: state.credentials.map(sanitizeCredential) });
  });

  // Admin-only: Export scrypt-hashed credential records for cloud vault backup (Firestore staffAuthVault)
  app.get('/api/auth/credentials/vault', async (req: Request, res: Response) => {
    const authResult = await resolveCallerDetailed(req);
    if (!authResult.caller || authResult.caller.role !== 'admin') {
      sendAdminAuthError(res, authResult);
      return;
    }
    const state = loadState();
    res.json({ records: state.credentials });
  });

  // Admin-only: Restore scrypt-hashed credential records from cloud vault after server restart/redeploy
  app.post('/api/auth/credentials/restore', async (req: Request, res: Response) => {
    const authResult = await resolveCallerDetailed(req);
    if (!authResult.caller || authResult.caller.role !== 'admin') {
      sendAdminAuthError(res, authResult);
      return;
    }
    const incomingList = Array.isArray(req.body?.records) ? req.body.records.slice(0, 200) : [];
    const state = loadState();
    let restoredCount = 0;
    const hexRe = /^[0-9a-f]+$/i;
    const validCcvPerms = new Set([
      'ccv_create',
      'ccv_edit',
      'ccv_cancel',
      'ccv_print',
      'ccv_handover',
      'ccv_reopen',
      'ccv_warehouse',
    ]);

    for (const raw of incomingList) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const id = typeof r.id === 'string' ? r.id.trim().slice(0, 128) : '';
      const username = typeof r.username === 'string' ? r.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '') : '';
      const displayName = typeof r.displayName === 'string' ? r.displayName.trim().slice(0, 100) : '';
      const passwordSalt = typeof r.passwordSalt === 'string' ? r.passwordSalt.trim() : '';
      const passwordHash = typeof r.passwordHash === 'string' ? r.passwordHash.trim() : '';
      const role: 'admin' | 'manager' | 'employee' =
        r.role === 'admin' || r.role === 'manager' || r.role === 'employee' ? r.role : 'employee';
      const status: 'active' | 'suspended' = r.status === 'suspended' ? 'suspended' : 'active';
      if (
        !id ||
        !/^[a-zA-Z0-9_-]{3,128}$/.test(id) ||
        username.length < 3 ||
        username.length > 40 ||
        !displayName ||
        passwordSalt.length < 16 ||
        passwordSalt.length > 128 ||
        !hexRe.test(passwordSalt) ||
        passwordHash.length < 64 ||
        passwordHash.length > 256 ||
        !hexRe.test(passwordHash)
      ) {
        continue;
      }

      const incomingUpdatedAt = typeof r.updatedAt === 'string' && r.updatedAt ? r.updatedAt : new Date().toISOString();
      const cleaned: StoredStaffCredential = {
        id,
        username,
        displayName,
        role,
        department: typeof r.department === 'string' ? r.department.trim().slice(0, 60) || 'Operations' : 'Operations',
        jobTitle: typeof r.jobTitle === 'string' ? r.jobTitle.trim().slice(0, 80) || 'Field Staff' : 'Field Staff',
        repId: typeof r.repId === 'string' && r.repId.trim() ? r.repId.trim().slice(0, 128) : undefined,
        allowedModules:
          role !== 'admin' && Array.isArray(r.allowedModules)
            ? (r.allowedModules as unknown[])
                .filter((m): m is string => typeof m === 'string' && m !== 'sales' && m !== 'team' && m !== 'settings')
                .slice(0, 40)
            : undefined,
        ccvPermissions:
          role !== 'admin' && Array.isArray(r.ccvPermissions)
            ? (r.ccvPermissions as unknown[])
                .filter((p): p is string => typeof p === 'string' && validCcvPerms.has(p))
                .slice(0, 15)
            : undefined,
        status,
        passwordSalt,
        passwordHash,
        createdBy: typeof r.createdBy === 'string' ? r.createdBy.trim().slice(0, 128) : authResult.caller.uid,
        createdAt: typeof r.createdAt === 'string' && r.createdAt ? r.createdAt : incomingUpdatedAt,
        updatedAt: incomingUpdatedAt,
      };

      const existingIdx = state.credentials.findIndex(
        (c) => c.id === id || c.username.toLowerCase() === username
      );
      if (existingIdx < 0) {
        state.credentials.push(cleaned);
        restoredCount += 1;
      } else if (String(incomingUpdatedAt) > String(state.credentials[existingIdx].updatedAt || '')) {
        state.credentials[existingIdx] = cleaned;
        restoredCount += 1;
      }
    }

    if (restoredCount > 0) {
      saveState(state);
    }
    res.json({ restoredCount, credentials: state.credentials.map(sanitizeCredential) });
  });

  // Admin: Create or update staff username & password account
  app.post('/api/auth/credentials', async (req: Request, res: Response) => {
    const authResult = await resolveCallerDetailed(req);
    if (!authResult.caller || authResult.caller.role !== 'admin') {
      sendAdminAuthError(res, authResult);
      return;
    }
    const caller = authResult.caller;

    const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '') : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 100) : '';
    const roleRaw = req.body?.role;
    const role: 'admin' | 'manager' | 'employee' =
      roleRaw === 'admin' || roleRaw === 'manager' || roleRaw === 'employee' ? roleRaw : 'employee';
    const department = typeof req.body?.department === 'string' ? req.body.department.trim().slice(0, 60) || 'Operations' : 'Operations';
    const jobTitle = typeof req.body?.jobTitle === 'string' ? req.body.jobTitle.trim().slice(0, 80) || 'Field Staff' : 'Field Staff';
    const repId = typeof req.body?.repId === 'string' ? req.body.repId.trim().slice(0, 128) : '';
    const status: 'active' | 'suspended' = req.body?.status === 'suspended' ? 'suspended' : 'active';
    const allowedModules = Array.isArray(req.body?.allowedModules)
      ? (req.body.allowedModules as unknown[])
          .filter((m): m is string => typeof m === 'string' && m !== 'sales' && m !== 'team' && m !== 'settings')
          .slice(0, 40)
      : undefined;
    const validCcvPerms = new Set([
      'ccv_create',
      'ccv_edit',
      'ccv_cancel',
      'ccv_print',
      'ccv_handover',
      'ccv_reopen',
      'ccv_warehouse',
    ]);
    const ccvPermissions = Array.isArray(req.body?.ccvPermissions)
      ? (req.body.ccvPermissions as unknown[])
          .filter((p): p is string => typeof p === 'string' && validCcvPerms.has(p))
          .slice(0, 15)
      : undefined;

    if (!username || username.length < 3 || username.length > 40) {
      res.status(400).json({ error: 'Username must be 3–40 letters, numbers, dots, underscores, or dashes.' });
      return;
    }
    if (!displayName) {
      res.status(400).json({ error: 'Display name is required.' });
      return;
    }

    const state = loadState();
    const duplicate = state.credentials.find(
      (c) => c.username.toLowerCase() === username && c.id !== id
    );
    if (duplicate) {
      res.status(409).json({ error: `Username "${username}" is already assigned.` });
      return;
    }

    const nowIso = new Date().toISOString();
    if (id) {
      const idx = state.credentials.findIndex((c) => c.id === id);
      if (idx < 0) {
        res.status(404).json({ error: 'Staff credential not found.' });
        return;
      }
      const existing = state.credentials[idx];
      let nextSalt = existing.passwordSalt;
      let nextHash = existing.passwordHash;
      if (password) {
        if (password.length < 6) {
          res.status(400).json({ error: 'Password must be at least 6 characters.' });
          return;
        }
        const hashed = hashPassword(password);
        nextSalt = hashed.salt;
        nextHash = hashed.hash;
      }
      const updated: StoredStaffCredential = {
        ...existing,
        username,
        displayName,
        role,
        department,
        jobTitle,
        repId: repId || undefined,
        allowedModules: role === 'admin' ? undefined : allowedModules,
        ccvPermissions: role === 'admin' ? undefined : ccvPermissions,
        status,
        passwordSalt: nextSalt,
        passwordHash: nextHash,
        updatedAt: nowIso,
      };
      state.credentials[idx] = updated;
      try {
        saveState(state);
      } catch (err) {
        res.status(500).json({
          error: `Failed to save staff account on server: ${err instanceof Error ? err.message : 'disk write error'}`,
        });
        return;
      }
      res.json({ credential: sanitizeCredential(updated), vaultRecord: updated });
      return;
    }

    if (!password || password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters for new accounts.' });
      return;
    }
    const { salt, hash } = hashPassword(password);
    const newId = `staff_${crypto.randomBytes(6).toString('hex')}`;
    const created: StoredStaffCredential = {
      id: newId,
      username,
      displayName,
      role,
      department,
      jobTitle,
      repId: repId || undefined,
      allowedModules: role === 'admin' ? undefined : allowedModules,
      ccvPermissions: role === 'admin' ? undefined : ccvPermissions,
      status,
      passwordSalt: salt,
      passwordHash: hash,
      createdBy: caller.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    state.credentials.unshift(created);
    try {
      saveState(state);
    } catch (err) {
      res.status(500).json({
        error: `Failed to save staff account on server: ${err instanceof Error ? err.message : 'disk write error'}`,
      });
      return;
    }
    res.status(201).json({ credential: sanitizeCredential(created), vaultRecord: created });
  });

  // Admin: Delete a staff credential
  app.delete('/api/auth/credentials/:id', async (req: Request, res: Response) => {
    const authResult = await resolveCallerDetailed(req);
    if (!authResult.caller || authResult.caller.role !== 'admin') {
      sendAdminAuthError(res, authResult);
      return;
    }
    const targetId = req.params.id;
    const state = loadState();
    const before = state.credentials.length;
    state.credentials = state.credentials.filter((c) => c.id !== targetId);
    if (state.credentials.length === before) {
      res.status(404).json({ error: 'Staff credential not found.' });
      return;
    }
    try {
      saveState(state);
    } catch (err) {
      res.status(500).json({
        error: `Failed to delete staff account on server: ${err instanceof Error ? err.message : 'disk write error'}`,
      });
      return;
    }
    res.json({ deleted: true });
  });

  const applyWorkspaceSync = (
    ds: Record<string, unknown>,
    caller: { uid: string; role: string; displayName: string },
    sourceClientId?: string,
    forceDevotechReplace = false
  ): { status: number; body: Record<string, unknown> } => {
    const state = loadState();
    const existingDevoMeta = state.workspace.devotechMeta as { importedAt?: string } | null | undefined;
    const incomingDevoMeta =
      ds.devotechMeta && typeof ds.devotechMeta === 'object'
        ? (ds.devotechMeta as { importedAt?: string })
        : null;
    const existingDevoMs = existingDevoMeta?.importedAt ? Date.parse(existingDevoMeta.importedAt) || 0 : 0;
    const incomingDevoMs = incomingDevoMeta?.importedAt ? Date.parse(incomingDevoMeta.importedAt) || 0 : 0;

    if (!forceDevotechReplace && existingDevoMs > 0 && incomingDevoMs < existingDevoMs) {
      return {
        status: 200,
        body: {
          synced: false,
          skippedStale: true,
          serverImportedAt: existingDevoMeta?.importedAt || null,
          pendingCount: state.pendingMutations.length,
        },
      };
    }

    const replaceAll = Boolean(forceDevotechReplace && (incomingDevoMeta as { replaceAll?: boolean } | null)?.replaceAll);

    state.workspace = {
      settings: (ds.settings as Record<string, unknown> | undefined) || state.workspace.settings,
      customers: Array.isArray(ds.customers) ? ds.customers : [],
      vendors: Array.isArray(ds.vendors) ? ds.vendors : [],
      products: Array.isArray(ds.products) ? ds.products : [],
      invoices: Array.isArray(ds.invoices) ? ds.invoices : [],
      purchaseOrders: Array.isArray(ds.purchaseOrders) ? ds.purchaseOrders : [],
      expenses: Array.isArray(ds.expenses) ? ds.expenses : [],
      distributionSales: Array.isArray(ds.distributionSales) ? ds.distributionSales : [],
      stockBatches: Array.isArray(ds.stockBatches) ? ds.stockBatches : [],
      itemRates: Array.isArray(ds.itemRates) ? ds.itemRates : [],
      customerTargets: Array.isArray(ds.customerTargets) ? ds.customerTargets : [],
      investments: Array.isArray(ds.investments) ? ds.investments : [],
      cashBookEntries: Array.isArray(ds.cashBookEntries) ? ds.cashBookEntries : [],
      salesReps: Array.isArray(ds.salesReps) ? ds.salesReps : [],
      salesRepTargets: Array.isArray(ds.salesRepTargets) ? ds.salesRepTargets : [],
      bookerOrders: Array.isArray(ds.bookerOrders) ? ds.bookerOrders : [],
      attendanceLogs: Array.isArray(ds.attendanceLogs) ? ds.attendanceLogs : [],
      repLocations: Array.isArray(ds.repLocations) ? ds.repLocations : [],
      recoveryVouchers: Array.isArray(ds.recoveryVouchers) ? ds.recoveryVouchers : [],
      partyLedgerNotes: Array.isArray(ds.partyLedgerNotes) ? ds.partyLedgerNotes : [],
      salarySlips: Array.isArray(ds.salarySlips) ? ds.salarySlips : [],
      ccvs: Array.isArray(ds.ccvs) ? ds.ccvs : replaceAll ? [] : state.workspace.ccvs || [],
      ccvInvoiceLocks: Array.isArray(ds.ccvInvoiceLocks)
        ? ds.ccvInvoiceLocks
        : replaceAll
        ? []
        : state.workspace.ccvInvoiceLocks || [],
      ccvCounters: replaceAll ? {} : state.workspace.ccvCounters || {},
      ccvNotifications: Array.isArray(ds.ccvNotifications)
        ? ds.ccvNotifications
        : replaceAll
        ? []
        : state.workspace.ccvNotifications || [],
      salesmen: Array.isArray(ds.salesmen) ? ds.salesmen : replaceAll ? [] : state.workspace.salesmen || [],
      warehouseReceipts: Array.isArray(ds.warehouseReceipts)
        ? ds.warehouseReceipts
        : replaceAll
        ? []
        : state.workspace.warehouseReceipts || [],
      pharmaReturns: Array.isArray(ds.pharmaReturns)
        ? ds.pharmaReturns
        : replaceAll
        ? []
        : state.workspace.pharmaReturns || [],
      banks: Array.isArray(ds.banks) ? ds.banks : replaceAll ? [] : state.workspace.banks || [],
      devotechMeta: incomingDevoMeta || (forceDevotechReplace ? null : state.workspace.devotechMeta || null),
      lastSyncedAt: new Date().toISOString(),
      syncedBy: caller.uid,
    };

    try {
      saveState(state);
    } catch (err) {
      return {
        status: 500,
        body: {
          error: `Failed to persist workspace on server: ${err instanceof Error ? err.message : 'disk write error'}`,
        },
      };
    }

    const nowMs = Date.now();
    if (nowMs - lastWorkspaceSyncBroadcastAt > 5000 || forceDevotechReplace) {
      lastWorkspaceSyncBroadcastAt = nowMs;
      broadcastLiveEvent({
        module: 'workspace',
        action: 'workspace.sync',
        actorUid: caller.uid,
        actorName: caller.displayName,
        sourceClientId,
      });
    }
    return {
      status: 200,
      body: {
        synced: true,
        pendingCount: state.pendingMutations.length,
        customers: state.workspace.customers?.length || 0,
        invoices: state.workspace.invoices?.length || 0,
        cashBookEntries: state.workspace.cashBookEntries?.length || 0,
        banks: state.workspace.banks?.length || 0,
      },
    };
  };

  // Admin: Sync live Firestore ERP dataset mirror to server for username/password sessions
  app.post('/api/erp/sync', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Authorized Admin or Manager required to sync workspace.' });
      return;
    }
    const ds = req.body?.dataset as Record<string, unknown> | undefined;
    if (!ds || typeof ds !== 'object') {
      res.status(400).json({ error: 'Invalid dataset payload.' });
      return;
    }
    const sourceClientId =
      typeof req.body?.sourceClientId === 'string' && /^[a-z0-9_-]{6,40}$/i.test(req.body.sourceClientId)
        ? req.body.sourceClientId
        : undefined;
    const forceDevotechReplace = Boolean(req.body?.forceDevotechReplace) && caller.role === 'admin';
    const result = applyWorkspaceSync(ds, caller, sourceClientId, forceDevotechReplace);
    res.status(result.status).json(result.body);
  });

  // Admin: Gzipped workspace upload (compresses 30-45 MB Devotech dump down to ~2.5 MB, safely under Cloud Run 32 MB cap)
  app.post(
    '/api/erp/sync-gzip',
    express.raw({ type: ['application/gzip', 'application/octet-stream'], limit: '50mb' }),
    async (req: Request, res: Response) => {
      const caller = await resolveCaller(req);
      if (!caller || caller.role !== 'admin') {
        res.status(403).json({ error: 'Administrator access required for gzipped Devotech sync.' });
        return;
      }
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ error: 'Empty gzip payload received.' });
        return;
      }
      let parsed: { dataset?: Record<string, unknown>; sourceClientId?: string; forceDevotechReplace?: boolean };
      try {
        const inflated = zlib.gunzipSync(req.body);
        parsed = JSON.parse(inflated.toString('utf8'));
      } catch (err) {
        res.status(400).json({
          error: `Invalid gzipped workspace JSON: ${err instanceof Error ? err.message : 'decompress failed'}`,
        });
        return;
      }
      if (!parsed.dataset || typeof parsed.dataset !== 'object') {
        res.status(400).json({ error: 'Gzip payload missing dataset object.' });
        return;
      }
      const sourceClientId =
        typeof parsed.sourceClientId === 'string' && /^[a-z0-9_-]{6,40}$/i.test(parsed.sourceClientId)
          ? parsed.sourceClientId
          : undefined;
      const result = applyWorkspaceSync(parsed.dataset, caller, sourceClientId, Boolean(parsed.forceDevotechReplace));
      res.status(result.status).json(result.body);
    }
  );

  // Lightweight Devotech snapshot status check (<250 bytes)
  app.get('/api/erp/devotech-status', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const state = loadState();
    const ws = state.workspace || {};
    const meta = ws.devotechMeta as { importedAt?: string; sourceFiles?: string[]; replaceAll?: boolean } | null | undefined;
    res.json({
      hasSnapshot: Boolean(meta?.importedAt),
      importedAt: meta?.importedAt || null,
      replaceAll: Boolean(meta?.replaceAll),
      portalReadOnly: Boolean(state.devotechPortalReadOnly),
      sourceFiles: Array.isArray(meta?.sourceFiles) ? meta.sourceFiles : [],
      counts: {
        customers: Array.isArray(ws.customers) ? ws.customers.length : 0,
        invoices: Array.isArray(ws.invoices) ? ws.invoices.length : 0,
        distributionSales: Array.isArray(ws.distributionSales) ? ws.distributionSales.length : 0,
        cashBookEntries: Array.isArray(ws.cashBookEntries) ? ws.cashBookEntries.length : 0,
        recoveryVouchers: Array.isArray(ws.recoveryVouchers) ? ws.recoveryVouchers.length : 0,
        banks: Array.isArray(ws.banks) ? ws.banks.length : 0,
        products: Array.isArray(ws.products) ? ws.products.length : 0,
        stockBatches: Array.isArray(ws.stockBatches) ? ws.stockBatches.length : 0,
        pharmaReturns: Array.isArray(ws.pharmaReturns) ? ws.pharmaReturns.length : 0,
      },
    });
  });

  // Devotech Portal Read-Only Mode status & admin toggle
  app.get('/api/erp/portal-mode', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const state = loadState();
    res.json({ readOnly: Boolean(state.devotechPortalReadOnly) });
  });

  app.post('/api/erp/portal-mode', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || caller.role !== 'admin') {
      res.status(403).json({ error: 'Administrator access required to change Devotech Portal Mode.' });
      return;
    }
    if (typeof req.body?.readOnly !== 'boolean') {
      res.status(400).json({ error: 'readOnly boolean flag is required.' });
      return;
    }
    const state = loadState();
    state.devotechPortalReadOnly = req.body.readOnly;
    saveState(state);
    broadcastLiveEvent({
      module: 'workspace',
      action: 'portal.mode',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ readOnly: Boolean(state.devotechPortalReadOnly) });
  });

  // Manager/Admin: Non-sensitive staff roster (so Attendance Sheet includes Admin, Managers, Yasir, & MRs)
  app.get('/api/erp/staff-roster', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Manager or Administrator access required.' });
      return;
    }
    const state = loadState();
    const roster = state.credentials
      .filter((c) => c.status === 'active')
      .map((c) => ({
        id: c.id,
        displayName: c.displayName,
        role: c.role,
        department: c.department,
        jobTitle: c.jobTitle,
        repId: c.repId,
      }));
    res.json({ roster });
  });

  const buildFilteredWorkspaceResponse = (caller: { uid: string; role: string; repId?: string }) => {
    const state = loadState();
    const ws = state.workspace || {};
    const canSeeRates = caller.role === 'admin' || caller.role === 'manager';
    const isAdminUser = caller.role === 'admin';
    const isMrEmployee = caller.role === 'employee';

    return {
      dataset: {
        settings: ws.settings || null,
        customers: ws.customers || [],
        vendors: isMrEmployee ? [] : ws.vendors || [],
        products: isMrEmployee
          ? ((ws.products || []) as Array<Record<string, unknown>>).map((p) => ({
              ...p,
              costPrice: 0,
            }))
          : ws.products || [],
        // Invoices strictly blocked for non-admin users
        invoices: isAdminUser ? ws.invoices || [] : [],
        purchaseOrders: isMrEmployee ? [] : ws.purchaseOrders || [],
        expenses: canSeeRates ? ws.expenses || [] : [],
        distributionSales: ws.distributionSales || [],
        // Cost rates, Targets, Investments & Cash Book strictly blocked for MRs; non-cost stock batches allowed for booking/returns
        stockBatches: isMrEmployee
          ? ((ws.stockBatches || []) as Array<Record<string, unknown>>).map((b) => ({
              ...b,
              netCost: 0,
              costPrice: 0,
            }))
          : ws.stockBatches || [],
        itemRates: canSeeRates ? ws.itemRates || [] : [],
        customerTargets: isMrEmployee ? [] : ws.customerTargets || [],
        investments: isMrEmployee ? [] : ws.investments || [],
        cashBookEntries: isMrEmployee ? [] : ws.cashBookEntries || [],
        salesReps: ws.salesReps || [],
        salesRepTargets: ws.salesRepTargets || [],
        bookerOrders: isMrEmployee
          ? (ws.bookerOrders || []).filter(
              (o: unknown) => (o as { bookerUid?: string }).bookerUid === caller.uid
            )
          : ws.bookerOrders || [],
        attendanceLogs: canSeeRates
          ? ws.attendanceLogs || []
          : (ws.attendanceLogs || []).filter(
              (l: unknown) =>
                (l as { uid?: string; repId?: string }).uid === caller.uid ||
                (caller.repId && (l as { repId?: string }).repId === caller.repId)
            ),
        repLocations: canSeeRates
          ? ws.repLocations || []
          : (ws.repLocations || []).filter((l: unknown) => (l as { uid?: string }).uid === caller.uid),
        recoveryVouchers: isMrEmployee
          ? (ws.recoveryVouchers || [])
              .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
              .map((v) => ({
                id: v.id,
                orgId: v.orgId,
                voucherNo: v.voucherNo,
                voucherType: v.voucherType,
                voucherDate: v.voucherDate,
                salesmanName: v.salesmanName,
                accountType: v.accountType,
                accountName: v.paymentMethod === 'Cash' ? 'Cash' : '',
                paymentMethod: v.paymentMethod,
                referenceNo: v.referenceNo || '',
                remarks: v.remarks || '',
                allowAdvance: Boolean(v.allowAdvance),
                totalAmount: v.totalAmount,
                partyCount: v.partyCount,
                invoiceCount: v.invoiceCount,
                cashBookEntryId: '',
                allocations: Array.isArray(v.allocations) ? v.allocations : [],
                partyBreakdowns: Array.isArray(v.partyBreakdowns) ? v.partyBreakdowns : [],
                status: v.status,
                idempotencyKey: '',
                createdBy: v.createdBy || '',
                createdByName: v.createdByName || '',
              }))
          : ws.recoveryVouchers || [],
        partyLedgerNotes: isMrEmployee
          ? (ws.partyLedgerNotes || [])
              .filter((entry): entry is Record<string, unknown> => {
                if (!entry || typeof entry !== 'object') return false;
                const n = entry as Record<string, unknown>;
                return (
                  n.noteType === 'sales_return' ||
                  n.noteType === 'credit_note' ||
                  n.direction === 'credit'
                );
              })
              .map((n) => ({
                id: n.id,
                orgId: n.orgId,
                voucherNo: n.voucherNo,
                noteDate: n.noteDate,
                noteType: n.noteType,
                custCode: n.custCode,
                custName: n.custName,
                salesmanName: n.salesmanName || '',
                area: n.area || '',
                city: n.city || '',
                amount: n.amount,
                direction: n.direction,
                linkedInvoiceNo: n.linkedInvoiceNo || '',
                remarks: n.remarks || '',
                status: n.status,
                createdBy: n.createdBy || '',
                createdByName: n.createdByName || '',
              }))
          : ws.partyLedgerNotes || [],
        salarySlips: isMrEmployee ? [] : ws.salarySlips || [],
        ccvs: isMrEmployee ? [] : ws.ccvs || [],
        ccvInvoiceLocks: isMrEmployee ? [] : ws.ccvInvoiceLocks || [],
        ccvNotifications: isMrEmployee ? [] : ws.ccvNotifications || [],
        salesmen: isMrEmployee ? [] : ws.salesmen || [],
        warehouseReceipts: isMrEmployee ? [] : ws.warehouseReceipts || [],
        pharmaReturns: isMrEmployee
          ? (ws.pharmaReturns || []).filter((r: unknown) => {
              if (!r || typeof r !== 'object') return false;
              const rec = r as { returnType?: string; createdBy?: string };
              return rec.returnType === 'sales_return' || rec.createdBy === caller.uid;
            })
          : ws.pharmaReturns || [],
        banks: isMrEmployee ? [] : ws.banks || [],
        devotechMeta: ws.devotechMeta || null,
      },
      lastSyncedAt: ws.lastSyncedAt || null,
    };
  };

  // Authenticated Staff (Manager / MR / Admin): Fetch server workspace snapshot strictly filtered by role
  app.get('/api/erp/workspace', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    res.json(buildFilteredWorkspaceResponse(caller));
  });

  // Gzipped workspace download (keeps large 30-50 MB Devotech datasets at ~2.5 MB, safely under Cloud Run 32 MB limit)
  app.get('/api/erp/workspace-gz', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    try {
      const payload = buildFilteredWorkspaceResponse(caller);
      const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(gz.length));
      res.send(gz);
    } catch (err) {
      res.status(500).json({
        error: `Failed to compress workspace snapshot: ${err instanceof Error ? err.message : 'gzip error'}`,
      });
    }
  });

  // Booker Cash Recovery Requests (Booker submits as pending; Computer Operator / Admin approves or rejects)
  const ALLOWED_RECOVERY_METHODS = new Set<BookerRecoveryRequest['paymentMethod']>([
    'Cash',
    'Cheque',
    'Online Transfer',
    'Bank Deposit',
    'JazzCash / EasyPaisa',
  ]);

  const sortRecoveryRequests = (list: BookerRecoveryRequest[]): BookerRecoveryRequest[] =>
    [...list].sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (b.status === 'pending' && a.status !== 'pending') return 1;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });

  app.get('/api/erp/recovery-requests', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const state = loadState();
    const all = Array.isArray(state.recoveryRequests) ? state.recoveryRequests : [];
    const scoped =
      caller.role === 'employee'
        ? all.filter((r) => r.bookerUid === caller.uid)
        : all;
    res.json({ requests: sortRecoveryRequests(scoped) });
  });

  app.post('/api/erp/recovery-requests', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const custName = typeof body.custName === 'string' ? body.custName.trim().slice(0, 120) : '';
    const custCode = typeof body.custCode === 'string' ? body.custCode.trim().slice(0, 60) : '';
    const area = typeof body.area === 'string' ? body.area.trim().slice(0, 80) : '';
    const linkedInvoiceNo =
      typeof body.linkedInvoiceNo === 'string' ? body.linkedInvoiceNo.trim().slice(0, 60) : '';
    const referenceNo =
      typeof body.referenceNo === 'string' ? body.referenceNo.trim().slice(0, 80) : '';
    const remarks = typeof body.remarks === 'string' ? body.remarks.trim().slice(0, 300) : '';
    const rawAmount = Number(body.amount);
    const rawMethod = typeof body.paymentMethod === 'string' ? body.paymentMethod.trim() : '';
    const rawDate = typeof body.requestDate === 'string' ? body.requestDate.trim() : '';

    if (!custName) {
      res.status(400).json({ error: 'Party name is required.' });
      return;
    }
    if (!Number.isFinite(rawAmount) || rawAmount <= 0 || rawAmount > 100_000_000) {
      res.status(400).json({ error: 'Please enter a valid positive recovery amount.' });
      return;
    }
    if (!ALLOWED_RECOVERY_METHODS.has(rawMethod as BookerRecoveryRequest['paymentMethod'])) {
      res.status(400).json({ error: 'Invalid payment method selected.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const requestDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : nowIso.slice(0, 10);
    const year = requestDate.slice(0, 4);

    const state = loadState();
    const list = Array.isArray(state.recoveryRequests) ? state.recoveryRequests : [];
    const seq = String(list.length + 1).padStart(4, '0');
    const created: BookerRecoveryRequest = {
      id: `brr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      requestNo: `BRR-${year}-${seq}`,
      requestDate,
      bookerUid: caller.uid,
      bookerName: caller.displayName,
      repId: caller.repId,
      custCode,
      custName,
      area: area || undefined,
      linkedInvoiceNo: linkedInvoiceNo || undefined,
      amount: Math.round(rawAmount * 100) / 100,
      paymentMethod: rawMethod as BookerRecoveryRequest['paymentMethod'],
      referenceNo: referenceNo || undefined,
      remarks: remarks || undefined,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    state.recoveryRequests = [created, ...list];
    saveState(state);

    broadcastLiveEvent({
      module: 'recovery_requests',
      action: 'recovery.submitted',
      targetId: created.id,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });

    res.status(201).json({ request: created });
  });

  app.post('/api/erp/recovery-requests/:id/review', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Only Computer Operator (Manager) or Administrator can approve cash recovery.' });
      return;
    }

    const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!/^[a-zA-Z0-9_-]{3,80}$/.test(id)) {
      res.status(400).json({ error: 'Invalid recovery request id.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const action = body.action === 'approve' || body.action === 'reject' ? body.action : null;
    if (!action) {
      res.status(400).json({ error: 'Review action must be "approve" or "reject".' });
      return;
    }

    const reviewNote = typeof body.reviewNote === 'string' ? body.reviewNote.trim().slice(0, 300) : '';
    const postedVoucherNo =
      typeof body.postedVoucherNo === 'string' ? body.postedVoucherNo.trim().slice(0, 60) : '';

    const state = loadState();
    const list = Array.isArray(state.recoveryRequests) ? state.recoveryRequests : [];
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) {
      res.status(404).json({ error: 'Recovery request not found.' });
      return;
    }
    if (list[idx].status !== 'pending') {
      res.status(409).json({ error: 'This recovery request has already been reviewed.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const updated: BookerRecoveryRequest = {
      ...list[idx],
      status: action === 'approve' ? 'approved' : 'rejected',
      reviewedByUid: caller.uid,
      reviewedByName: caller.displayName,
      reviewedAt: nowIso,
      reviewNote: reviewNote || undefined,
      postedVoucherNo: action === 'approve' && postedVoucherNo ? postedVoucherNo : undefined,
      updatedAt: nowIso,
    };

    state.recoveryRequests = list.map((r, i) => (i === idx ? updated : r));
    saveState(state);

    broadcastLiveEvent({
      module: 'recovery_requests',
      action: 'recovery.reviewed',
      targetId: updated.id,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });

    res.json({ request: updated });
  });

  // ---------------------------------------------------------------------------
  // Store & Office Team Geofencing Attendance (Server-Authoritative GPS Check)
  // ---------------------------------------------------------------------------
  const ALLOWED_WORKPLACE_TYPES = new Set<WorkplaceZoneType>(['store', 'office', 'warehouse']);
  const ALLOWED_WORKPLACE_STATUSES = new Set<WorkplaceAttendanceStatus>([
    'present',
    'late',
    'outside_fence',
    'excused',
  ]);

  const getServerLocalDateTime = (rawDate?: string, rawTime?: string) => {
    const now = new Date();
    const dateKey =
      typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate.trim())
        ? rawDate.trim()
        : now.toISOString().slice(0, 10);
    const fallbackTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const timeKey =
      typeof rawTime === 'string' && parseTimeToMinutes(rawTime.trim()) !== null
        ? rawTime.trim()
        : fallbackTime;
    return { dateKey, timeKey, nowIso: now.toISOString() };
  };

  app.get('/api/erp/workplace-geofence-data', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const state = loadState();
    const allZones = Array.isArray(state.workplaceGeofences) ? state.workplaceGeofences : [];
    const allRecords = Array.isArray(state.workplaceAttendance) ? state.workplaceAttendance : [];
    const isAdminOrMgr = caller.role === 'admin' || caller.role === 'manager';
    const zones = isAdminOrMgr ? allZones : allZones.filter((z) => z.active);
    const records = (isAdminOrMgr ? allRecords : allRecords.filter((r) => r.uid === caller.uid))
      .slice()
      .sort((a, b) => {
        const dCmp = (b.dateKey || '').localeCompare(a.dateKey || '');
        if (dCmp !== 0) return dCmp;
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });
    res.json({ zones, records });
  });

  app.post('/api/erp/workplace-geofences', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Only Administrator or Manager can create geofence locations.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const zoneTypeRaw = typeof body.zoneType === 'string' ? body.zoneType.trim() : 'office';
    const address = typeof body.address === 'string' ? body.address.trim().slice(0, 180) : '';
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const radiusRaw = Number(body.radiusMeters);
    const shiftStartRaw = typeof body.shiftStart === 'string' ? body.shiftStart.trim() : '09:00';
    const shiftEndRaw = typeof body.shiftEnd === 'string' ? body.shiftEnd.trim() : '17:00';
    const graceRaw = Number(body.graceMinutes);

    if (!name) {
      res.status(400).json({ error: 'Location name is required (e.g. Main Office / Main Store).' });
      return;
    }
    if (!ALLOWED_WORKPLACE_TYPES.has(zoneTypeRaw as WorkplaceZoneType)) {
      res.status(400).json({ error: 'Invalid location type.' });
      return;
    }
    if (!isValidLatLng(lat, lng)) {
      res.status(400).json({ error: 'Valid GPS latitude and longitude are required.' });
      return;
    }
    if (!Number.isFinite(radiusRaw) || radiusRaw < 20 || radiusRaw > 2000) {
      res.status(400).json({ error: 'Radius must be between 20 and 2000 meters.' });
      return;
    }
    if (parseTimeToMinutes(shiftStartRaw) === null || parseTimeToMinutes(shiftEndRaw) === null) {
      res.status(400).json({ error: 'Shift start/end must use HH:MM 24-hour format.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const created: WorkplaceGeofenceZone = {
      id: `wgz_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      name,
      zoneType: zoneTypeRaw as WorkplaceZoneType,
      address: address || undefined,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      radiusMeters: Math.round(radiusRaw),
      shiftStart: shiftStartRaw,
      shiftEnd: shiftEndRaw,
      graceMinutes: Number.isFinite(graceRaw) ? Math.max(0, Math.min(180, Math.round(graceRaw))) : 15,
      active: body.active !== false,
      createdByUid: caller.uid,
      createdByName: caller.displayName,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const state = loadState();
    const zones = Array.isArray(state.workplaceGeofences) ? state.workplaceGeofences : [];
    state.workplaceGeofences = [created, ...zones];
    saveState(state);

    broadcastLiveEvent({
      module: 'office_geofence_hazri',
      action: 'geofence.created',
      targetId: created.id,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.status(201).json({ zone: created });
  });

  app.put('/api/erp/workplace-geofences/:id', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Only Administrator or Manager can update geofence locations.' });
      return;
    }
    const zoneId = String(req.params.id || '').trim();
    const state = loadState();
    const zones = Array.isArray(state.workplaceGeofences) ? state.workplaceGeofences : [];
    const idx = zones.findIndex((z) => z.id === zoneId);
    if (idx < 0) {
      res.status(404).json({ error: 'Geofence location not found.' });
      return;
    }
    const prev = zones[idx];
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const lat = body.lat !== undefined ? Number(body.lat) : prev.lat;
    const lng = body.lng !== undefined ? Number(body.lng) : prev.lng;
    const radiusMeters = body.radiusMeters !== undefined ? Number(body.radiusMeters) : prev.radiusMeters;
    const zoneTypeRaw = typeof body.zoneType === 'string' ? body.zoneType.trim() : prev.zoneType;
    const shiftStart = typeof body.shiftStart === 'string' ? body.shiftStart.trim() : prev.shiftStart;
    const shiftEnd = typeof body.shiftEnd === 'string' ? body.shiftEnd.trim() : prev.shiftEnd;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : prev.name;

    if (!name || !ALLOWED_WORKPLACE_TYPES.has(zoneTypeRaw as WorkplaceZoneType)) {
      res.status(400).json({ error: 'Valid name and location type are required.' });
      return;
    }
    if (!isValidLatLng(lat, lng) || !Number.isFinite(radiusMeters) || radiusMeters < 20 || radiusMeters > 2000) {
      res.status(400).json({ error: 'Valid coordinates and radius (20–2000m) are required.' });
      return;
    }
    if (parseTimeToMinutes(shiftStart) === null || parseTimeToMinutes(shiftEnd) === null) {
      res.status(400).json({ error: 'Invalid shift start/end format.' });
      return;
    }

    const updated: WorkplaceGeofenceZone = {
      ...prev,
      name,
      zoneType: zoneTypeRaw as WorkplaceZoneType,
      address:
        typeof body.address === 'string'
          ? body.address.trim().slice(0, 180) || undefined
          : prev.address,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      radiusMeters: Math.round(radiusMeters),
      shiftStart,
      shiftEnd,
      graceMinutes:
        body.graceMinutes !== undefined && Number.isFinite(Number(body.graceMinutes))
          ? Math.max(0, Math.min(180, Math.round(Number(body.graceMinutes))))
          : prev.graceMinutes,
      active: typeof body.active === 'boolean' ? body.active : prev.active,
      updatedAt: new Date().toISOString(),
    };
    state.workplaceGeofences = zones.map((z, i) => (i === idx ? updated : z));
    saveState(state);

    broadcastLiveEvent({
      module: 'office_geofence_hazri',
      action: 'geofence.updated',
      targetId: updated.id,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ zone: updated });
  });

  app.delete('/api/erp/workplace-geofences/:id', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Only Administrator or Manager can remove geofence locations.' });
      return;
    }
    const zoneId = String(req.params.id || '').trim();
    const state = loadState();
    const zones = Array.isArray(state.workplaceGeofences) ? state.workplaceGeofences : [];
    const next = zones.filter((z) => z.id !== zoneId);
    if (next.length === zones.length) {
      res.status(404).json({ error: 'Geofence location not found.' });
      return;
    }
    state.workplaceGeofences = next;
    saveState(state);
    broadcastLiveEvent({
      module: 'office_geofence_hazri',
      action: 'geofence.deleted',
      targetId: zoneId,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ deleted: true, id: zoneId });
  });

  app.post('/api/erp/workplace-attendance/check-in', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const accuracyMeters = Number.isFinite(Number(body.accuracyMeters))
      ? Math.max(1, Math.min(5000, Math.round(Number(body.accuracyMeters))))
      : undefined;
    const preferredZoneId = typeof body.zoneId === 'string' ? body.zoneId.trim() : undefined;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 240) : '';
    const authMethod: 'webauthn_fingerprint' | 'gps_verified' =
      body.authMethod === 'webauthn_fingerprint' ? 'webauthn_fingerprint' : 'gps_verified';

    if (!isValidLatLng(lat, lng)) {
      res.status(400).json({ error: 'Live GPS coordinates are required to mark geofence attendance.' });
      return;
    }

    const state = loadState();
    const zones = Array.isArray(state.workplaceGeofences) ? state.workplaceGeofences : [];
    const activeZones = zones.filter((z) => z.active);
    if (activeZones.length === 0) {
      res.status(400).json({
        error: 'No Store or Office geofence has been configured yet. Ask Admin/Manager to save a location first.',
      });
      return;
    }

    const { dateKey, timeKey, nowIso } = getServerLocalDateTime(
      typeof body.dateKey === 'string' ? body.dateKey : undefined,
      typeof body.checkInTime === 'string' ? body.checkInTime : undefined
    );

    const evaluation = evaluateWorkplaceGeofence(lat, lng, activeZones, preferredZoneId);
    const refZone = evaluation.matchedZone || evaluation.nearestZone;
    const status = computeWorkplaceCheckInStatus(
      timeKey,
      refZone?.shiftStart || '09:00',
      refZone?.graceMinutes ?? 15,
      evaluation.insideFence
    );

    const recordId = `wga_${caller.uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}_${dateKey}`;
    const records = Array.isArray(state.workplaceAttendance) ? state.workplaceAttendance : [];
    const existingIdx = records.findIndex((r) => r.id === recordId);
    const existing = existingIdx >= 0 ? records[existingIdx] : null;
    const department = state.credentials.find((c) => c.id === caller.uid || c.username === caller.username)?.department;

    const record: WorkplaceAttendanceRecord = {
      id: recordId,
      uid: caller.uid,
      staffName: caller.displayName,
      staffRole: caller.role,
      department: department || existing?.department,
      dateKey,
      zoneId: refZone?.id,
      zoneName: refZone?.name,
      zoneType: refZone?.zoneType,
      checkInTime: existing?.checkInTime || timeKey,
      checkInLat: existing?.checkInLat ?? Number(lat.toFixed(6)),
      checkInLng: existing?.checkInLng ?? Number(lng.toFixed(6)),
      checkInAccuracyMeters: existing?.checkInAccuracyMeters ?? accuracyMeters,
      checkInDistanceMeters: existing?.checkInDistanceMeters ?? evaluation.distanceMeters ?? undefined,
      checkInInsideFence: existing?.checkInInsideFence ?? evaluation.insideFence,
      checkInAuthMethod: existing?.checkInAuthMethod ?? authMethod,
      checkOutTime: existing?.checkOutTime,
      checkOutLat: existing?.checkOutLat,
      checkOutLng: existing?.checkOutLng,
      checkOutAccuracyMeters: existing?.checkOutAccuracyMeters,
      checkOutDistanceMeters: existing?.checkOutDistanceMeters,
      checkOutInsideFence: existing?.checkOutInsideFence,
      totalMinutes: existing?.totalMinutes,
      status: existing?.status === 'excused' ? 'excused' : existing ? existing.status : status,
      notes: notes || existing?.notes,
      reviewNote: existing?.reviewNote,
      reviewedByName: existing?.reviewedByName,
      reviewedAt: existing?.reviewedAt,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    if (existingIdx >= 0) {
      state.workplaceAttendance = records.map((r, i) => (i === existingIdx ? record : r));
    } else {
      state.workplaceAttendance = [record, ...records];
    }
    saveState(state);

    broadcastLiveEvent({
      module: 'office_geofence_hazri',
      action: 'attendance.check_in',
      targetId: record.id,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.status(existing ? 200 : 201).json({
      record,
      evaluation,
      alreadyCheckedIn: Boolean(existing?.checkInTime),
    });
  });

  app.post('/api/erp/workplace-attendance/check-out', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const accuracyMeters = Number.isFinite(Number(body.accuracyMeters))
      ? Math.max(1, Math.min(5000, Math.round(Number(body.accuracyMeters))))
      : undefined;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 240) : '';

    if (!isValidLatLng(lat, lng)) {
      res.status(400).json({ error: 'Live GPS coordinates are required to mark check-out.' });
      return;
    }

    const { dateKey, timeKey, nowIso } = getServerLocalDateTime(
      typeof body.dateKey === 'string' ? body.dateKey : undefined,
      typeof body.checkOutTime === 'string' ? body.checkOutTime : undefined
    );

    const state = loadState();
    const zones = (Array.isArray(state.workplaceGeofences) ? state.workplaceGeofences : []).filter((z) => z.active);
    const recordId = `wga_${caller.uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}_${dateKey}`;
    const records = Array.isArray(state.workplaceAttendance) ? state.workplaceAttendance : [];
    const existingIdx = records.findIndex((r) => r.id === recordId);
    const existing = existingIdx >= 0 ? records[existingIdx] : null;

    const evaluation = evaluateWorkplaceGeofence(lat, lng, zones, existing?.zoneId);
    const refZone = evaluation.matchedZone || evaluation.nearestZone;
    const totalMinutes = computeShiftDurationMinutes(existing?.checkInTime, timeKey) ?? undefined;

    const updated: WorkplaceAttendanceRecord = existing
      ? {
          ...existing,
          checkOutTime: timeKey,
          checkOutLat: Number(lat.toFixed(6)),
          checkOutLng: Number(lng.toFixed(6)),
          checkOutAccuracyMeters: accuracyMeters,
          checkOutDistanceMeters: evaluation.distanceMeters ?? undefined,
          checkOutInsideFence: evaluation.insideFence,
          totalMinutes,
          notes: notes || existing.notes,
          updatedAt: nowIso,
        }
      : {
          id: recordId,
          uid: caller.uid,
          staffName: caller.displayName,
          staffRole: caller.role,
          dateKey,
          zoneId: refZone?.id,
          zoneName: refZone?.name,
          zoneType: refZone?.zoneType,
          checkOutTime: timeKey,
          checkOutLat: Number(lat.toFixed(6)),
          checkOutLng: Number(lng.toFixed(6)),
          checkOutAccuracyMeters: accuracyMeters,
          checkOutDistanceMeters: evaluation.distanceMeters ?? undefined,
          checkOutInsideFence: evaluation.insideFence,
          status: evaluation.insideFence ? 'present' : 'outside_fence',
          notes: notes || 'Check-out recorded without prior check-in',
          createdAt: nowIso,
          updatedAt: nowIso,
        };

    if (existingIdx >= 0) {
      state.workplaceAttendance = records.map((r, i) => (i === existingIdx ? updated : r));
    } else {
      state.workplaceAttendance = [updated, ...records];
    }
    saveState(state);

    broadcastLiveEvent({
      module: 'office_geofence_hazri',
      action: 'attendance.check_out',
      targetId: updated.id,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ record: updated, evaluation });
  });

  app.post('/api/erp/workplace-attendance/:id/review', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Only Administrator or Manager can override attendance status.' });
      return;
    }
    const recordId = String(req.params.id || '').trim();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const statusRaw = typeof body.status === 'string' ? body.status.trim() : '';
    const reviewNote = typeof body.reviewNote === 'string' ? body.reviewNote.trim().slice(0, 240) : '';
    if (!ALLOWED_WORKPLACE_STATUSES.has(statusRaw as WorkplaceAttendanceStatus)) {
      res.status(400).json({ error: 'Invalid attendance status.' });
      return;
    }

    const state = loadState();
    const records = Array.isArray(state.workplaceAttendance) ? state.workplaceAttendance : [];
    const idx = records.findIndex((r) => r.id === recordId);
    if (idx < 0) {
      res.status(404).json({ error: 'Attendance record not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    const updated: WorkplaceAttendanceRecord = {
      ...records[idx],
      status: statusRaw as WorkplaceAttendanceStatus,
      reviewNote: reviewNote || undefined,
      reviewedByName: caller.displayName,
      reviewedAt: nowIso,
      updatedAt: nowIso,
    };
    state.workplaceAttendance = records.map((r, i) => (i === idx ? updated : r));
    saveState(state);

    broadcastLiveEvent({
      module: 'office_geofence_hazri',
      action: 'attendance.reviewed',
      targetId: updated.id,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ record: updated });
  });

  // ---------------------------------------------------------------------------
  // Invoice Dual Discount Pool (Normal signed incl. negative -% profit pool + Special + Bonus)
  // ---------------------------------------------------------------------------
  const clampNum = (val: unknown, min: number, max: number): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.round(Math.max(min, Math.min(max, n)) * 100) / 100;
  };
  const safeStr = (val: unknown, maxLen = 160): string =>
    typeof val === 'string' ? val.trim().slice(0, maxLen) : '';

  app.get('/api/erp/invoice-discounts', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const state = loadState();
    const entries = Array.isArray(state.invoiceDiscountAdjustments)
      ? state.invoiceDiscountAdjustments
      : [];
    res.json({ entries });
  });

  app.post('/api/erp/invoice-discounts', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const invoiceId = safeStr(body.invoiceId, 120);
    const invoiceNumber = safeStr(body.invoiceNumber, 80);
    if (!invoiceId || !invoiceNumber) {
      res.status(400).json({ error: 'Valid invoiceId and invoiceNumber are required.' });
      return;
    }
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    const lines: InvoiceDiscountLineEntry[] = rawLines.slice(0, 300).map((item) => {
      const ln = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        productId: safeStr(ln.productId, 120),
        sku: safeStr(ln.sku, 60) || undefined,
        productName: safeStr(ln.productName, 160) || 'Item',
        company: safeStr(ln.company, 80) || 'GENERAL',
        qty: Math.max(0, Math.round(Number(ln.qty) || 0)),
        bonus: Math.max(0, Math.round(Number(ln.bonus) || 0)),
        tp: clampNum(ln.tp, 0, 10000000),
        grossAmount: clampNum(ln.grossAmount, 0, 100000000),
        normalDiscountPct: clampNum(ln.normalDiscountPct, -100, 100),
        normalDiscountAmount: clampNum(ln.normalDiscountAmount, -100000000, 100000000),
        specialDiscountPct: clampNum(ln.specialDiscountPct, 0, 100),
        specialDiscountAmount: clampNum(ln.specialDiscountAmount, 0, 100000000),
        totalDiscountPct: clampNum(ln.totalDiscountPct, 0, 100),
        totalDiscountAmount: clampNum(ln.totalDiscountAmount, 0, 100000000),
      };
    });

    const totalGross = lines.reduce((s, l) => s + l.grossAmount, 0);
    const totalNormalDiscountAmount = lines.reduce((s, l) => s + l.normalDiscountAmount, 0);
    const totalNegativeNormalPoolAmount = lines.reduce(
      (s, l) => s + (l.normalDiscountAmount < 0 ? Math.abs(l.normalDiscountAmount) : 0),
      0
    );
    const totalPositiveNormalDiscountAmount = lines.reduce(
      (s, l) => s + (l.normalDiscountAmount > 0 ? l.normalDiscountAmount : 0),
      0
    );
    const totalSpecialDiscountAmount = lines.reduce((s, l) => s + l.specialDiscountAmount, 0);
    const totalCombinedDiscountAmount = lines.reduce((s, l) => s + l.totalDiscountAmount, 0);
    const totalBonusQty = lines.reduce((s, l) => s + l.bonus, 0);
    const nowIso = new Date().toISOString();
    const issueDateRaw = safeStr(body.issueDate, 20);
    const issueDate = /^\d{4}-\d{2}-\d{2}$/.test(issueDateRaw) ? issueDateRaw : nowIso.slice(0, 10);
    const status: 'active' | 'void' = body.status === 'void' ? 'void' : 'active';

    const entry: InvoiceDiscountPoolEntry = {
      id: invoiceId,
      invoiceId,
      invoiceNumber,
      issueDate,
      customerId: safeStr(body.customerId, 120) || undefined,
      customerCode: safeStr(body.customerCode, 60) || undefined,
      customerName: safeStr(body.customerName, 160) || 'Customer',
      salesmanName: safeStr(body.salesmanName, 120) || undefined,
      totalGross: clampNum(totalGross, 0, 1000000000),
      totalNormalDiscountAmount: clampNum(totalNormalDiscountAmount, -1000000000, 1000000000),
      totalNegativeNormalPoolAmount: clampNum(totalNegativeNormalPoolAmount, 0, 1000000000),
      totalPositiveDiscountAmount: clampNum(totalPositiveNormalDiscountAmount + totalSpecialDiscountAmount, 0, 1000000000),
      totalPositiveNormalDiscountAmount: clampNum(totalPositiveNormalDiscountAmount, 0, 1000000000),
      totalSpecialDiscountAmount: clampNum(totalSpecialDiscountAmount, 0, 1000000000),
      totalCombinedDiscountAmount: clampNum(totalCombinedDiscountAmount, 0, 1000000000),
      totalBonusQty,
      status,
      lines,
      createdBy: caller.displayName,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const state = loadState();
    const existing = Array.isArray(state.invoiceDiscountAdjustments)
      ? state.invoiceDiscountAdjustments
      : [];
    const idx = existing.findIndex((e) => e.invoiceId === invoiceId);
    if (idx >= 0) {
      entry.createdAt = existing[idx].createdAt || nowIso;
      state.invoiceDiscountAdjustments = existing.map((e, i) => (i === idx ? entry : e));
    } else {
      state.invoiceDiscountAdjustments = [entry, ...existing].slice(0, 5000);
    }
    saveState(state);

    broadcastLiveEvent({
      module: 'sales',
      action: 'invoice_discount.upserted',
      targetId: invoiceId,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.status(idx >= 0 ? 200 : 201).json({ entry });
  });

  app.post('/api/erp/invoice-discounts/:invoiceId/status', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const invoiceId = safeStr(req.params.invoiceId, 120);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const status: 'active' | 'void' = body.status === 'void' ? 'void' : 'active';
    const state = loadState();
    const existing = Array.isArray(state.invoiceDiscountAdjustments)
      ? state.invoiceDiscountAdjustments
      : [];
    const idx = existing.findIndex((e) => e.invoiceId === invoiceId);
    if (idx < 0) {
      res.json({ updated: false });
      return;
    }
    const updated: InvoiceDiscountPoolEntry = {
      ...existing[idx],
      status,
      updatedAt: new Date().toISOString(),
    };
    state.invoiceDiscountAdjustments = existing.map((e, i) => (i === idx ? updated : e));
    saveState(state);
    broadcastLiveEvent({
      module: 'sales',
      action: 'invoice_discount.status',
      targetId: invoiceId,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ updated: true, entry: updated });
  });

  app.delete('/api/erp/invoice-discounts/:invoiceId', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Administrator or Manager access required.' });
      return;
    }
    const invoiceId = safeStr(req.params.invoiceId, 120);
    const state = loadState();
    const existing = Array.isArray(state.invoiceDiscountAdjustments)
      ? state.invoiceDiscountAdjustments
      : [];
    state.invoiceDiscountAdjustments = existing.filter((e) => e.invoiceId !== invoiceId);
    saveState(state);
    broadcastLiveEvent({
      module: 'sales',
      action: 'invoice_discount.deleted',
      targetId: invoiceId,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ deleted: true });
  });

  // ---------------------------------------------------------------------------
  // Credit Limits (Med.Rep / Salesman / Party) & Monthly Closing Day Policy
  // ---------------------------------------------------------------------------
  app.get('/api/erp/credit-policy', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const state = loadState();
    res.json({ policy: sanitizeCreditPolicy(state.creditPolicy) });
  });

  app.put('/api/erp/credit-policy', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Administrator or Manager access required.' });
      return;
    }
    const sanitized = sanitizeCreditPolicy(req.body);
    sanitized.updatedBy = caller.displayName;
    sanitized.updatedAt = new Date().toISOString();
    const state = loadState();
    state.creditPolicy = sanitized;
    saveState(state);
    broadcastLiveEvent({
      module: 'credit_policy',
      action: 'credit_policy.updated',
      targetId: 'global',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ policy: sanitized });
  });

  app.post('/api/erp/credit-policy/clear-ledger', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Administrator or Manager access required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const bucket = body.bucket;
    const key = normalizePolicyKey(typeof body.key === 'string' ? body.key : '');
    const name = safeStr(body.name, 160);
    const monthKeyRaw = safeStr(body.monthKey, 10);
    const monthKey = /^\d{4}-\d{2}$/.test(monthKeyRaw) ? monthKeyRaw : new Date().toISOString().slice(0, 7);
    if (!key || !name || (bucket !== 'med_rep' && bucket !== 'salesman' && bucket !== 'party')) {
      res.status(400).json({ error: 'Valid bucket, key, and name are required.' });
      return;
    }
    const state = loadState();
    const policy = sanitizeCreditPolicy(state.creditPolicy);
    const listKey =
      bucket === 'med_rep' ? 'medRepLimits' : bucket === 'salesman' ? 'salesmanLimits' : 'partyLimits';
    const existingList = policy[listKey];
    const idx = existingList.findIndex((r) => normalizePolicyKey(r.key) === key);
    const nowIso = new Date().toISOString();
    if (idx >= 0) {
      existingList[idx] = { ...existingList[idx], clearedMonthKey: monthKey, updatedAt: nowIso };
    } else {
      existingList.push({ key, name, creditLimit: 0, clearedMonthKey: monthKey, updatedAt: nowIso });
    }
    policy.updatedBy = caller.displayName;
    policy.updatedAt = nowIso;
    state.creditPolicy = policy;
    saveState(state);
    broadcastLiveEvent({
      module: 'credit_policy',
      action: 'credit_policy.ledger_cleared',
      targetId: key,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ policy });
  });

  // ---------------------------------------------------------------------------
  // AutoMail Policy (Daily SSR / Sales / Ledger / Overdue via Server SMTP)
  // ---------------------------------------------------------------------------
  const isSmtpConfigured = (): boolean =>
    Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());

  const ALLOWED_AUTOMAIL_FREQ = new Set<AutoMailFrequency>(['daily', 'weekly', 'monthly']);
  const ALLOWED_AUTOMAIL_DATE_SCOPES = new Set<AutoMailDateScope>(['today', 'month', 'last_30', 'all']);
  const ALLOWED_AUTOMAIL_RECIPIENT_TYPES = new Set<AutoMailRecipientType>(['customer', 'company', 'med_rep', 'management']);

  app.get('/api/erp/automail', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Administrator or Manager access required.' });
      return;
    }
    const state = loadState();
    res.json({
      rules: Array.isArray(state.autoMailRules) ? state.autoMailRules : [],
      logs: Array.isArray(state.autoMailLogs) ? state.autoMailLogs.slice(0, 150) : [],
      smtpConfigured: isSmtpConfigured(),
      smtpFromConfigured: Boolean(process.env.SMTP_FROM?.trim() || process.env.SMTP_USER?.trim()),
    });
  });

  app.post('/api/erp/automail/rules', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Administrator or Manager access required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const name = safeStr(body.name, 140);
    const email = safeStr(body.email, 180).toLowerCase();
    const reportTypeRaw = safeStr(body.reportType, 40) as AutoMailReportType;
    const freqRaw = safeStr(body.frequency, 20) as AutoMailFrequency;
    const recTypeRaw = safeStr(body.recipientType, 20) as AutoMailRecipientType;
    if (!name || !isValidEmail(email)) {
      res.status(400).json({ error: 'Valid recipient name and email address are required.' });
      return;
    }
    const reportType: AutoMailReportType = isAllowedAutoMailReportType(reportTypeRaw) ? reportTypeRaw : 'ssr';
    const dateScopeRaw = safeStr(body.dateScope, 20) as AutoMailDateScope;
    const dateScope: AutoMailDateScope | undefined = ALLOWED_AUTOMAIL_DATE_SCOPES.has(dateScopeRaw)
      ? dateScopeRaw
      : undefined;
    const frequency: AutoMailFrequency = ALLOWED_AUTOMAIL_FREQ.has(freqRaw) ? freqRaw : 'daily';
    const recipientType: AutoMailRecipientType = ALLOWED_AUTOMAIL_RECIPIENT_TYPES.has(recTypeRaw) ? recTypeRaw : 'customer';
    const nowIso = new Date().toISOString();
    const id = safeStr(body.id, 100) || `amp_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    const state = loadState();
    const rules = Array.isArray(state.autoMailRules) ? state.autoMailRules : [];
    const existingIdx = rules.findIndex((r) => r.id === id);
    const rule: AutoMailRecipientRule = {
      id,
      name,
      email,
      recipientType,
      companyFilter: (safeStr(body.companyFilter, 80) || 'ALL').toUpperCase(),
      partyFilter: safeStr(body.partyFilter, 120) || undefined,
      reportType,
      dateScope,
      frequency,
      active: body.active !== false,
      notes: safeStr(body.notes, 240) || undefined,
      lastSentAt: existingIdx >= 0 ? rules[existingIdx].lastSentAt : undefined,
      lastStatus: existingIdx >= 0 ? rules[existingIdx].lastStatus : undefined,
      createdAt: existingIdx >= 0 ? rules[existingIdx].createdAt : nowIso,
      updatedAt: nowIso,
    };
    state.autoMailRules =
      existingIdx >= 0
        ? rules.map((r, i) => (i === existingIdx ? rule : r))
        : [rule, ...rules].slice(0, 200);
    saveState(state);
    broadcastLiveEvent({
      module: 'automail_policy',
      action: 'automail.rule_saved',
      targetId: id,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.status(existingIdx >= 0 ? 200 : 201).json({ rule });
  });

  app.delete('/api/erp/automail/rules/:id', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Administrator or Manager access required.' });
      return;
    }
    const id = safeStr(req.params.id, 100);
    const state = loadState();
    const rules = Array.isArray(state.autoMailRules) ? state.autoMailRules : [];
    state.autoMailRules = rules.filter((r) => r.id !== id);
    saveState(state);
    res.json({ deleted: true });
  });

  app.post('/api/erp/automail/send', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Administrator or Manager access required.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'No email payloads supplied.' });
      return;
    }

    const state = loadState();
    const savedRules = Array.isArray(state.autoMailRules) ? state.autoMailRules : [];
    const savedRuleMap = new Map(savedRules.filter((r) => r.active).map((r) => [r.id, r]));
    const smtpReady = isSmtpConfigured();

    let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;
    const fromAddr = process.env.SMTP_FROM?.trim() || process.env.SMTP_USER?.trim() || '';
    if (smtpReady) {
      const port = Number(process.env.SMTP_PORT) || 587;
      transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST!.trim(),
        port,
        secure: port === 465,
        auth: {
          user: process.env.SMTP_USER!.trim(),
          pass: process.env.SMTP_PASS!.trim(),
        },
      });
    }

    const nowIso = new Date().toISOString();
    const newLogs: AutoMailSendLog[] = [];
    let sentCount = 0;
    let failedCount = 0;
    let notConfiguredCount = 0;

    for (const raw of rawItems.slice(0, 100)) {
      const it = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
      const ruleId = safeStr(it.ruleId, 100);
      // Security: Only deliver to active recipient emails saved in server policy (blocks arbitrary relay)
      const rule = savedRuleMap.get(ruleId);
      if (!rule || !isValidEmail(rule.email)) continue;

      const subject = stripHeaderCrlf(safeStr(it.subject, 200)) || `${rule.reportType.toUpperCase()} Report`;
      const textBody = typeof it.textBody === 'string' ? it.textBody.slice(0, 40000) : '';
      const htmlBody = typeof it.htmlBody === 'string' ? it.htmlBody.slice(0, 120000) : undefined;
      const attName = safeStr(it.attachmentFileName, 100).replace(/[^a-zA-Z0-9._-]+/g, '_') || 'report.csv';
      const attCsv = typeof it.attachmentCsv === 'string' ? it.attachmentCsv.slice(0, 2000000) : '';

      let status: AutoMailSendLog['status'] = 'smtp_not_configured';
      let msg = '';

      if (transporter) {
        try {
          await transporter.sendMail({
            from: fromAddr,
            to: rule.email,
            subject,
            text: textBody,
            html: htmlBody,
            attachments: attCsv
              ? [{ filename: attName.endsWith('.csv') ? attName : `${attName}.csv`, content: attCsv, contentType: 'text/csv; charset=utf-8' }]
              : undefined,
          });
          status = 'sent';
          sentCount += 1;
          msg = 'Delivered via server SMTP';
        } catch (err) {
          status = 'failed';
          failedCount += 1;
          msg = err instanceof Error ? err.message.slice(0, 180) : 'SMTP delivery failed';
        }
      } else {
        notConfiguredCount += 1;
        msg = 'Server SMTP env vars (SMTP_HOST/SMTP_USER/SMTP_PASS) not configured yet';
      }

      newLogs.push({
        id: `aml_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        ruleId: rule.id,
        recipientName: rule.name,
        recipientEmail: rule.email,
        reportType: rule.reportType,
        companyFilter: rule.companyFilter,
        subject,
        status,
        message: msg,
        sentAt: nowIso,
        actorName: caller.displayName,
      });

      const rIdx = savedRules.findIndex((r) => r.id === rule.id);
      if (rIdx >= 0) {
        savedRules[rIdx] = {
          ...savedRules[rIdx],
          lastSentAt: nowIso,
          lastStatus: status,
          updatedAt: nowIso,
        };
      }
    }

    state.autoMailRules = savedRules;
    const prevLogs = Array.isArray(state.autoMailLogs) ? state.autoMailLogs : [];
    state.autoMailLogs = [...newLogs, ...prevLogs].slice(0, 300);
    saveState(state);

    broadcastLiveEvent({
      module: 'automail_policy',
      action: 'automail.sent_batch',
      targetId: `${sentCount}/${newLogs.length}`,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({
      smtpConfigured: smtpReady,
      sentCount,
      failedCount,
      notConfiguredCount,
      logs: newLogs,
    });
  });

  // Manager / Admin: Save 30-minute auto-backup or manual backup bundle onto local server disk (.data/backups/)
  app.post('/api/erp/backup', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Manager or Administrator access required.' });
      return;
    }

    const bundle = req.body?.bundle as Record<string, unknown> | undefined;
    if (!bundle || typeof bundle !== 'object' || !bundle.data) {
      res.status(400).json({ error: 'Valid backup bundle payload required.' });
      return;
    }

    ensureDataDir();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const triggerSlug = bundle.trigger === 'manual' ? 'manual' : 'auto30m';
    const fileName = `erp-backup-${stamp}-${triggerSlug}.json`;
    const filePath = path.join(BACKUP_DIR, fileName);
    const jsonContent = JSON.stringify(bundle, null, 2);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, jsonContent, 'utf8');
    fs.renameSync(tmpPath, filePath);

    // Prune older backups beyond 48 latest files to keep local server tidy
    try {
      const files = fs
        .readdirSync(BACKUP_DIR)
        .filter((f) => isSafeBackupFileName(f))
        .sort()
        .reverse();
      for (const oldFile of files.slice(48)) {
        fs.unlinkSync(path.join(BACKUP_DIR, oldFile));
      }
    } catch {
      // ignore prune issues
    }

    const stat = fs.statSync(filePath);
    res.json({
      saved: true,
      backup: {
        fileName,
        createdAt: typeof bundle.createdAt === 'string' ? bundle.createdAt : new Date().toISOString(),
        sizeBytes: stat.size,
        totalRecords: Number(bundle.totalRecords || 0),
        trigger: typeof bundle.trigger === 'string' ? bundle.trigger : 'auto_30m',
        createdBy: typeof bundle.createdBy === 'string' ? bundle.createdBy : caller.displayName,
      },
    });
  });

  // Manager / Admin: List local server disk backups
  app.get('/api/erp/backups', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Manager or Administrator access required.' });
      return;
    }
    ensureDataDir();
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => isSafeBackupFileName(f))
      .sort()
      .reverse()
      .slice(0, 48);

    const backups = files.map((fileName) => {
      const fullPath = path.join(BACKUP_DIR, fileName);
      const stat = fs.statSync(fullPath);
      let createdAt = stat.mtime.toISOString();
      let totalRecords = 0;
      let trigger = fileName.includes('manual') ? 'manual' : 'auto_30m';
      let createdBy = 'ERP Server';
      try {
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as Record<string, unknown>;
        if (typeof parsed.createdAt === 'string') createdAt = parsed.createdAt;
        if (typeof parsed.totalRecords === 'number') totalRecords = parsed.totalRecords;
        if (typeof parsed.trigger === 'string') trigger = parsed.trigger;
        if (typeof parsed.createdBy === 'string') createdBy = parsed.createdBy;
      } catch {
        // fallback to stat metadata
      }
      return {
        fileName,
        createdAt,
        sizeBytes: stat.size,
        totalRecords,
        trigger,
        createdBy,
      };
    });

    res.json({ backups });
  });

  // Manager / Admin: Download specific local server backup file
  app.get('/api/erp/backups/:file', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Manager or Administrator access required.' });
      return;
    }
    const safeName = path.basename(String(req.params.file || ''));
    if (!isSafeBackupFileName(safeName)) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }
    const fullPath = path.join(BACKUP_DIR, safeName);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Backup file not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.sendFile(fullPath);
  });

  // Admin: Delete a local server backup file
  app.delete('/api/erp/backups/:file', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || caller.role !== 'admin') {
      res.status(403).json({ error: 'Administrator access required.' });
      return;
    }
    const safeName = path.basename(String(req.params.file || ''));
    if (!isSafeBackupFileName(safeName)) {
      res.status(400).json({ error: 'Invalid backup filename.' });
      return;
    }
    const fullPath = path.join(BACKUP_DIR, safeName);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    res.json({ deleted: true });
  });

  // Staff Session Mutation Queue (persisted to server mirror & queued for Firestore flush by Admin)
  app.post('/api/erp/mutate', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const collection = req.body?.collection as PendingMutation['collection'];
    const docId = typeof req.body?.docId === 'string' ? req.body.docId.trim().slice(0, 128) : '';
    const op: 'set' | 'update' = req.body?.op === 'update' ? 'update' : 'set';
    const data = req.body?.data;

    const employeeWritable = new Set(['bookerOrders', 'attendanceLogs', 'repLocations']);
    const managerWritable = new Set([
      'bookerOrders',
      'attendanceLogs',
      'repLocations',
      'itemRates',
      'investments',
      'salesReps',
      'salesRepTargets',
    ]);

    const allowedCols = caller.role === 'employee' ? employeeWritable : managerWritable;
    if (!allowedCols.has(collection) || !docId || !data || typeof data !== 'object') {
      res.status(403).json({ error: 'Operation not permitted for your role or invalid payload.' });
      return;
    }

    const state = loadState();
    const record: Record<string, unknown> = { ...(data as Record<string, unknown>) };

    // Apply immediately to workspace mirror so all connected staff see it
    if (collection === 'bookerOrders') {
      state.workspace.bookerOrders = upsertWorkspaceArrayItem(state.workspace.bookerOrders, 'id', docId, record, op);
    } else if (collection === 'attendanceLogs') {
      state.workspace.attendanceLogs = upsertWorkspaceArrayItem(state.workspace.attendanceLogs, 'id', docId, record, op);
    } else if (collection === 'repLocations') {
      state.workspace.repLocations = upsertWorkspaceArrayItem(state.workspace.repLocations, 'id', docId, record, op);
    } else if (collection === 'itemRates') {
      state.workspace.itemRates = upsertWorkspaceArrayItem(state.workspace.itemRates, 'id', docId, record, op);
    } else if (collection === 'investments') {
      state.workspace.investments = upsertWorkspaceArrayItem(state.workspace.investments, 'id', docId, record, op);
    } else if (collection === 'salesReps') {
      state.workspace.salesReps = upsertWorkspaceArrayItem(state.workspace.salesReps, 'id', docId, record, op);
    } else if (collection === 'salesRepTargets') {
      state.workspace.salesRepTargets = upsertWorkspaceArrayItem(state.workspace.salesRepTargets, 'id', docId, record, op);
    }

    const mutation: PendingMutation = {
      id: `mut_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      collection,
      docId,
      op,
      data: record,
      actorUid: caller.uid,
      actorName: caller.displayName,
      createdAt: new Date().toISOString(),
    };
    state.pendingMutations.push(mutation);
    saveState(state);
    broadcastLiveEvent({
      module: collection,
      action: `${collection}.${op}`,
      targetId: docId,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });

    res.json({ ok: true, mutationId: mutation.id });
  });

  // Warehouse Team / Manager / Admin: Save or Forward Stock Receipt to IT
  app.post('/api/erp/warehouse-receipts', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Warehouse, Manager, or Administrator access required.' });
      return;
    }

    const receipt = req.body?.receipt as Record<string, unknown> | undefined;
    const docId = receipt && typeof receipt.id === 'string' ? receipt.id.trim() : '';
    if (!receipt || !docId || !/^[a-zA-Z0-9_-]{3,80}$/.test(docId)) {
      res.status(400).json({ error: 'Valid warehouse receipt payload with id is required.' });
      return;
    }

    const state = loadState();
    state.workspace.warehouseReceipts = upsertWorkspaceArrayItem(
      state.workspace.warehouseReceipts,
      'id',
      docId,
      { ...receipt, orgId: 'atlas-hq' },
      'set'
    );

    // Queue for Firestore flush when saved by a username/password staff session
    if (caller.kind === 'staff') {
      const mutation: PendingMutation = {
        id: `mut_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        collection: 'warehouseReceipts',
        docId,
        op: 'set',
        data: { ...receipt, orgId: 'atlas-hq' },
        actorUid: caller.uid,
        actorName: caller.displayName,
        createdAt: new Date().toISOString(),
      };
      state.pendingMutations.push(mutation);
    }

    saveState(state);
    broadcastLiveEvent({
      module: 'warehouse',
      action: 'warehouse_receipt.save',
      targetId: docId,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ ok: true, id: docId });
  });

  // Salesman Mobile Cash Recovery: List (employee sees own; Computer Operator/Manager/Admin sees all)
  app.get('/api/erp/field-recoveries', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const state = loadState();
    const list = Array.isArray(state.workspace.fieldRecoveries)
      ? (state.workspace.fieldRecoveries as Array<Record<string, unknown>>)
      : [];
    const filtered =
      caller.role === 'employee'
        ? list.filter((r) => r.salesmanUid === caller.uid)
        : list;
    filtered.sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    res.json({ records: filtered });
  });

  // Salesman submits pending Cash / Bank / Cheque Recovery (Computer Operator must approve)
  app.post('/api/erp/field-recoveries', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const custName = typeof req.body?.custName === 'string' ? req.body.custName.trim().slice(0, 140) : '';
    const amount = Math.round((Number(req.body?.amount) || 0) * 100) / 100;
    if (!custName || amount <= 0) {
      res.status(400).json({ error: 'Party name and amount > 0 are required.' });
      return;
    }
    const pmRaw = req.body?.paymentMethod;
    const paymentMethod: 'cash' | 'bank_transfer' | 'cheque' =
      pmRaw === 'bank_transfer' || pmRaw === 'cheque' ? pmRaw : 'cash';
    const nowIso = new Date().toISOString();
    const id = `fr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const receiptRef = `FR-${nowIso.slice(2, 10).replace(/-/g, '')}-${String(Date.now()).slice(-4)}`;
    const state = loadState();
    const custCode = typeof req.body?.custCode === 'string' ? req.body.custCode.trim().slice(0, 40) : '';
    const areaCheck = assertEmployeePartyInAssignedAreas(state, caller, {
      custCode,
      custName,
      partyAddress: typeof req.body?.area === 'string' ? req.body.area.trim().slice(0, 120) : '',
    });
    if (!areaCheck.ok) {
      res.status(403).json({ error: areaCheck.error });
      return;
    }

    const record = {
      id,
      orgId: 'atlas-hq',
      receiptRef,
      collectionDate:
        typeof req.body?.collectionDate === 'string' && req.body.collectionDate.trim()
          ? req.body.collectionDate.trim().slice(0, 20)
          : nowIso.slice(0, 10),
      salesmanUid: caller.uid,
      salesmanName: caller.displayName,
      custCode: custCode || undefined,
      custName,
      invoiceNo: typeof req.body?.invoiceNo === 'string' ? req.body.invoiceNo.trim().slice(0, 60) : undefined,
      paymentMethod,
      referenceNo: typeof req.body?.referenceNo === 'string' ? req.body.referenceNo.trim().slice(0, 80) : undefined,
      amount,
      remarks: typeof req.body?.remarks === 'string' ? req.body.remarks.trim().slice(0, 300) : undefined,
      status: 'pending',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    state.workspace.fieldRecoveries = upsertWorkspaceArrayItem(
      state.workspace.fieldRecoveries,
      'id',
      id,
      record,
      'set'
    );
    saveState(state);
    broadcastLiveEvent({
      module: 'recovery',
      action: 'field_recovery.submit',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.status(201).json({ ok: true, record });
  });

  // ---------------------------------------------------------------------------
  // Field Tracking: Offline Route Breadcrumbs Sync, Shop Check-Ins & Alerts
  // ---------------------------------------------------------------------------
  const isValidCoord = (lat: unknown, lng: unknown): lat is number => {
    const la = Number(lat);
    const ln = Number(lng);
    return (
      Number.isFinite(la) &&
      Number.isFinite(ln) &&
      la >= -90 &&
      la <= 90 &&
      ln >= -180 &&
      ln <= 180 &&
      !(la === 0 && ln === 0)
    );
  };

  app.post('/api/erp/tracking/sync', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      breadcrumbs?: unknown[];
      checkIns?: unknown[];
      alerts?: unknown[];
    };
    const nowIso = new Date().toISOString();
    const state = loadState();
    if (!state.workspace) state.workspace = {};
    const isAdminOrMgr = caller.role === 'admin' || caller.role === 'manager';

    // 1. Breadcrumbs (deduplicate by id, enforce caller uid for employees)
    const existingBreadcrumbs = Array.isArray(state.workspace.routeBreadcrumbs)
      ? (state.workspace.routeBreadcrumbs as Array<Record<string, unknown>>)
      : [];
    const bcMap = new Map<string, Record<string, unknown>>();
    for (const item of existingBreadcrumbs) {
      if (item && typeof item.id === 'string') bcMap.set(item.id, item);
    }

    const incomingBreadcrumbs = Array.isArray(body.breadcrumbs) ? body.breadcrumbs.slice(0, 300) : [];
    let acceptedBreadcrumbs = 0;
    let latestForCaller: Record<string, unknown> | null = null;

    for (const raw of incomingBreadcrumbs) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const lat = Number(r.lat);
      const lng = Number(r.lng);
      if (!isValidCoord(lat, lng)) continue;
      const id = String(r.id || '').trim().slice(0, 100);
      if (!id) continue;
      const recordedAt = String(r.recordedAt || nowIso).slice(0, 40);
      const dateKey = String(r.dateKey || recordedAt.slice(0, 10)).slice(0, 10);
      const uid = isAdminOrMgr && typeof r.uid === 'string' && r.uid.trim() ? r.uid.trim() : caller.uid;
      const clean: Record<string, unknown> = {
        id,
        uid,
        repId: typeof r.repId === 'string' ? r.repId.slice(0, 80) : caller.repId || undefined,
        repName: String(r.repName || caller.displayName).trim().slice(0, 100),
        dateKey,
        recordedAt,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        accuracyMeters: Math.max(0, Math.round(Number(r.accuracyMeters) || 15)),
        speedKmh:
          typeof r.speedKmh === 'number' && Number.isFinite(r.speedKmh) && r.speedKmh >= 0
            ? Number(r.speedKmh.toFixed(1))
            : undefined,
        batteryPct:
          typeof r.batteryPct === 'number' && Number.isFinite(r.batteryPct)
            ? Math.max(0, Math.min(100, Math.round(r.batteryPct)))
            : undefined,
        batteryCharging: typeof r.batteryCharging === 'boolean' ? r.batteryCharging : undefined,
        networkType: typeof r.networkType === 'string' ? r.networkType.slice(0, 32) : undefined,
        isOnline: r.isOnline !== false,
        isMockSuspected: Boolean(r.isMockSuspected),
        isOutOfAssignedArea: Boolean(r.isOutOfAssignedArea),
        source: String(r.source || 'offline_sync').slice(0, 24),
        syncedAt: nowIso,
      };
      bcMap.set(id, clean);
      acceptedBreadcrumbs++;
      if (
        uid === caller.uid &&
        (!latestForCaller ||
          String(clean.recordedAt) >= String(latestForCaller.recordedAt || ''))
      ) {
        latestForCaller = clean;
      }
    }

    const mergedBreadcrumbs = Array.from(bcMap.values())
      .sort((a, b) => String(a.recordedAt || '').localeCompare(String(b.recordedAt || '')))
      .slice(-5000);
    state.workspace.routeBreadcrumbs = mergedBreadcrumbs;

    // Keep live repLocations fresh if this sync brings a newer point
    if (latestForCaller) {
      const existingLocs = Array.isArray(state.workspace.repLocations)
        ? (state.workspace.repLocations as Array<Record<string, unknown>>)
        : [];
      const currLoc = existingLocs.find((l) => String(l.uid || '') === caller.uid);
      if (
        !currLoc ||
        String(latestForCaller.recordedAt) >= String(currLoc.lastPingAt || '')
      ) {
        state.workspace.repLocations = upsertWorkspaceArrayItem(
          existingLocs,
          'uid',
          caller.uid,
          {
            id: caller.uid,
            orgId: 'atlas-hq',
            uid: caller.uid,
            userRole: caller.role,
            repId: latestForCaller.repId || currLoc?.repId || undefined,
            repName: latestForCaller.repName || caller.displayName,
            lat: latestForCaller.lat,
            lng: latestForCaller.lng,
            accuracyMeters: latestForCaller.accuracyMeters,
            speedKmh: latestForCaller.speedKmh,
            isAtHome: Boolean(currLoc?.isAtHome ?? false),
            distanceFromHomeMeters: currLoc?.distanceFromHomeMeters,
            workStatus: currLoc?.workStatus || 'field_work',
            batteryPct: latestForCaller.batteryPct ?? currLoc?.batteryPct,
            batteryCharging: latestForCaller.batteryCharging ?? currLoc?.batteryCharging,
            networkType: latestForCaller.networkType ?? currLoc?.networkType,
            isOnline: latestForCaller.isOnline !== false,
            lastPingAt: latestForCaller.recordedAt,
            dateKey: latestForCaller.dateKey,
          },
          'set'
        );
      }
    }

    // 2. Shop Check-Ins
    const existingCheckIns = Array.isArray(state.workspace.shopCheckIns)
      ? (state.workspace.shopCheckIns as Array<Record<string, unknown>>)
      : [];
    const ciMap = new Map<string, Record<string, unknown>>();
    for (const item of existingCheckIns) {
      if (item && typeof item.id === 'string') ciMap.set(item.id, item);
    }

    const incomingCheckIns = Array.isArray(body.checkIns) ? body.checkIns.slice(0, 150) : [];
    let acceptedCheckIns = 0;
    const validOutcomes = new Set(['in_progress', 'ordered', 'recovery', 'no_order']);

    for (const raw of incomingCheckIns) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const id = String(r.id || '').trim().slice(0, 100);
      const custName = String(r.custName || '').trim().slice(0, 140);
      const lat = Number(r.lat);
      const lng = Number(r.lng);
      if (!id || !custName || !isValidCoord(lat, lng)) continue;
      const checkInAt = String(r.checkInAt || nowIso).slice(0, 40);
      const checkOutAt = typeof r.checkOutAt === 'string' ? r.checkOutAt.slice(0, 40) : undefined;
      const outcomeRaw = String(r.outcome || 'in_progress');
      const outcome = validOutcomes.has(outcomeRaw) ? outcomeRaw : 'in_progress';
      const uid = isAdminOrMgr && typeof r.uid === 'string' && r.uid.trim() ? r.uid.trim() : caller.uid;

      const clean: Record<string, unknown> = {
        id,
        uid,
        repId: typeof r.repId === 'string' ? r.repId.slice(0, 80) : caller.repId || undefined,
        repName: String(r.repName || caller.displayName).trim().slice(0, 100),
        dateKey: String(r.dateKey || checkInAt.slice(0, 10)).slice(0, 10),
        custCode: typeof r.custCode === 'string' ? r.custCode.slice(0, 40) : undefined,
        custName,
        partyAddress: typeof r.partyAddress === 'string' ? r.partyAddress.slice(0, 200) : undefined,
        checkInAt,
        checkOutAt,
        durationMinutes:
          typeof r.durationMinutes === 'number' && Number.isFinite(r.durationMinutes)
            ? Math.max(0, Math.round(r.durationMinutes))
            : undefined,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        accuracyMeters: Math.max(0, Math.round(Number(r.accuracyMeters) || 15)),
        outcome,
        noOrderReason: typeof r.noOrderReason === 'string' ? r.noOrderReason.slice(0, 120) : undefined,
        notes: typeof r.notes === 'string' ? r.notes.slice(0, 300) : undefined,
        orderRef: typeof r.orderRef === 'string' ? r.orderRef.slice(0, 80) : undefined,
        isOutOfAssignedArea: Boolean(r.isOutOfAssignedArea),
        syncedFromOffline: Boolean(r.syncedFromOffline),
        syncedAt: nowIso,
      };
      ciMap.set(id, clean);
      acceptedCheckIns++;
    }

    state.workspace.shopCheckIns = Array.from(ciMap.values())
      .sort((a, b) => String(b.checkInAt || '').localeCompare(String(a.checkInAt || '')))
      .slice(0, 2000);

    // 3. Alerts
    const existingAlerts = Array.isArray(state.workspace.trackingAlerts)
      ? (state.workspace.trackingAlerts as Array<Record<string, unknown>>)
      : [];
    const alMap = new Map<string, Record<string, unknown>>();
    for (const item of existingAlerts) {
      if (item && typeof item.id === 'string') alMap.set(item.id, item);
    }

    const incomingAlerts = Array.isArray(body.alerts) ? body.alerts.slice(0, 100) : [];
    let acceptedAlerts = 0;
    const validAlertTypes = new Set([
      'gps_off',
      'fake_gps_suspected',
      'low_battery',
      'area_breach',
      'idle_too_long',
      'net_offline',
    ]);

    for (const raw of incomingAlerts) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const id = String(r.id || '').trim().slice(0, 100);
      const alertType = String(r.alertType || '');
      const message = String(r.message || '').trim().slice(0, 260);
      if (!id || !validAlertTypes.has(alertType) || !message) continue;
      const prev = alMap.get(id);
      const createdAt = String(r.createdAt || nowIso).slice(0, 40);
      const uid = isAdminOrMgr && typeof r.uid === 'string' && r.uid.trim() ? r.uid.trim() : caller.uid;

      const clean: Record<string, unknown> = {
        id,
        uid,
        repId: typeof r.repId === 'string' ? r.repId.slice(0, 80) : caller.repId || undefined,
        repName: String(r.repName || caller.displayName).trim().slice(0, 100),
        dateKey: String(r.dateKey || createdAt.slice(0, 10)).slice(0, 10),
        createdAt,
        alertType,
        severity: r.severity === 'critical' ? 'critical' : 'warning',
        message,
        lat: isValidCoord(r.lat, r.lng) ? Number(Number(r.lat).toFixed(6)) : undefined,
        lng: isValidCoord(r.lat, r.lng) ? Number(Number(r.lng).toFixed(6)) : undefined,
        batteryPct:
          typeof r.batteryPct === 'number' && Number.isFinite(r.batteryPct)
            ? Math.max(0, Math.min(100, Math.round(r.batteryPct)))
            : undefined,
        resolved: Boolean(prev?.resolved ?? r.resolved ?? false),
        resolvedAt: prev?.resolvedAt ?? (r.resolvedAt ? String(r.resolvedAt).slice(0, 40) : undefined),
        resolvedBy: prev?.resolvedBy ?? (r.resolvedBy ? String(r.resolvedBy).slice(0, 100) : undefined),
        syncedAt: nowIso,
      };
      alMap.set(id, clean);
      acceptedAlerts++;
    }

    state.workspace.trackingAlerts = Array.from(alMap.values())
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 1000);

    saveState(state);
    broadcastLiveEvent({
      module: 'tracking',
      action: 'tracking.sync',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });

    res.json({
      ok: true,
      acceptedBreadcrumbs,
      acceptedCheckIns,
      acceptedAlerts,
      syncedAt: nowIso,
    });
  });

  app.get('/api/erp/tracking/summary', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const state = loadState();
    const ws = state.workspace || {};
    const isAdminOrMgr = caller.role === 'admin' || caller.role === 'manager';
    const dateFilter =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : '';
    const uidFilter =
      isAdminOrMgr && typeof req.query.uid === 'string' && req.query.uid.trim() && req.query.uid !== 'ALL'
        ? req.query.uid.trim()
        : isAdminOrMgr
          ? ''
          : caller.uid;

    const filterRows = (arr: unknown) => {
      const list = Array.isArray(arr) ? (arr as Array<Record<string, unknown>>) : [];
      return list.filter((row) => {
        if (uidFilter && String(row.uid || '') !== uidFilter) return false;
        if (dateFilter && String(row.dateKey || '') !== dateFilter) return false;
        return true;
      });
    };

    const breadcrumbs = filterRows(ws.routeBreadcrumbs);
    const checkIns = filterRows(ws.shopCheckIns);
    const alerts = filterRows(ws.trackingAlerts);

    res.json({
      date: dateFilter || null,
      uid: uidFilter || null,
      breadcrumbs,
      checkIns,
      alerts,
    });
  });

  app.post('/api/erp/tracking/alerts/:id/resolve', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (caller.role !== 'admin' && caller.role !== 'manager') {
      res.status(403).json({ error: 'Only Admin or Manager can resolve tracking alerts.' });
      return;
    }

    const alertId = String(req.params.id || '').trim();
    const state = loadState();
    const alerts = Array.isArray(state.workspace?.trackingAlerts)
      ? (state.workspace.trackingAlerts as Array<Record<string, unknown>>)
      : [];
    const idx = alerts.findIndex((a) => String(a.id || '') === alertId);
    if (idx === -1) {
      res.status(404).json({ error: 'Tracking alert not found.' });
      return;
    }

    const nowIso = new Date().toISOString();
    alerts[idx] = {
      ...alerts[idx],
      resolved: true,
      resolvedAt: nowIso,
      resolvedBy: caller.displayName,
    };
    state.workspace.trackingAlerts = alerts;
    saveState(state);
    broadcastLiveEvent({
      module: 'tracking',
      action: 'tracking.alert_resolve',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ ok: true, alert: alerts[idx] });
  });

  // Computer Operator / Manager / Admin approves or rejects pending Salesman Cash Recovery
  app.post('/api/erp/field-recoveries/:id/decision', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Computer Operator, Manager, or Administrator access required.' });
      return;
    }
    const targetId = String(req.params.id || '').trim();
    const decision = req.body?.decision === 'rejected' ? 'rejected' : 'approved';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
    const state = loadState();
    const list = Array.isArray(state.workspace.fieldRecoveries)
      ? (state.workspace.fieldRecoveries as Array<Record<string, unknown>>)
      : [];
    const idx = list.findIndex((r) => r.id === targetId);
    if (idx < 0) {
      res.status(404).json({ error: 'Field recovery record not found.' });
      return;
    }
    if (String(list[idx].status || 'pending') !== 'pending') {
      res.status(409).json({ error: 'This field recovery request has already been reviewed.' });
      return;
    }
    const nowIso = new Date().toISOString();
    list[idx] = {
      ...list[idx],
      status: decision,
      reviewedBy: caller.uid,
      reviewedByName: caller.displayName,
      reviewedAt: nowIso,
      reviewNote: note || undefined,
      updatedAt: nowIso,
    };
    state.workspace.fieldRecoveries = list;
    saveState(state);
    broadcastLiveEvent({
      module: 'recovery',
      action: `field_recovery.${decision}`,
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ ok: true, record: list[idx] });
  });

  // Staff / Manager / Admin / MR: Submit pending invoice-wise sales returns (queued for Firestore flush)
  app.post('/api/erp/returns/create-batch', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const incoming = Array.isArray(req.body?.records) ? (req.body.records as Array<Record<string, unknown>>).slice(0, 80) : [];
    if (incoming.length === 0) {
      res.status(400).json({ error: 'At least one return record is required.' });
      return;
    }

    const state = loadState();
    const nowIso = new Date().toISOString();
    let createdCount = 0;

    for (const raw of incoming) {
      const id = typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(raw.id.trim())
        ? raw.id.trim()
        : `ret_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const record = {
        ...raw,
        id,
        orgId: 'atlas-hq',
        status: 'pending',
        erpAdjusted: false,
        createdBy: caller.uid,
        createdByName: caller.displayName,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      state.workspace.pharmaReturns = upsertWorkspaceArrayItem(
        state.workspace.pharmaReturns,
        'id',
        id,
        record,
        'set'
      );
      if (caller.kind === 'staff') {
        state.pendingMutations.push({
          id: `mut_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
          collection: 'pharmaReturns',
          docId: id,
          op: 'set',
          data: record,
          actorUid: caller.uid,
          actorName: caller.displayName,
          createdAt: nowIso,
        });
      }
      createdCount += 1;
    }

    saveState(state);
    broadcastLiveEvent({
      module: 'warehouse',
      action: 'sales_return.invoice_wise_create',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.status(201).json({ ok: true, createdCount });
  });

  // Warehouse Team / Manager / Admin: Approve Return Summary item(s) with batch edits, cancel/delete, FIFO shortage & party ledger credit note
  app.post('/api/erp/returns/summary-approve', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Warehouse, Manager, or Administrator access required.' });
      return;
    }

    const updates = Array.isArray(req.body?.updates) ? (req.body.updates as Array<Record<string, unknown>>) : [];
    const creditNotes = Array.isArray(req.body?.creditNotes) ? (req.body.creditNotes as Array<Record<string, unknown>>) : [];
    if (updates.length === 0) {
      res.status(400).json({ error: 'At least one return update is required.' });
      return;
    }

    const state = loadState();
    const nowIso = new Date().toISOString();
    let appliedUpdates = 0;

    for (const upd of updates) {
      const returnId = typeof upd.id === 'string' ? upd.id.trim() : '';
      if (!returnId || !/^[a-zA-Z0-9_-]{3,80}$/.test(returnId)) continue;
      const patch = {
        ...upd,
        orgId: 'atlas-hq',
        updatedAt: nowIso,
      };
      state.workspace.pharmaReturns = upsertWorkspaceArrayItem(
        state.workspace.pharmaReturns,
        'id',
        returnId,
        patch,
        'update'
      );
      if (caller.kind === 'staff') {
        state.pendingMutations.push({
          id: `mut_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
          collection: 'pharmaReturns',
          docId: returnId,
          op: 'update',
          data: patch,
          actorUid: caller.uid,
          actorName: caller.displayName,
          createdAt: nowIso,
        });
      }
      appliedUpdates += 1;
    }

    for (const note of creditNotes) {
      const noteId = typeof note.id === 'string' ? note.id.trim() : '';
      if (!noteId || !/^[a-zA-Z0-9_-]{3,80}$/.test(noteId)) continue;
      const noteRecord = {
        ...note,
        orgId: 'atlas-hq',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      state.workspace.partyLedgerNotes = upsertWorkspaceArrayItem(
        state.workspace.partyLedgerNotes,
        'id',
        noteId,
        noteRecord,
        'set'
      );
      if (caller.kind === 'staff') {
        state.pendingMutations.push({
          id: `mut_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
          collection: 'partyLedgerNotes',
          docId: noteId,
          op: 'set',
          data: noteRecord,
          actorUid: caller.uid,
          actorName: caller.displayName,
          createdAt: nowIso,
        });
      }
    }

    saveState(state);
    broadcastLiveEvent({
      module: 'warehouse',
      action: 'warehouse_return_summary.approve',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ ok: true, appliedUpdates, postedNotes: creditNotes.length });
  });

  // Transactional CCV Actions for Staff Username/Password sessions (enforces 1-Invoice = 1-CCV & Handover locks)
  app.post('/api/erp/ccv/action', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || caller.role === 'employee') {
      res.status(403).json({ error: 'Manager or Administrator access required for CCV operations.' });
      return;
    }

    const op = String(req.body?.op || '');
    const state = loadState();
    const ws = state.workspace;
    ws.ccvs = Array.isArray(ws.ccvs) ? ws.ccvs : [];
    ws.ccvInvoiceLocks = Array.isArray(ws.ccvInvoiceLocks) ? ws.ccvInvoiceLocks : [];
    ws.ccvNotifications = Array.isArray(ws.ccvNotifications) ? ws.ccvNotifications : [];
    ws.ccvCounters = ws.ccvCounters && typeof ws.ccvCounters === 'object' ? ws.ccvCounters : {};
    const ccvPerms = caller.ccvPermissions as CCVPermissionKey[] | undefined;
    const nowIso = new Date().toISOString();

    try {
      if (op === 'create') {
        const hasCreatePerm =
          caller.role === 'admin' ||
          (Array.isArray(ccvPerms) && ccvPerms.length > 0 ? ccvPerms.includes('ccv_create') : true);
        if (!hasCreatePerm) {
          throw new Error('Permission denied: "ccv_create" permission is required.');
        }
        const input = (req.body?.input || {}) as {
          ccvDate?: string;
          area?: string;
          salesmanId?: string;
          salesmanCode?: string;
          salesmanName?: string;
          remarks?: string;
          status?: 'Draft' | 'Generated' | 'Sent to Warehouse';
          invoices?: CCVInvoiceRef[];
        };
        const masterSalesmen = Array.isArray(ws.salesmen) ? ws.salesmen : [];
        let resolvedSalesmanId = input.salesmanId;
        let resolvedSalesmanCode = input.salesmanCode;
        let resolvedSalesmanName = String(input.salesmanName || 'Unassigned').slice(0, 100);
        if (masterSalesmen.length > 0 && (input.salesmanId || (input.salesmanName && input.salesmanName !== 'Unassigned'))) {
          const validSm = validateSalesmanSelection(
            input.salesmanId || input.salesmanCode || input.salesmanName,
            masterSalesmen,
            { required: true, allowInactive: false, label: 'CCV Salesman' }
          );
          if (validSm) {
            resolvedSalesmanId = validSm.id;
            resolvedSalesmanCode = validSm.salesmanCode;
            resolvedSalesmanName = validSm.name;
          }
        }
        const invoices = Array.isArray(input.invoices) ? input.invoices : [];
        assertNoDuplicateLockedInvoices(invoices, ws.ccvInvoiceLocks, ws.ccvs);
        const ccvDate = String(input.ccvDate || nowIso.slice(0, 10)).slice(0, 20);
        const yearNum = Math.max(2000, Math.min(2100, Number(ccvDate.slice(0, 4)) || new Date().getFullYear()));
        const maxSeqFromCcvs = ws.ccvs
          .filter((c) => c.year === yearNum)
          .reduce((mx, c) => Math.max(mx, Number(c.sequence) || 0), 0);
        const prevSeq = Math.max(Number(ws.ccvCounters[String(yearNum)] || 0), maxSeqFromCcvs);
        const nextSeq = prevSeq + 1;
        ws.ccvCounters[String(yearNum)] = nextSeq;
        const ccvNumber = formatCcvNumber(yearNum, nextSeq);
        const ccvId = `ccv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const status = input.status === 'Draft' || input.status === 'Sent to Warehouse' ? input.status : 'Generated';
        const cleanInvoices = invoices.map((inv) => ({
          ...inv,
          lockId: inv.lockId || makeCcvLockDocId(inv.invoiceKey),
        }));
        const totalAmount = Number(cleanInvoices.reduce((s, i) => s + (Number(i.amount) || 0), 0).toFixed(2));
        const totalUnits = cleanInvoices.reduce((s, i) => s + (i.items || []).reduce((ls, l) => ls + (Number(l.qty) || 0), 0), 0);
        const totalBonus = cleanInvoices.reduce((s, i) => s + (i.items || []).reduce((ls, l) => ls + (Number(l.bonus) || 0), 0), 0);

        const ccvDoc: CCVDocument = {
          id: ccvId,
          orgId: 'atlas-hq',
          ccvNumber,
          year: yearNum,
          sequence: nextSeq,
          ccvDate,
          area: String(input.area || 'All Areas').slice(0, 120),
          salesmanId: resolvedSalesmanId,
          salesmanCode: resolvedSalesmanCode,
          salesmanName: resolvedSalesmanName,
          remarks: input.remarks ? String(input.remarks).slice(0, 500) : undefined,
          status,
          isLocked: false,
          invoices: cleanInvoices,
          invoiceCount: cleanInvoices.length,
          totalAmount,
          totalUnits,
          totalBonus,
          sentToWarehouseAt: status !== 'Draft' ? nowIso : undefined,
          deliveredToWarehouseAt: status !== 'Draft' ? nowIso : undefined,
          auditTrail: [
            {
              id: `aud_${Date.now()}`,
              action: status === 'Draft' ? 'create' : 'generate',
              actorUid: caller.uid,
              actorName: caller.displayName,
              actorRole: caller.role,
              at: nowIso,
              details: `${status} created with ${cleanInvoices.length} invoice(s).`,
            },
          ],
          createdBy: caller.uid,
          createdByName: caller.displayName,
        };
        ws.ccvs.unshift(ccvDoc);
        for (const inv of cleanInvoices) {
          ws.ccvInvoiceLocks.push({
            id: inv.lockId,
            orgId: 'atlas-hq',
            invoiceKey: inv.invoiceKey,
            invoiceNo: inv.invoiceNo,
            source: inv.source,
            invoiceId: inv.invoiceId,
            ccvId,
            ccvNumber,
            ccvStatus: status,
            lockedByUid: caller.uid,
            lockedAt: nowIso,
          });
        }
        let notification: CCVNotification | undefined;
        if (status !== 'Draft') {
          notification = {
            id: `ccvn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            orgId: 'atlas-hq',
            ccvId,
            ccvNumber,
            area: ccvDoc.area,
            salesmanName: ccvDoc.salesmanName,
            invoiceCount: ccvDoc.invoiceCount,
            totalAmount: ccvDoc.totalAmount,
            message: `${ccvNumber} has been created. Area: ${ccvDoc.area}, Salesman: ${ccvDoc.salesmanName}, Invoices: ${ccvDoc.invoiceCount}.`,
            status: 'delivered',
            sentAt: nowIso,
            deliveredAt: nowIso,
            createdBy: caller.uid,
          };
          ws.ccvNotifications.unshift(notification);
        }
        saveState(state);
        res.json({ ccv: ccvDoc, notification });
        return;
      }

      const ccvId = String(req.body?.ccvId || '');
      const idx = ws.ccvs.findIndex((c) => c.id === ccvId);
      if (op !== 'mark_seen' && idx < 0) {
        res.status(404).json({ error: 'CCV not found.' });
        return;
      }

      if (op === 'mark_seen') {
        const notifId = String(req.body?.notificationId || '');
        const nIdx = ws.ccvNotifications.findIndex((n) => n.id === notifId);
        if (nIdx >= 0) {
          ws.ccvNotifications[nIdx] = {
            ...ws.ccvNotifications[nIdx],
            status: 'seen',
            deliveredAt: ws.ccvNotifications[nIdx].deliveredAt || nowIso,
            seenAt: ws.ccvNotifications[nIdx].seenAt || nowIso,
            seenByUid: caller.uid,
            seenByName: caller.displayName,
          };
        }
        if (idx >= 0 && !ws.ccvs[idx].seenByWarehouseAt) {
          ws.ccvs[idx] = { ...ws.ccvs[idx], seenByWarehouseAt: nowIso, deliveredToWarehouseAt: ws.ccvs[idx].deliveredToWarehouseAt || nowIso };
        }
        saveState(state);
        res.json({ notification: nIdx >= 0 ? ws.ccvNotifications[nIdx] : null });
        return;
      }

      const current = ws.ccvs[idx];

      if (op === 'edit') {
        const input = (req.body?.input || {}) as {
          ccvDate: string;
          area: string;
          salesmanName: string;
          remarks?: string;
          status: 'Draft' | 'Generated' | 'Sent to Warehouse';
          invoices: CCVInvoiceRef[];
        };
        validateCcvTransition({ ccv: current, operation: 'edit', actorRole: caller.role, ccvPermissions: ccvPerms });
        assertNoDuplicateLockedInvoices(input.invoices, ws.ccvInvoiceLocks, ws.ccvs, current.id);
        const cleanInvoices = input.invoices.map((inv) => ({ ...inv, lockId: inv.lockId || makeCcvLockDocId(inv.invoiceKey) }));
        ws.ccvInvoiceLocks = ws.ccvInvoiceLocks.filter((l) => l.ccvId !== current.id);
        for (const inv of cleanInvoices) {
          ws.ccvInvoiceLocks.push({
            id: inv.lockId,
            orgId: 'atlas-hq',
            invoiceKey: inv.invoiceKey,
            invoiceNo: inv.invoiceNo,
            source: inv.source,
            invoiceId: inv.invoiceId,
            ccvId: current.id,
            ccvNumber: current.ccvNumber,
            ccvStatus: input.status,
            lockedByUid: caller.uid,
            lockedAt: nowIso,
          });
        }
        const totalAmount = Number(cleanInvoices.reduce((s, i) => s + (Number(i.amount) || 0), 0).toFixed(2));
        const totalUnits = cleanInvoices.reduce((s, i) => s + (i.items || []).reduce((ls, l) => ls + (Number(l.qty) || 0), 0), 0);
        const totalBonus = cleanInvoices.reduce((s, i) => s + (i.items || []).reduce((ls, l) => ls + (Number(l.bonus) || 0), 0), 0);
        const updated: CCVDocument = {
          ...current,
          ccvDate: input.ccvDate || current.ccvDate,
          area: input.area || current.area,
          salesmanName: input.salesmanName || current.salesmanName,
          remarks: input.remarks,
          status: input.status,
          invoices: cleanInvoices,
          invoiceCount: cleanInvoices.length,
          totalAmount,
          totalUnits,
          totalBonus,
          auditTrail: [
            ...(current.auditTrail || []),
            {
              id: `aud_${Date.now()}`,
              action: 'edit',
              actorUid: caller.uid,
              actorName: caller.displayName,
              actorRole: caller.role,
              at: nowIso,
              details: `Edited ${current.ccvNumber} (${cleanInvoices.length} inv).`,
            },
          ],
        };
        let notification: CCVNotification | undefined;
        if (input.status !== 'Draft' && !current.sentToWarehouseAt) {
          updated.sentToWarehouseAt = nowIso;
          updated.deliveredToWarehouseAt = nowIso;
          notification = {
            id: `ccvn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            orgId: 'atlas-hq',
            ccvId: updated.id,
            ccvNumber: updated.ccvNumber,
            area: updated.area,
            salesmanName: updated.salesmanName,
            invoiceCount: updated.invoiceCount,
            totalAmount: updated.totalAmount,
            message: `${updated.ccvNumber} has been created. Area: ${updated.area}, Salesman: ${updated.salesmanName}, Invoices: ${updated.invoiceCount}.`,
            status: 'delivered',
            sentAt: nowIso,
            deliveredAt: nowIso,
            createdBy: caller.uid,
          };
          ws.ccvNotifications.unshift(notification);
        }
        ws.ccvs[idx] = updated;
        saveState(state);
        res.json({ ccv: updated, notification });
        return;
      }

      if (op === 'warehouse_status') {
        const nextStatus = req.body?.nextStatus as 'Sent to Warehouse' | 'Received' | 'Picking' | 'Ready';
        const opKey =
          nextStatus === 'Received'
            ? 'warehouse_received'
            : nextStatus === 'Picking'
              ? 'warehouse_picking'
              : nextStatus === 'Ready'
                ? 'warehouse_ready'
                : 'send_warehouse';
        validateCcvTransition({ ccv: current, operation: opKey, actorRole: caller.role, ccvPermissions: ccvPerms });
        const updated: CCVDocument = {
          ...current,
          status: nextStatus,
          receivedAt: nextStatus === 'Received' || nextStatus === 'Picking' || nextStatus === 'Ready' ? current.receivedAt || nowIso : current.receivedAt,
          pickingStartedAt: nextStatus === 'Picking' || nextStatus === 'Ready' ? current.pickingStartedAt || nowIso : current.pickingStartedAt,
          readyAt: nextStatus === 'Ready' ? nowIso : current.readyAt,
          seenByWarehouseAt: current.seenByWarehouseAt || nowIso,
          auditTrail: [
            ...(current.auditTrail || []),
            {
              id: `aud_${Date.now()}`,
              action: opKey,
              actorUid: caller.uid,
              actorName: caller.displayName,
              actorRole: caller.role,
              at: nowIso,
              details: `Warehouse status updated to ${nextStatus}`,
            },
          ],
        };
        ws.ccvs[idx] = updated;
        ws.ccvInvoiceLocks = ws.ccvInvoiceLocks.map((l) => (l.ccvId === current.id ? { ...l, ccvStatus: nextStatus } : l));
        saveState(state);
        res.json({ ccv: updated });
        return;
      }

      if (op === 'handover') {
        validateCcvTransition({ ccv: current, operation: 'handover', actorRole: caller.role, ccvPermissions: ccvPerms });
        const h = (req.body?.handover || {}) as {
          receiverName: string;
          receiverType: 'salesman' | 'staff' | 'custom';
          receiverMobile?: string;
          signatureDataUrl?: string;
          receivingPhotoDataUrl?: string;
          otpCode?: string;
          remarks?: string;
        };
        if (!h.receiverName?.trim()) throw new Error('Receiver name is required.');
        const safeSig =
          h.signatureDataUrl && /^data:image\/(jpeg|jpg|png|webp);base64,/.test(h.signatureDataUrl) && h.signatureDataUrl.length <= 88000
            ? h.signatureDataUrl
            : undefined;
        const safePhoto =
          h.receivingPhotoDataUrl && /^data:image\/(jpeg|jpg|png|webp);base64,/.test(h.receivingPhotoDataUrl) && h.receivingPhotoDataUrl.length <= 155000
            ? h.receivingPhotoDataUrl
            : undefined;
        const safeOtp = h.otpCode?.trim() || undefined;
        const proofType =
          safeSig && safePhoto ? 'both' : safeSig ? 'signature' : safePhoto ? 'photo' : safeOtp ? 'otp' : 'none';
        const updated: CCVDocument = {
          ...current,
          status: 'Handed Over',
          isLocked: true,
          handover: {
            receiverName: h.receiverName.trim(),
            receiverType: h.receiverType || 'salesman',
            receiverMobile: h.receiverMobile?.trim() || undefined,
            signatureDataUrl: safeSig,
            receivingPhotoDataUrl: safePhoto,
            receivingProofType: proofType,
            otpCode: safeOtp,
            handoverAt: nowIso,
            handedOverByUid: caller.uid,
            handedOverByName: caller.displayName,
            remarks: h.remarks?.trim() || undefined,
          },
          auditTrail: [
            ...(current.auditTrail || []),
            {
              id: `aud_${Date.now()}`,
              action: 'handover',
              actorUid: caller.uid,
              actorName: caller.displayName,
              actorRole: caller.role,
              at: nowIso,
              details: `Handed Over to ${h.receiverName.trim()}; CCV locked.`,
            },
          ],
        };
        ws.ccvs[idx] = updated;
        ws.ccvInvoiceLocks = ws.ccvInvoiceLocks.map((l) => (l.ccvId === current.id ? { ...l, ccvStatus: 'Handed Over' } : l));
        const closedInvIds = new Set(
          (updated.invoices || [])
            .filter((i) => i.source === 'manual_invoice' && i.invoiceId)
            .map((i) => i.invoiceId as string)
        );
        if (closedInvIds.size > 0 && Array.isArray(ws.invoices)) {
          ws.invoices = ws.invoices.map((inv) => {
            if (!inv || typeof inv !== 'object') return inv;
            const rec = inv as Record<string, unknown>;
            return typeof rec.id === 'string' && closedInvIds.has(rec.id)
              ? { ...rec, ccv: updated.ccvNumber }
              : inv;
          });
        }
        saveState(state);
        res.json({ ccv: updated });
        return;
      }

      if (op === 'cancel') {
        const reason = String(req.body?.reason || '').trim();
        validateCcvTransition({ ccv: current, operation: 'cancel', actorRole: caller.role, ccvPermissions: ccvPerms, reason });
        const updated: CCVDocument = {
          ...current,
          status: 'Cancelled',
          isLocked: false,
          cancelledAt: nowIso,
          cancelledBy: caller.uid,
          cancellationReason: reason,
          auditTrail: [
            ...(current.auditTrail || []),
            {
              id: `aud_${Date.now()}`,
              action: 'cancel',
              actorUid: caller.uid,
              actorName: caller.displayName,
              actorRole: caller.role,
              at: nowIso,
              reason,
              details: `Cancelled ${current.ccvNumber}; released locks.`,
            },
          ],
        };
        ws.ccvs[idx] = updated;
        ws.ccvInvoiceLocks = ws.ccvInvoiceLocks.filter((l) => l.ccvId !== current.id);
        const cancelledInvIds = new Set(
          (updated.invoices || [])
            .filter((i) => i.source === 'manual_invoice' && i.invoiceId)
            .map((i) => i.invoiceId as string)
        );
        if (cancelledInvIds.size > 0 && Array.isArray(ws.invoices)) {
          ws.invoices = ws.invoices.map((inv) => {
            if (!inv || typeof inv !== 'object') return inv;
            const rec = inv as Record<string, unknown>;
            return typeof rec.id === 'string' && cancelledInvIds.has(rec.id)
              ? { ...rec, ccv: '' }
              : inv;
          });
        }
        saveState(state);
        res.json({ ccv: updated });
        return;
      }

      if (op === 'reopen') {
        const reason = String(req.body?.reason || '').trim();
        validateCcvTransition({ ccv: current, operation: 'reopen', actorRole: caller.role, ccvPermissions: ccvPerms, reason });
        const updated: CCVDocument = {
          ...current,
          status: 'Ready',
          isLocked: false,
          reopenedAt: nowIso,
          reopenedBy: caller.uid,
          reopenReason: reason,
          auditTrail: [
            ...(current.auditTrail || []),
            {
              id: `aud_${Date.now()}`,
              action: 'reopen',
              actorUid: caller.uid,
              actorName: caller.displayName,
              actorRole: caller.role,
              at: nowIso,
              reason,
              details: `Reopened locked ${current.ccvNumber} back to Ready.`,
            },
          ],
        };
        ws.ccvs[idx] = updated;
        ws.ccvInvoiceLocks = ws.ccvInvoiceLocks.map((l) => (l.ccvId === current.id ? { ...l, ccvStatus: 'Ready' } : l));
        const reopenedInvIds = new Set(
          (updated.invoices || [])
            .filter((i) => i.source === 'manual_invoice' && i.invoiceId)
            .map((i) => i.invoiceId as string)
        );
        if (reopenedInvIds.size > 0 && Array.isArray(ws.invoices)) {
          ws.invoices = ws.invoices.map((inv) => {
            if (!inv || typeof inv !== 'object') return inv;
            const rec = inv as Record<string, unknown>;
            return typeof rec.id === 'string' && reopenedInvIds.has(rec.id)
              ? { ...rec, ccv: '' }
              : inv;
          });
        }
        saveState(state);
        broadcastLiveEvent({
          module: 'ccv',
          action: 'ccv.action',
          actorUid: caller.uid,
          actorName: caller.displayName,
        });
        res.json({ ccv: updated });
        return;
      }

      if (op === 'log_print') {
        const mode = req.body?.mode === 'download' ? 'PDF Download' : 'Sheet Print';
        const prevPrintCount = (current.auditTrail || []).filter((e) => e.action === 'print').length;
        const copyNumber = Math.max(prevPrintCount + 1, Number(req.body?.copyNumber) || 1);
        const updated: CCVDocument = {
          ...current,
          auditTrail: [
            ...(current.auditTrail || []),
            {
              id: `aud_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
              action: 'print' as const,
              actorUid: caller.uid,
              actorName: caller.displayName,
              actorRole: caller.role,
              at: nowIso,
              details: `${formatCcvCopyBadge(copyNumber)} (${mode})`,
            },
          ].slice(-200),
        };
        ws.ccvs[idx] = updated;
        saveState(state);
        broadcastLiveEvent({
          module: 'ccv',
          action: 'ccv.print',
          actorUid: caller.uid,
          actorName: caller.displayName,
        });
        res.json({ ccv: updated, copyNumber });
        return;
      }

      if (op === 'checklist') {
        const incoming = (req.body?.checklist || {}) as {
          checkedKeys?: string[];
          stages?: Record<string, { done?: boolean; byName?: string; at?: string }>;
        };
        const safeState = {
          checkedKeys: Array.isArray(incoming.checkedKeys)
            ? incoming.checkedKeys.filter((x) => typeof x === 'string').slice(0, 250)
            : [],
          stages: incoming.stages && typeof incoming.stages === 'object' ? incoming.stages : {},
        };
        const updated: CCVDocument = {
          ...current,
          auditTrail: [
            ...(current.auditTrail || []),
            {
              id: `aud_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
              action: 'checklist' as const,
              actorUid: caller.uid,
              actorName: caller.displayName,
              actorRole: caller.role,
              at: nowIso,
              details: serializeCcvChecklistState(safeState),
            },
          ].slice(-200),
        };
        ws.ccvs[idx] = updated;
        saveState(state);
        broadcastLiveEvent({
          module: 'ccv',
          action: 'ccv.checklist',
          actorUid: caller.uid,
          actorName: caller.displayName,
        });
        res.json({ ccv: updated });
        return;
      }

      res.status(400).json({ error: 'Unknown CCV action.' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'CCV action failed.' });
    }
  });

  // Google Admin: Fetch pending staff mutations to push into Firestore
  app.get('/api/erp/pending-mutations', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || caller.kind !== 'firebase' || caller.role !== 'admin') {
      res.status(403).json({ error: 'Google Admin session required.' });
      return;
    }
    const state = loadState();
    res.json({ mutations: state.pendingMutations });
  });

  // Google Admin: Acknowledge flushed mutations
  app.post('/api/erp/ack-mutations', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || caller.kind !== 'firebase' || caller.role !== 'admin') {
      res.status(403).json({ error: 'Google Admin session required.' });
      return;
    }
    const ids = Array.isArray(req.body?.ids) ? new Set(req.body.ids.map(String)) : new Set<string>();
    const state = loadState();
    state.pendingMutations = state.pendingMutations.filter((m) => !ids.has(m.id));
    saveState(state);
    res.json({ remaining: state.pendingMutations.length });
  });

  // Manager / Admin: Operational suite extensions state (PDC, CoA/JV, Fixed Assets, Partners, HR, Fleet, Certs, Narcotics, Follow-ups, Report Templates)
  app.get('/api/erp/extensions', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Manager or Administrator access required.' });
      return;
    }
    const state = loadState();
    res.json({ extensions: state.extensions || null });
  });

  app.post('/api/erp/extensions', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Manager or Administrator access required.' });
      return;
    }
    const ext = req.body?.extensions;
    if (!ext || typeof ext !== 'object' || Array.isArray(ext)) {
      res.status(400).json({ error: 'Invalid extensions payload.' });
      return;
    }
    const state = loadState();
    const prevExt = (state.extensions && typeof state.extensions === 'object' ? state.extensions : {}) as Record<string, unknown>;
    const incomingExt = ext as Record<string, unknown>;
    state.extensions = {
      ...incomingExt,
      salesmanAreaAssignments:
        incomingExt.salesmanAreaAssignments && typeof incomingExt.salesmanAreaAssignments === 'object'
          ? incomingExt.salesmanAreaAssignments
          : prevExt.salesmanAreaAssignments || {},
      updatedAt: new Date().toISOString(),
      updatedBy: caller.uid,
    };
    saveState(state);
    broadcastLiveEvent({
      module: 'extensions',
      action: 'extensions.save',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ saved: true, updatedAt: state.extensions.updatedAt });
  });

  // Manager / Admin: Employee Joining Form signed/stamped scan uploads (stored on disk outside Firestore 1MB docs)
  const JOINING_UPLOADS_DIR = path.join(DATA_DIR, 'joining-uploads');
  const JOINING_FILE_RE = /^[a-zA-Z0-9_-]+\.(jpg|png|webp)$/;
  const JOINING_DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
  const MAX_JOINING_UPLOAD_BYTES = 2_600_000;

  const ensureJoiningUploadsDir = () => {
    if (!fs.existsSync(JOINING_UPLOADS_DIR)) {
      fs.mkdirSync(JOINING_UPLOADS_DIR, { recursive: true });
    }
  };

  app.post('/api/erp/joining-form-file', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Manager or Administrator access required.' });
      return;
    }
    const rawDataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
    const match = rawDataUrl.match(JOINING_DATA_URL_RE);
    if (!match) {
      res.status(400).json({ error: 'Only JPG, PNG, or WEBP image uploads are allowed.' });
      return;
    }
    const rawMime = match[1].toLowerCase();
    const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/png' ? 'png' : 'webp';
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length === 0 || buf.length > MAX_JOINING_UPLOAD_BYTES) {
      res.status(413).json({ error: 'Image size must be under 2.5 MB after compression.' });
      return;
    }
    ensureJoiningUploadsDir();
    const fileId = `jf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const fullPath = path.join(JOINING_UPLOADS_DIR, fileId);
    fs.writeFileSync(fullPath, buf);
    res.json({
      fileId,
      mimeType,
      sizeBytes: buf.length,
      uploadedAt: new Date().toISOString(),
    });
  });

  app.get('/api/erp/joining-form-file/:fileId', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Manager or Administrator access required.' });
      return;
    }
    const fileId = String(req.params.fileId || '').trim();
    if (!JOINING_FILE_RE.test(fileId)) {
      res.status(400).json({ error: 'Invalid file id.' });
      return;
    }
    ensureJoiningUploadsDir();
    const fullPath = path.resolve(JOINING_UPLOADS_DIR, fileId);
    if (!fullPath.startsWith(path.resolve(JOINING_UPLOADS_DIR) + path.sep) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const ext = fileId.split('.').pop();
    const contentType = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(fullPath);
  });

  app.delete('/api/erp/joining-form-file/:fileId', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || caller.role !== 'admin') {
      res.status(403).json({ error: 'Administrator access required to delete uploaded documents.' });
      return;
    }
    const fileId = String(req.params.fileId || '').trim();
    if (!JOINING_FILE_RE.test(fileId)) {
      res.status(400).json({ error: 'Invalid file id.' });
      return;
    }
    ensureJoiningUploadsDir();
    const fullPath = path.resolve(JOINING_UPLOADS_DIR, fileId);
    if (fullPath.startsWith(path.resolve(JOINING_UPLOADS_DIR) + path.sep) && fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    res.json({ deleted: true });
  });

  // ---------------------------------------------------------------------------
  // Dedicated Booker / Salesman Portal (STRICT area isolation per salesman)
  // ---------------------------------------------------------------------------
  const normAreaStr = (raw: unknown): string =>
    String(raw || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const canonSalesmanKey = (raw: unknown): string => {
    let s = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!s) return '';
    s = s.replace(/^\d+\s*[-_.]?\s*/, '');
    if (s === 'gu taj' || s === 'gultaj') s = 'gul taj';
    if (s === 'ateq' || s === 'ateeq' || s === 'atiq') s = 'ateeq';
    if (s === 'jahangir' || s === 'jahangir khan' || s === 'jehangir' || s === 'jehangir khan') {
      s = 'jahangir';
    }
    return s;
  };

  const splitAreas = (raw: unknown): string[] => {
    const arr = Array.isArray(raw)
      ? raw
      : typeof raw === 'string'
        ? raw.split(/[,/|;]+/)
        : [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of arr) {
      const clean = normAreaStr(part);
      if (!clean || clean.length < 2 || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  };

  const inAnyAssignedArea = (text: unknown, areas: string[]): boolean => {
    if (areas.length === 0) return false;
    const hay = normAreaStr(text);
    if (!hay) return false;
    return areas.some((a) => hay === a || ` ${hay} `.includes(` ${a} `) || hay.includes(a));
  };

  const resolveAllAreaAssignments = (state: PersistedServerState): Record<string, string[]> => {
    const ext = (state.extensions || {}) as Record<string, unknown>;
    const saved =
      ext.salesmanAreaAssignments && typeof ext.salesmanAreaAssignments === 'object'
        ? (ext.salesmanAreaAssignments as Record<string, unknown>)
        : {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(saved)) {
      const ck = canonSalesmanKey(k);
      if (ck) out[ck] = splitAreas(v);
    }
    // Fill defaults from SalesmanDocument.areaRoute and SalesRep.areas if not explicitly overridden
    const salesmen = Array.isArray(state.workspace.salesmen)
      ? (state.workspace.salesmen as unknown as Array<Record<string, unknown>>)
      : [];
    for (const sm of salesmen) {
      const ck = canonSalesmanKey(sm.name);
      if (ck && !out[ck]) {
        const parsed = splitAreas(sm.areaRoute);
        if (parsed.length > 0) out[ck] = parsed;
      }
    }
    const reps = Array.isArray(state.workspace.salesReps)
      ? (state.workspace.salesReps as Array<Record<string, unknown>>)
      : [];
    for (const r of reps) {
      const ck = canonSalesmanKey(r.repName);
      if (ck && !out[ck]) {
        const parsed = splitAreas(r.areas);
        if (parsed.length > 0) out[ck] = parsed;
      }
    }
    return out;
  };

  const buildAuthoritativeCatalogMap = (ws: Record<string, unknown>) => {
    const wsItemRates = Array.isArray(ws.itemRates) ? (ws.itemRates as Array<Record<string, unknown>>) : [];
    const wsProducts = Array.isArray(ws.products) ? (ws.products as Array<Record<string, unknown>>) : [];
    const map = new Map<string, { prodCode: string; prodName: string; company: string; mrp: number; tpRate: number }>();
    for (const r of wsItemRates) {
      const code = String(r.prodCode || '').trim().toUpperCase();
      if (!code) continue;
      const tp = Number(r.tpRate) || 0;
      const mrp = Number(r.mrp) || (tp > 0 ? Math.round((tp / 0.85) * 100) / 100 : 0);
      map.set(code, {
        prodCode: code,
        prodName: String(r.prodName || code).trim(),
        company: String(r.company || 'GENERAL').trim().toUpperCase(),
        mrp,
        tpRate: tp,
      });
    }
    for (const p of wsProducts) {
      const code = String(p.sku || '').trim().toUpperCase();
      if (!code || map.has(code)) continue;
      const tp = Number(p.unitPrice) || 0;
      const mrp = Number(p.mrp) || (tp > 0 ? Math.round((tp / 0.85) * 100) / 100 : 0);
      map.set(code, {
        prodCode: code,
        prodName: String(p.name || code).trim(),
        company: String(p.category || 'GENERAL').trim().toUpperCase(),
        mrp,
        tpRate: tp,
      });
    }
    return map;
  };

  const assertEmployeePartyInAssignedAreas = (
    state: PersistedServerState,
    caller: AuthenticatedCaller,
    party: { custCode?: string; custName: string; partyAddress?: string }
  ): { ok: true } | { ok: false; error: string } => {
    if (caller.role !== 'employee') return { ok: true };
    const ws = state.workspace || {};
    const assignments = resolveAllAreaAssignments(state);
    const selfKey = canonSalesmanKey(caller.displayName);
    let assignedAreas = assignments[selfKey] || [];
    const wsReps = Array.isArray(ws.salesReps) ? (ws.salesReps as Array<Record<string, unknown>>) : [];
    if (assignedAreas.length === 0 && caller.repId) {
      const rep = wsReps.find((r) => String(r.id || '') === caller.repId);
      if (rep) assignedAreas = splitAreas(rep.areas);
    }
    if (assignedAreas.length === 0) {
      return {
        ok: false,
        error: 'Aap ke liye abhi koi area assign nahi hai. Admin se rabta karein.',
      };
    }

    const targetCode = String(party.custCode || '').trim().toUpperCase();
    const targetName = String(party.custName || '').trim().toUpperCase().replace(/\s+/g, ' ');
    const wsCustomers = Array.isArray(ws.customers) ? (ws.customers as Array<Record<string, unknown>>) : [];
    const wsSales = Array.isArray(ws.distributionSales)
      ? (ws.distributionSales as Array<Record<string, unknown>>)
      : [];

    const matchesParty = (codeVal: unknown, nameVal: unknown): boolean => {
      const c = String(codeVal || '').trim().toUpperCase();
      const n = String(nameVal || '').trim().toUpperCase().replace(/\s+/g, ' ');
      if (targetCode && c && c === targetCode) return true;
      return Boolean(targetName && n && n === targetName);
    };

    const matchedCustomers = wsCustomers.filter((c) => matchesParty(c.custCode, c.name));
    if (matchedCustomers.length > 0) {
      const allowed = matchedCustomers.some((c) => inAnyAssignedArea(c.address, assignedAreas));
      if (!allowed) {
        return {
          ok: false,
          error: 'Ye party aap ke assigned areas mein nahi hai.',
        };
      }
      return { ok: true };
    }

    const matchedSales = wsSales.filter((s) => matchesParty(s.custCode, s.custName));
    if (matchedSales.length > 0) {
      const allowed = matchedSales.some((s) =>
        inAnyAssignedArea(`${s.custAdd2 || ''} ${s.custAdd1 || ''}`, assignedAreas)
      );
      if (!allowed) {
        return {
          ok: false,
          error: 'Ye party aap ke assigned areas mein nahi hai.',
        };
      }
      return { ok: true };
    }

    if (party.partyAddress && inAnyAssignedArea(party.partyAddress, assignedAreas)) {
      return { ok: true };
    }
    return {
      ok: false,
      error: 'Sirf apne assigned area ki verified party select karein.',
    };
  };

  app.get('/api/erp/salesman-portal-data', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const state = loadState();
    const ws = state.workspace || {};
    const isAdminOrMgr = caller.role === 'admin' || caller.role === 'manager';
    const assignments = resolveAllAreaAssignments(state);

    const requestedKey = isAdminOrMgr ? canonSalesmanKey(req.query.salesmanKey) : '';
    const selfKey = canonSalesmanKey(caller.displayName);
    const activeKey = isAdminOrMgr ? requestedKey : selfKey;

    // Collect distinct salesmen directory for Admin/Manager selector
    const salesmanDirectoryMap = new Map<
      string,
      { key: string; name: string; code: string; areas: string[]; source: string }
    >();
    const pushMember = (name: string, code: string, fallbackAreas: string[], source: string) => {
      const key = canonSalesmanKey(name);
      if (!key) return;
      const existing = salesmanDirectoryMap.get(key);
      const effectiveAreas = assignments[key] || fallbackAreas;
      if (!existing) {
        salesmanDirectoryMap.set(key, {
          key,
          name: name.trim(),
          code: code.trim(),
          areas: effectiveAreas,
          source,
        });
      } else {
        if (!existing.code && code) existing.code = code.trim();
        if (existing.areas.length === 0 && effectiveAreas.length > 0) existing.areas = effectiveAreas;
      }
    };

    const wsSalesmen = Array.isArray(ws.salesmen)
      ? (ws.salesmen as unknown as Array<Record<string, unknown>>)
      : [];
    for (const sm of wsSalesmen) {
      pushMember(String(sm.name || ''), String(sm.salesmanCode || ''), splitAreas(sm.areaRoute), 'salesman');
    }
    const wsReps = Array.isArray(ws.salesReps) ? (ws.salesReps as Array<Record<string, unknown>>) : [];
    for (const r of wsReps) {
      pushMember(String(r.repName || ''), String(r.repCode || ''), splitAreas(r.areas), 'rep');
    }
    for (const c of state.credentials) {
      if (c.status === 'active' && c.role === 'employee') {
        pushMember(c.displayName, '', assignments[canonSalesmanKey(c.displayName)] || [], 'login');
      }
    }
    for (const [k, areas] of Object.entries(assignments)) {
      if (!salesmanDirectoryMap.has(k)) {
        salesmanDirectoryMap.set(k, {
          key: k,
          name: k.replace(/\b\w/g, (m) => m.toUpperCase()),
          code: '',
          areas,
          source: 'assigned',
        });
      }
    }

    const wsCustomers = Array.isArray(ws.customers) ? (ws.customers as Array<Record<string, unknown>>) : [];
    const wsSales = Array.isArray(ws.distributionSales)
      ? (ws.distributionSales as Array<Record<string, unknown>>)
      : [];
    const wsRecoveries = Array.isArray(ws.recoveryVouchers)
      ? (ws.recoveryVouchers as Array<Record<string, unknown>>)
      : [];
    const wsNotes = Array.isArray(ws.partyLedgerNotes)
      ? (ws.partyLedgerNotes as Array<Record<string, unknown>>)
      : [];
    const wsBookerOrders = Array.isArray(ws.bookerOrders)
      ? (ws.bookerOrders as Array<Record<string, unknown>>)
      : [];
    const wsReturns = Array.isArray(ws.pharmaReturns)
      ? (ws.pharmaReturns as Array<Record<string, unknown>>)
      : [];
    const wsFieldRecoveries = Array.isArray(ws.fieldRecoveries)
      ? (ws.fieldRecoveries as Array<Record<string, unknown>>)
      : [];
    const wsItemRates = Array.isArray(ws.itemRates) ? (ws.itemRates as Array<Record<string, unknown>>) : [];
    const wsProducts = Array.isArray(ws.products) ? (ws.products as Array<Record<string, unknown>>) : [];

    // Collect available unique areas for Admin/Manager area assignment picker
    const availableAreasSet = new Set<string>();
    for (const s of wsSales) {
      const a = normAreaStr(s.custAdd2);
      if (a && a.length >= 2 && a.length <= 32) availableAreasSet.add(a);
    }
    for (const c of wsCustomers) {
      const parts = String(c.address || '').split(/[,/|]+/).map(normAreaStr).filter(Boolean);
      const tail = parts[parts.length - 1];
      if (tail && tail.length >= 2 && tail.length <= 32) availableAreasSet.add(tail);
    }
    Object.values(assignments).forEach((list) => list.forEach((a) => availableAreasSet.add(a)));
    const availableAreas = Array.from(availableAreasSet).sort((a, b) => a.localeCompare(b));

    // Determine exact allowed areas for this request
    let assignedAreas: string[] = [];
    if (isAdminOrMgr && activeKey === '__all__') {
      assignedAreas = availableAreas;
    } else if (activeKey) {
      assignedAreas = assignments[activeKey] || [];
      // Also match caller.repId if employee has a linked SalesRep record
      if (!isAdminOrMgr && assignedAreas.length === 0 && caller.repId) {
        const rep = wsReps.find((r) => String(r.id || '') === caller.repId);
        if (rep) assignedAreas = splitAreas(rep.areas);
      }
    }

    const filterByAreas = !(isAdminOrMgr && activeKey === '__all__');
    const allowedPartyCodes = new Set<string>();
    const allowedPartyNames = new Set<string>();

    const customers = wsCustomers.filter((c) => {
      if (!filterByAreas) return true;
      const ok = inAnyAssignedArea(c.address, assignedAreas);
      if (ok) {
        const cc = String(c.custCode || '').trim().toUpperCase();
        const cn = String(c.name || '').trim().toUpperCase();
        if (cc) allowedPartyCodes.add(cc);
        if (cn) allowedPartyNames.add(cn);
      }
      return ok;
    });

    const distributionSales = wsSales.filter((s) => {
      if (!filterByAreas) return true;
      const loc = `${s.custAdd2 || ''} ${s.custAdd1 || ''}`;
      const ok =
        inAnyAssignedArea(loc, assignedAreas) ||
        (s.custCode && allowedPartyCodes.has(String(s.custCode).trim().toUpperCase())) ||
        (s.custName && allowedPartyNames.has(String(s.custName).trim().toUpperCase()));
      if (ok) {
        const cc = String(s.custCode || '').trim().toUpperCase();
        const cn = String(s.custName || '').trim().toUpperCase();
        if (cc) allowedPartyCodes.add(cc);
        if (cn) allowedPartyNames.add(cn);
      }
      return ok;
    });

    const recoveryVouchers = wsRecoveries.filter((v) => {
      if (v.status !== 'posted') return false;
      if (!filterByAreas) return true;
      const pbs = Array.isArray(v.partyBreakdowns) ? (v.partyBreakdowns as Array<Record<string, unknown>>) : [];
      if (pbs.some((p) =>
        inAnyAssignedArea(`${p.area || ''} ${p.city || ''}`, assignedAreas) ||
        (p.custCode && allowedPartyCodes.has(String(p.custCode).trim().toUpperCase())) ||
        (p.custName && allowedPartyNames.has(String(p.custName).trim().toUpperCase()))
      )) return true;
      const als = Array.isArray(v.allocations) ? (v.allocations as Array<Record<string, unknown>>) : [];
      return als.some((a) =>
        inAnyAssignedArea(`${a.area || ''} ${a.city || ''}`, assignedAreas) ||
        (a.custCode && allowedPartyCodes.has(String(a.custCode).trim().toUpperCase())) ||
        (a.custName && allowedPartyNames.has(String(a.custName).trim().toUpperCase()))
      );
    });

    const partyLedgerNotes = wsNotes.filter((n) => {
      if (n.status !== 'posted') return false;
      if (!filterByAreas) return true;
      return (
        inAnyAssignedArea(`${n.area || ''} ${n.city || ''}`, assignedAreas) ||
        (n.custCode && allowedPartyCodes.has(String(n.custCode).trim().toUpperCase())) ||
        (n.custName && allowedPartyNames.has(String(n.custName).trim().toUpperCase()))
      );
    });

    const bookerOrders = isAdminOrMgr
      ? activeKey && activeKey !== '__all__'
        ? wsBookerOrders.filter((o) => canonSalesmanKey(o.bookerName) === activeKey)
        : wsBookerOrders
      : wsBookerOrders.filter(
          (o) =>
            String(o.bookerUid || '') === caller.uid ||
            canonSalesmanKey(o.bookerName) === selfKey
        );

    const pharmaReturns = isAdminOrMgr
      ? activeKey && activeKey !== '__all__'
        ? wsReturns.filter(
            (r) =>
              canonSalesmanKey(r.collectedByName || r.createdByName) === activeKey ||
              (r.partyCode && allowedPartyCodes.has(String(r.partyCode).trim().toUpperCase()))
          )
        : wsReturns
      : wsReturns.filter(
          (r) =>
            String(r.createdBy || '') === caller.uid ||
            canonSalesmanKey(r.collectedByName || r.createdByName) === selfKey
        );

    const fieldRecoveries = isAdminOrMgr
      ? activeKey && activeKey !== '__all__'
        ? wsFieldRecoveries.filter(
            (f) =>
              canonSalesmanKey(f.salesmanName) === activeKey ||
              (f.custCode && allowedPartyCodes.has(String(f.custCode).trim().toUpperCase())) ||
              (f.custName && allowedPartyNames.has(String(f.custName).trim().toUpperCase()))
          )
        : wsFieldRecoveries
      : wsFieldRecoveries.filter(
          (f) =>
            String(f.salesmanUid || '') === caller.uid ||
            canonSalesmanKey(f.salesmanName) === selfKey
        );

    // Strip ALL cost/margin fields before sending item catalog to any salesman
    const catalogMap = new Map<
      string,
      { prodCode: string; prodName: string; company: string; mrp: number; tpRate: number }
    >();
    for (const r of wsItemRates) {
      const code = String(r.prodCode || '').trim().toUpperCase();
      if (!code) continue;
      const tp = Number(r.tpRate) || 0;
      const mrp = Number(r.mrp) || (tp > 0 ? Math.round((tp / 0.85) * 100) / 100 : 0);
      catalogMap.set(code, {
        prodCode: code,
        prodName: String(r.prodName || code).trim(),
        company: String(r.company || 'GENERAL').trim().toUpperCase(),
        mrp,
        tpRate: tp,
      });
    }
    for (const p of wsProducts) {
      const code = String(p.sku || '').trim().toUpperCase();
      if (!code || catalogMap.has(code)) continue;
      const tp = Number(p.unitPrice) || 0;
      const mrp = Number(p.mrp) || (tp > 0 ? Math.round((tp / 0.85) * 100) / 100 : 0);
      catalogMap.set(code, {
        prodCode: code,
        prodName: String(p.name || code).trim(),
        company: String(p.category || 'GENERAL').trim().toUpperCase(),
        mrp,
        tpRate: tp,
      });
    }

    res.json({
      activeKey,
      assignedAreas,
      availableAreas: isAdminOrMgr ? availableAreas : assignedAreas,
      salesmanDirectory: isAdminOrMgr
        ? Array.from(salesmanDirectoryMap.values()).sort((a, b) => a.name.localeCompare(b.name))
        : [],
      customers: customers.map((c) => ({
        id: c.id,
        custCode: c.custCode,
        name: c.name,
        company: c.company,
        phone: c.phone,
        address: c.address,
        balance: c.balance,
        status: c.status,
      })),
      distributionSales: distributionSales.map((s) => ({
        id: s.id,
        company: s.company,
        custCode: s.custCode,
        custName: s.custName,
        custAdd1: s.custAdd1,
        custAdd2: s.custAdd2,
        custPhone: s.custPhone,
        prodCode: s.prodCode,
        prodName: s.prodName,
        invoiceNo: s.invoiceNo,
        date: s.date,
        isoDate: s.isoDate,
        monthKey: s.monthKey,
        unit: s.unit,
        bonus: s.bonus,
        netValue: s.netValue,
        bookerCode: s.bookerCode,
        bookerName: s.bookerName,
      })),
      recoveryVouchers,
      partyLedgerNotes,
      bookerOrders,
      pharmaReturns,
      fieldRecoveries,
      itemCatalog: Array.from(catalogMap.values()).sort((a, b) => a.prodName.localeCompare(b.prodName)),
    });
  });

  app.post('/api/erp/salesman-portal-areas', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || (caller.role !== 'admin' && caller.role !== 'manager')) {
      res.status(403).json({ error: 'Manager or Administrator access required.' });
      return;
    }
    const salesmanKey = canonSalesmanKey(req.body?.salesmanKey);
    if (!salesmanKey) {
      res.status(400).json({ error: 'Salesman key is required.' });
      return;
    }
    const areas = splitAreas(req.body?.areas);
    const state = loadState();
    const ext = ((state.extensions && typeof state.extensions === 'object' ? state.extensions : {}) as Record<
      string,
      unknown
    >);
    const prevMap =
      ext.salesmanAreaAssignments && typeof ext.salesmanAreaAssignments === 'object'
        ? { ...(ext.salesmanAreaAssignments as Record<string, string[]>) }
        : {};
    prevMap[salesmanKey] = areas;
    state.extensions = {
      ...ext,
      salesmanAreaAssignments: prevMap,
      updatedAt: new Date().toISOString(),
      updatedBy: caller.uid,
    };
    saveState(state);
    broadcastLiveEvent({
      module: 'salesmen',
      action: 'salesman.areas.update',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.json({ ok: true, salesmanKey, areas });
  });

  app.post('/api/erp/salesman-portal-booking', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const custName = String(req.body?.custName || '').trim().slice(0, 140);
    const custCode = String(req.body?.custCode || '').trim().slice(0, 40);
    const partyAddress = String(req.body?.partyAddress || '').trim().slice(0, 200);
    const orderDate = String(req.body?.orderDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const notes = String(req.body?.notes || '').trim().slice(0, 300);
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!custName || rawItems.length === 0) {
      res.status(400).json({ error: 'Party name and at least one item are required.' });
      return;
    }
    const state = loadState();
    const areaCheck = assertEmployeePartyInAssignedAreas(state, caller, {
      custCode,
      custName,
      partyAddress,
    });
    if (!areaCheck.ok) {
      res.status(403).json({ error: areaCheck.error });
      return;
    }

    const isEmployee = caller.role === 'employee';
    const catalogMap = isEmployee ? buildAuthoritativeCatalogMap(state.workspace || {}) : null;
    const cleanItems = rawItems.slice(0, 80).map((it: Record<string, unknown>) => {
      const prodCode = String(it.prodCode || '').trim().slice(0, 40);
      const authItem = catalogMap?.get(prodCode.toUpperCase());
      const qty = Math.max(1, Math.round(Number(it.qty) || 1));
      // Salesmen/bookers submit QTY-only bookings (no bonus or rate override allowed)
      const bonus = isEmployee ? 0 : Math.max(0, Math.round(Number(it.bonus) || 0));
      const tpRate = isEmployee && authItem ? authItem.tpRate : Math.max(0, Number(it.tpRate) || 0);
      const mrp = isEmployee && authItem ? authItem.mrp : Math.max(0, Number(it.mrp) || 0);
      return {
        prodCode: authItem ? authItem.prodCode : prodCode,
        prodName: authItem ? authItem.prodName : String(it.prodName || '').trim().slice(0, 140),
        company: authItem
          ? authItem.company
          : String(it.company || 'GENERAL').trim().toUpperCase().slice(0, 40),
        mrp,
        tpRate,
        qty,
        bonus,
        lineTotalTp: Math.round(qty * tpRate * 100) / 100,
      };
    });
    const totalPacks = cleanItems.reduce((s: number, i: { qty: number }) => s + i.qty, 0);
    const totalBonus = cleanItems.reduce((s: number, i: { bonus: number }) => s + i.bonus, 0);
    const totalTpValue = Math.round(
      cleanItems.reduce((s: number, i: { lineTotalTp: number }) => s + i.lineTotalTp, 0) * 100
    ) / 100;
    const companies = Array.from(new Set(cleanItems.map((i: { company: string }) => i.company)));
    const nowIso = new Date().toISOString();
    const id = `bk_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const orderNumber = `BK-${String(Date.now()).slice(-6)}`;
    const record = {
      id,
      orgId: 'atlas-hq',
      orderNumber,
      bookerUid: caller.uid,
      bookerName: caller.displayName,
      repId: caller.repId || undefined,
      custCode,
      custName,
      partyAddress: partyAddress || undefined,
      companies,
      orderDate,
      items: cleanItems,
      totalPacks,
      totalBonus,
      totalTpValue,
      notes: notes || undefined,
      status: 'submitted',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    state.workspace.bookerOrders = upsertWorkspaceArrayItem(
      state.workspace.bookerOrders,
      'id',
      id,
      record,
      'set'
    );
    saveState(state);
    broadcastLiveEvent({
      module: 'booker',
      action: 'booker_order.create',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.status(201).json({ ok: true, record });
  });

  app.post('/api/erp/salesman-portal-return', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const partyName = String(req.body?.partyName || '').trim().slice(0, 140);
    const partyCode = String(req.body?.partyCode || '').trim().slice(0, 40);
    const prodCode = String(req.body?.prodCode || '').trim().slice(0, 40);
    const prodName = String(req.body?.prodName || '').trim().slice(0, 140);
    const company = String(req.body?.company || 'GENERAL').trim().toUpperCase().slice(0, 40);
    const batchCode = String(req.body?.batchCode || '').trim().toUpperCase().slice(0, 40);
    const expiryDate = String(req.body?.expiryDate || '').trim().slice(0, 20);
    const refNo = String(req.body?.refNo || '').trim().slice(0, 60);
    const remarks = String(req.body?.remarks || '').trim().slice(0, 300);
    const returnDate = String(req.body?.returnDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const qty = Math.max(0, Number(req.body?.qty) || 0);
    const rate = Math.max(0, Math.round((Number(req.body?.rate) || 0) * 100) / 100);
    const condRaw = String(req.body?.condition || 'resaleable');
    const condition =
      condRaw === 'short_expiry' || condRaw === 'expired' || condRaw === 'damaged'
        ? condRaw
        : 'resaleable';

    if (!partyName || !prodCode || !prodName || qty <= 0) {
      res.status(400).json({ error: 'Party, item, and return quantity > 0 are required.' });
      return;
    }
    const state = loadState();
    const areaCheck = assertEmployeePartyInAssignedAreas(state, caller, {
      custCode: partyCode,
      custName: partyName,
      partyAddress: String(req.body?.partyAddress || '').trim().slice(0, 200),
    });
    if (!areaCheck.ok) {
      res.status(403).json({ error: areaCheck.error });
      return;
    }

    const authItem =
      caller.role === 'employee'
        ? buildAuthoritativeCatalogMap(state.workspace || {}).get(prodCode.toUpperCase())
        : undefined;
    const effectiveRate = authItem ? authItem.tpRate : rate;
    const effectiveProdCode = authItem ? authItem.prodCode : prodCode;
    const effectiveProdName = authItem ? authItem.prodName : prodName;
    const effectiveCompany = authItem ? authItem.company : company;

    const nowIso = new Date().toISOString();
    const id = `ret_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const returnNumber = `SRN-${returnDate.slice(0, 4)}-${String(Date.now()).slice(-5)}`;
    const record = {
      id,
      orgId: 'atlas-hq',
      returnNumber,
      returnType: 'sales_return',
      returnDate,
      company: effectiveCompany,
      partyName,
      partyCode: partyCode || undefined,
      prodCode: effectiveProdCode,
      prodName: effectiveProdName,
      batchCode: batchCode || undefined,
      expiryDate: expiryDate || undefined,
      qty,
      rate: effectiveRate,
      totalAmount: Math.round(qty * effectiveRate * 100) / 100,
      condition,
      status: 'pending',
      refNo: refNo || undefined,
      remarks: remarks || undefined,
      collectedByName: caller.displayName,
      erpAdjusted: false,
      createdBy: caller.uid,
      createdByName: caller.displayName,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    state.workspace.pharmaReturns = upsertWorkspaceArrayItem(
      state.workspace.pharmaReturns,
      'id',
      id,
      record,
      'set'
    );
    saveState(state);
    broadcastLiveEvent({
      module: 'returns',
      action: 'pharma_return.create',
      actorUid: caller.uid,
      actorName: caller.displayName,
    });
    res.status(201).json({ ok: true, record });
  });

  // ---------------------------------------------------------------------------
  // Two-Way GitHub Repo Sync Proxy (Admin Only, strict api.github.com allowlist)
  // ---------------------------------------------------------------------------
  const getGitHubApiHeaders = (): Record<string, string> => {
    const token = String(process.env.GITHUB_SYNC_TOKEN || '').trim();
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Al-Harram-ERP-RepoSync',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  };

  interface GitHubCompareResponse {
    ahead_by?: number;
    behind_by?: number;
    commits?: Array<{
      sha?: string;
      html_url?: string;
      commit?: {
        message?: string;
        author?: { name?: string; date?: string };
      };
    }>;
    files?: Array<{
      filename?: string;
      status?: string;
      additions?: number;
      deletions?: number;
    }>;
  }

  const mapCompareCommits = (data: GitHubCompareResponse): RepoSyncCommitItem[] => {
    const list = Array.isArray(data.commits) ? data.commits : [];
    return list.slice(-25).reverse().map((c) => {
      const sha = String(c.sha || '');
      const rawUrl = String(c.html_url || '');
      return {
        sha,
        shortSha: sha.slice(0, 7),
        message: String(c.commit?.message || '').split('\n')[0].slice(0, 140),
        author: String(c.commit?.author?.name || 'Unknown').slice(0, 80),
        date: String(c.commit?.author?.date || ''),
        url: isSafeGitHubUrl(rawUrl) ? rawUrl : 'https://github.com',
      };
    });
  };

  const mapCompareFiles = (data: GitHubCompareResponse): RepoSyncFileChange[] => {
    const list = Array.isArray(data.files) ? data.files : [];
    return list.slice(0, 120).map((f) => ({
      filename: String(f.filename || ''),
      status: String(f.status || 'modified'),
      additions: Number(f.additions || 0),
      deletions: Number(f.deletions || 0),
    })).filter((f) => f.filename.length > 0);
  };

  app.get('/api/erp/repo-sync/status', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || caller.role !== 'admin') {
      res.status(caller ? 403 : 401).json({ error: 'Administrator access required.' });
      return;
    }

    const urls = buildDefaultRepoSyncUrls();
    const tokenConfigured = Boolean(String(process.env.GITHUB_SYNC_TOKEN || '').trim());
    const headers = getGitHubApiHeaders();

    const incomingCompareUrl =
      `https://api.github.com/repos/${DEFAULT_LOCAL_OWNER}/${DEFAULT_LOCAL_REPO}` +
      `/compare/${DEFAULT_LOCAL_BRANCH}...${DEFAULT_UPSTREAM_OWNER}:${DEFAULT_UPSTREAM_BRANCH}`;
    const outgoingCompareUrl =
      `https://api.github.com/repos/${DEFAULT_UPSTREAM_OWNER}/${DEFAULT_UPSTREAM_REPO}` +
      `/compare/${DEFAULT_UPSTREAM_BRANCH}...${DEFAULT_LOCAL_OWNER}:${DEFAULT_LOCAL_BRANCH}`;

    try {
      const [inResp, outResp] = await Promise.all([
        fetch(incomingCompareUrl, { headers, signal: AbortSignal.timeout(10000) }),
        fetch(outgoingCompareUrl, { headers, signal: AbortSignal.timeout(10000) }),
      ]);

      if (inResp.status === 403 || outResp.status === 403) {
        const payload: RepoSyncStatusPayload = {
          checkedAt: new Date().toISOString(),
          localRepo: `${DEFAULT_LOCAL_OWNER}/${DEFAULT_LOCAL_REPO}`,
          localBranch: DEFAULT_LOCAL_BRANCH,
          upstreamRepo: `${DEFAULT_UPSTREAM_OWNER}/${DEFAULT_UPSTREAM_REPO}`,
          upstreamBranch: DEFAULT_UPSTREAM_BRANCH,
          relation: 'in_sync',
          aheadBy: 0,
          behindBy: 0,
          incomingCommits: [],
          outgoingCommits: [],
          incomingFiles: [],
          outgoingFiles: [],
          overlapFiles: [],
          ...urls,
          tokenConfigured,
          rateLimited: true,
          warning: 'GitHub API rate limit reached. Try again in a few minutes or open the 1-click GitHub links below.',
        };
        res.json(payload);
        return;
      }

      if (!inResp.ok || !outResp.ok) {
        res.status(502).json({ error: `GitHub compare check failed (${inResp.status}/${outResp.status}).` });
        return;
      }

      const inData = (await inResp.json()) as GitHubCompareResponse;
      const outData = (await outResp.json()) as GitHubCompareResponse;

      const behindBy = Math.max(0, Number(inData.ahead_by || 0));
      const aheadBy = Math.max(0, Number(outData.ahead_by || 0));
      const incomingFiles = mapCompareFiles(inData);
      const outgoingFiles = mapCompareFiles(outData);

      const payload: RepoSyncStatusPayload = {
        checkedAt: new Date().toISOString(),
        localRepo: `${DEFAULT_LOCAL_OWNER}/${DEFAULT_LOCAL_REPO}`,
        localBranch: DEFAULT_LOCAL_BRANCH,
        upstreamRepo: `${DEFAULT_UPSTREAM_OWNER}/${DEFAULT_UPSTREAM_REPO}`,
        upstreamBranch: DEFAULT_UPSTREAM_BRANCH,
        relation: classifySyncRelation(aheadBy, behindBy),
        aheadBy,
        behindBy,
        incomingCommits: mapCompareCommits(inData),
        outgoingCommits: mapCompareCommits(outData),
        incomingFiles,
        outgoingFiles,
        overlapFiles: findOverlapFiles(incomingFiles, outgoingFiles),
        ...urls,
        tokenConfigured,
      };
      res.json(payload);
    } catch {
      res.status(502).json({ error: 'Unable to reach GitHub right now. Check internet connection and retry.' });
    }
  });

  app.post('/api/erp/repo-sync/create-pr', async (req: Request, res: Response) => {
    const caller = await resolveCaller(req);
    if (!caller || caller.role !== 'admin') {
      res.status(caller ? 403 : 401).json({ error: 'Administrator access required.' });
      return;
    }

    const body = (req.body || {}) as { direction?: unknown };
    const direction: RepoSyncDirection | null =
      body.direction === 'to_upstream' || body.direction === 'to_local' ? body.direction : null;
    if (!direction) {
      res.status(400).json({ error: 'Invalid sync direction. Expected to_upstream or to_local.' });
      return;
    }

    const urls = buildDefaultRepoSyncUrls();
    const compareUrl = direction === 'to_upstream' ? urls.prToUpstreamUrl : urls.prToLocalUrl;
    const token = String(process.env.GITHUB_SYNC_TOKEN || '').trim();
    if (!token) {
      res.json({
        ok: true,
        prConfigured: false,
        created: false,
        compareUrl,
        message: 'Server PR automation is not configured. Open the 1-click GitHub Pull Request link below.',
      });
      return;
    }

    const targetOwner = direction === 'to_upstream' ? DEFAULT_UPSTREAM_OWNER : DEFAULT_LOCAL_OWNER;
    const targetRepo = direction === 'to_upstream' ? DEFAULT_UPSTREAM_REPO : DEFAULT_LOCAL_REPO;
    const targetBranch = direction === 'to_upstream' ? DEFAULT_UPSTREAM_BRANCH : DEFAULT_LOCAL_BRANCH;
    const headOwner = direction === 'to_upstream' ? DEFAULT_LOCAL_OWNER : DEFAULT_UPSTREAM_OWNER;
    const headBranch = direction === 'to_upstream' ? DEFAULT_LOCAL_BRANCH : DEFAULT_UPSTREAM_BRANCH;
    const title =
      direction === 'to_upstream'
        ? `Sync updates from ${DEFAULT_LOCAL_OWNER} (${new Date().toISOString().slice(0, 10)})`
        : `Sync updates from Paracha (${new Date().toISOString().slice(0, 10)})`;
    const prBody =
      direction === 'to_upstream'
        ? `One-click sync Pull Request created from Al-Harram ERP by ${caller.displayName}.`
        : `One-click sync Pull Request bringing updates from ${DEFAULT_UPSTREAM_OWNER}/${DEFAULT_UPSTREAM_REPO} by ${caller.displayName}.`;

    const headers = getGitHubApiHeaders();
    try {
      const existingUrl =
        `https://api.github.com/repos/${targetOwner}/${targetRepo}/pulls` +
        `?state=open&base=${encodeURIComponent(targetBranch)}&head=${encodeURIComponent(`${headOwner}:${headBranch}`)}`;
      const existingResp = await fetch(existingUrl, { headers, signal: AbortSignal.timeout(10000) });
      if (existingResp.ok) {
        const openPrs = (await existingResp.json()) as Array<{ html_url?: string; number?: number }>;
        if (Array.isArray(openPrs) && openPrs.length > 0) {
          const first = openPrs[0];
          const safePrUrl = isSafeGitHubUrl(String(first.html_url || '')) ? String(first.html_url) : compareUrl;
          res.json({
            ok: true,
            prConfigured: true,
            created: false,
            alreadyOpen: true,
            prUrl: safePrUrl,
            prNumber: Number(first.number || 0),
            compareUrl,
            message: `Pull Request #${first.number} is already open on GitHub.`,
          });
          return;
        }
      }

      const createResp = await fetch(`https://api.github.com/repos/${targetOwner}/${targetRepo}/pulls`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          head: `${headOwner}:${headBranch}`,
          base: targetBranch,
          body: prBody,
        }),
        signal: AbortSignal.timeout(10000),
      });

      const createdData = (await createResp.json().catch(() => ({}))) as {
        html_url?: string;
        number?: number;
        message?: string;
      };

      if (!createResp.ok) {
        res.status(502).json({
          error: String(createdData.message || `GitHub rejected PR creation (${createResp.status}).`),
          compareUrl,
        });
        return;
      }

      const safePrUrl = isSafeGitHubUrl(String(createdData.html_url || ''))
        ? String(createdData.html_url)
        : compareUrl;
      broadcastLiveEvent({
        module: 'settings',
        action: 'repo_sync.pr_created',
        actorUid: caller.uid,
        actorName: caller.displayName,
      });
      res.json({
        ok: true,
        prConfigured: true,
        created: true,
        prUrl: safePrUrl,
        prNumber: Number(createdData.number || 0),
        compareUrl,
        message: `Pull Request #${createdData.number} created on ${targetOwner}/${targetRepo}.`,
      });
    } catch {
      res.status(502).json({ error: 'Unable to create Pull Request right now. Use the manual link instead.', compareUrl });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ERP server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start ERP server:', err);
  process.exit(1);
});
