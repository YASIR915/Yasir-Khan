import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ORG_ID,
  SalesOffer,
  SalesOfferScope,
  SalesOfferStatus,
  SalesOfferType,
} from '../types/erp';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { ActorContext, logAudit, shouldQueueOfflineLocally } from './erpService';
import {
  clampPct,
  formatAnnualOfferNumber,
  normalizeExpiryMonth,
  round2,
} from './salesOffersEngine';
import { assertPortalWritable } from './devotechPortalMode';

let offerSeq = 0;
function makeOfferId(): string {
  offerSeq = (offerSeq + 1) % 10000;
  const rand = Math.random().toString(36).slice(2, 8);
  return `ofr_${Date.now()}_${offerSeq}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function clamp(v: string | undefined, max: number): string {
  return (v ?? '').trim().slice(0, max);
}

function cleanStrList(arr: string[] | undefined, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const val = (item ?? '').trim().slice(0, maxLen);
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
    if (out.length >= maxItems) break;
  }
  return out;
}

function yearFromDate(isoDate: string): number {
  const y = Number((isoDate || '').slice(0, 4));
  return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : new Date().getFullYear();
}

export async function fetchSalesOffers(): Promise<SalesOffer[]> {
  if (!auth.currentUser || shouldQueueOfflineLocally()) return [];
  try {
    const q = query(collection(db, 'salesOffers'), where('orgId', '==', ORG_ID), limit(1000));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<SalesOffer, 'id'>) }))
      .sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (b.status === 'pending' && a.status !== 'pending') return 1;
        return (b.offerNumber || '').localeCompare(a.offerNumber || '');
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'salesOffers');
  }
}

export interface CreateSalesOfferInput {
  title: string;
  offerType: SalesOfferType;
  offerScope?: SalesOfferScope;
  company: string;
  customerId?: string;
  customerCode?: string;
  customerName?: string;
  customerIds?: string[];
  customerNames?: string[];
  productId?: string;
  productCode?: string;
  productName?: string;
  productIds?: string[];
  productCodes?: string[];
  productNames?: string[];
  targetExpiries?: string[];
  targetBatches?: string[];
  companyMailRef?: string;
  validFrom: string;
  validTo?: string;
  minQty?: number;
  bonusQty?: number;
  discountPct?: number;
  flatDiscountAmount?: number;
  specialRate?: number;
  maxQtyPerDay?: number;
  maxQtyPerMonth?: number;
  maxQtyTotal?: number;
  maxUsageCount?: number;
  salesmanName?: string;
  remarks?: string;
  autoApprove?: boolean;
}

export async function createSalesOffer(
  actor: ActorContext,
  input: CreateSalesOfferInput
): Promise<SalesOffer> {
  assertPortalWritable('Sales Offer Entry');
  const authUser = auth.currentUser;
  if (!authUser) throw new Error('You must be signed in to create a sales offer.');
  const authUid = authUser.uid;

  const title = clamp(input.title, 140);
  if (!title) throw new Error('Offer / Approval title is required.');

  const validFrom = clamp(input.validFrom, 20) || new Date().toISOString().slice(0, 10);
  const validTo = clamp(input.validTo, 20);
  if (validTo && validTo < validFrom) {
    throw new Error('Valid To date cannot be earlier than Valid From date.');
  }

  const company = clamp(input.company, 60) || 'ALL';
  const minQty = Math.max(1, Math.floor(Number(input.minQty) || 1));
  const bonusQty = Math.max(0, Math.floor(Number(input.bonusQty) || 0));
  const discountPct = clampPct(input.discountPct);
  const flatDiscountAmount = Math.max(0, round2(Number(input.flatDiscountAmount) || 0));
  const specialRate =
    input.specialRate !== undefined && Number(input.specialRate) > 0
      ? round2(Number(input.specialRate))
      : undefined;
  const maxQtyPerDay =
    input.maxQtyPerDay !== undefined && Number(input.maxQtyPerDay) > 0
      ? Math.floor(Number(input.maxQtyPerDay))
      : undefined;
  const maxQtyPerMonth =
    input.maxQtyPerMonth !== undefined && Number(input.maxQtyPerMonth) > 0
      ? Math.floor(Number(input.maxQtyPerMonth))
      : undefined;
  const maxQtyTotal =
    input.maxQtyTotal !== undefined && Number(input.maxQtyTotal) > 0
      ? Math.floor(Number(input.maxQtyTotal))
      : undefined;
  const maxUsageCount =
    input.maxUsageCount !== undefined && Number(input.maxUsageCount) > 0
      ? Math.floor(Number(input.maxUsageCount))
      : undefined;

  if (bonusQty <= 0 && discountPct <= 0 && flatDiscountAmount <= 0 && !specialRate) {
    throw new Error('Enter at least one offer term: Bonus Qty, Discount %, Flat Discount, or Special Rate.');
  }

  const targetExpiries = Array.from(
    new Set((input.targetExpiries || []).map((e) => normalizeExpiryMonth(e)).filter(Boolean))
  ).slice(0, 30);
  const targetBatches = cleanStrList(
    (input.targetBatches || []).map((b) => b.toUpperCase()),
    40,
    40
  );

  const offerScope: SalesOfferScope =
    input.offerScope === 'expiry_batch' || targetExpiries.length > 0 || targetBatches.length > 0
      ? 'expiry_batch'
      : 'general';

  if (offerScope === 'expiry_batch' && targetExpiries.length === 0 && targetBatches.length === 0) {
    throw new Error('Add at least one target Expiry Month (e.g. 04-2027) or Batch Code.');
  }

  const customerIds = cleanStrList(input.customerIds, 150, 128);
  const customerNames = cleanStrList(input.customerNames, 150, 140);
  const productIds = cleanStrList(input.productIds, 150, 128);
  const productCodes = cleanStrList(input.productCodes, 150, 40);
  const productNames = cleanStrList(input.productNames, 150, 140);

  const singleCustomerId = clamp(input.customerId, 128) || (customerIds.length === 1 ? customerIds[0] : '');
  const singleCustomerCode = clamp(input.customerCode, 40);
  const singleCustomerName =
    clamp(input.customerName, 140) || (customerNames.length === 1 ? customerNames[0] : '');

  const singleProductId = clamp(input.productId, 128) || (productIds.length === 1 ? productIds[0] : '');
  const singleProductCode =
    clamp(input.productCode, 40) || (productCodes.length === 1 ? productCodes[0] : '');
  const singleProductName =
    clamp(input.productName, 140) || (productNames.length === 1 ? productNames[0] : '');

  const canDirectApprove = actor.role === 'admin' || actor.role === 'manager';
  const status: SalesOfferStatus = canDirectApprove && input.autoApprove ? 'approved' : 'pending';
  const year = yearFromDate(validFrom);
  const counterId = `offer_${year}`;
  const offerId = makeOfferId();
  const path = `salesOffers/${offerId}`;
  const companyMailRef = clamp(input.companyMailRef, 120);
  const salesmanName = clamp(input.salesmanName, 120);
  const remarks = clamp(input.remarks, 400);
  const safePathBase = `salesOffers/${offerId}`;
  let currentPath = safePathBase;
  let lastAttempt: {
    counterExists: boolean;
    counterDoc: Record<string, unknown>;
    payload: Record<string, unknown>;
    created: SalesOffer;
  } | null = null;

  try {
    const created = await runTransaction(db, async (tx) => {
      const counterRef = doc(db, 'erpCounters', counterId);
      currentPath = `erpCounters/${counterId} [tx_get]`;
      const counterSnap = await tx.get(counterRef);
      const prevSeq = counterSnap.exists()
        ? Math.max(0, Math.floor(Number(counterSnap.data().lastSequence || 0)))
        : 0;
      const nextSeq = prevSeq + 1;
      const offerNumber = formatAnnualOfferNumber(year, nextSeq);

      const counterDoc: Record<string, unknown> = counterSnap.exists()
        ? {
            lastSequence: nextSeq,
            updatedBy: authUid,
            updatedAt: serverTimestamp(),
          }
        : {
            orgId: ORG_ID,
            counterKey: counterId,
            prefix: `OFR-${year}`,
            lastSequence: nextSeq,
            updatedBy: authUid,
            updatedAt: serverTimestamp(),
          };

      if (counterSnap.exists()) {
        tx.update(counterRef, counterDoc);
      } else {
        tx.set(counterRef, counterDoc);
      }

      const actorName = clamp(actor.displayName || authUser.displayName || 'Staff', 100) || 'Staff';
      const payload: Record<string, unknown> = {
        orgId: ORG_ID,
        offerNumber,
        title,
        offerType: input.offerType,
        offerScope,
        status,
        company,
        validFrom,
        minQty: Number.isFinite(minQty) && minQty >= 1 ? minQty : 1,
        bonusQty: Number.isFinite(bonusQty) && bonusQty >= 0 ? bonusQty : 0,
        discountPct: Number.isFinite(discountPct) ? discountPct : 0,
        flatDiscountAmount: Number.isFinite(flatDiscountAmount) && flatDiscountAmount >= 0 ? flatDiscountAmount : 0,
        usedCount: 0,
        usedQtyTotal: 0,
        usedQtyThisMonth: 0,
        usedQtyToday: 0,
        createdBy: authUid,
        createdByName: actorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (singleCustomerId) payload.customerId = singleCustomerId;
      if (singleCustomerCode) payload.customerCode = singleCustomerCode;
      if (singleCustomerName) payload.customerName = singleCustomerName;
      if (customerIds.length > 0) payload.customerIds = customerIds;
      if (customerNames.length > 0) payload.customerNames = customerNames;

      if (singleProductId) payload.productId = singleProductId;
      if (singleProductCode) payload.productCode = singleProductCode;
      if (singleProductName) payload.productName = singleProductName;
      if (productIds.length > 0) payload.productIds = productIds;
      if (productCodes.length > 0) payload.productCodes = productCodes;
      if (productNames.length > 0) payload.productNames = productNames;

      if (targetExpiries.length > 0) payload.targetExpiries = targetExpiries;
      if (targetBatches.length > 0) payload.targetBatches = targetBatches;
      if (companyMailRef) payload.companyMailRef = companyMailRef;

      if (validTo) payload.validTo = validTo;
      if (specialRate !== undefined && Number.isFinite(specialRate)) payload.specialRate = specialRate;
      if (maxQtyPerDay !== undefined && Number.isFinite(maxQtyPerDay)) payload.maxQtyPerDay = maxQtyPerDay;
      if (maxQtyPerMonth !== undefined && Number.isFinite(maxQtyPerMonth)) payload.maxQtyPerMonth = maxQtyPerMonth;
      if (maxQtyTotal !== undefined && Number.isFinite(maxQtyTotal)) payload.maxQtyTotal = maxQtyTotal;
      if (maxUsageCount !== undefined && Number.isFinite(maxUsageCount)) payload.maxUsageCount = maxUsageCount;
      if (salesmanName) payload.salesmanName = salesmanName;
      if (remarks) payload.remarks = remarks;

      if (status === 'approved') {
        payload.approvedBy = authUid;
        payload.approvedByName = actorName;
        payload.decisionDate = new Date().toISOString().slice(0, 10);
        payload.decisionNote = 'Approved on creation';
      }

      const createdOffer: SalesOffer = {
        id: offerId,
        orgId: ORG_ID,
        offerNumber,
        title,
        offerType: input.offerType,
        offerScope,
        status,
        company,
        customerId: singleCustomerId || undefined,
        customerCode: singleCustomerCode || undefined,
        customerName: singleCustomerName || undefined,
        customerIds: customerIds.length > 0 ? customerIds : undefined,
        customerNames: customerNames.length > 0 ? customerNames : undefined,
        productId: singleProductId || undefined,
        productCode: singleProductCode || undefined,
        productName: singleProductName || undefined,
        productIds: productIds.length > 0 ? productIds : undefined,
        productCodes: productCodes.length > 0 ? productCodes : undefined,
        productNames: productNames.length > 0 ? productNames : undefined,
        targetExpiries: targetExpiries.length > 0 ? targetExpiries : undefined,
        targetBatches: targetBatches.length > 0 ? targetBatches : undefined,
        companyMailRef: companyMailRef || undefined,
        validFrom,
        validTo: validTo || undefined,
        minQty,
        bonusQty,
        discountPct,
        flatDiscountAmount,
        specialRate,
        maxQtyPerDay,
        maxQtyPerMonth,
        maxQtyTotal,
        usedQtyTotal: 0,
        usedQtyThisMonth: 0,
        usedQtyToday: 0,
        maxUsageCount,
        usedCount: 0,
        salesmanName: salesmanName || undefined,
        remarks: remarks || undefined,
        approvedBy: status === 'approved' ? authUid : undefined,
        approvedByName: status === 'approved' ? actorName : undefined,
        decisionDate: status === 'approved' ? new Date().toISOString().slice(0, 10) : undefined,
        decisionNote: status === 'approved' ? 'Approved on creation' : undefined,
        createdBy: authUid,
        createdByName: actorName,
      };

      lastAttempt = {
        counterExists: counterSnap.exists(),
        counterDoc,
        payload,
        created: createdOffer,
      };
      currentPath = `${safePathBase} [tx_commit_bundle]`;
      tx.set(doc(db, 'salesOffers', offerId), payload);
      return createdOffer;
    });

    try {
      await logAudit(
        { ...actor, uid: authUid },
        'sales_offer.create',
        offerScope === 'expiry_batch' ? 'ExpiryOffers' : 'SalesOffers',
        created.id,
        `Created ${created.offerNumber} (${created.status}) - ${created.title}`
      );
    } catch (auditErr) {
      console.warn('Sales offer audit log skipped:', auditErr);
    }

    return created;
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    const isPermErr = /permission-denied|Missing or insufficient permissions/i.test(errMsg);
    if (isPermErr && lastAttempt) {
      const attempt = lastAttempt as {
        counterExists: boolean;
        counterDoc: Record<string, unknown>;
        payload: Record<string, unknown>;
        created: SalesOffer;
      };
      // Isolate whether erpCounters or salesOffers itself failed security rules
      // (mirrors the proven erpService.ts createInvoice fallback for bundled tx writes).
      try {
        currentPath = `${safePathBase} [isolated:offer_only]`;
        const fallbackOfferPayload: Record<string, unknown> = {
          ...attempt.payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(doc(db, 'salesOffers', offerId), fallbackOfferPayload);
      } catch (offerOnlyErr) {
        const allowedKeys = new Set([
          'orgId', 'offerNumber', 'title', 'offerType', 'offerScope', 'status', 'company',
          'customerId', 'customerCode', 'customerName', 'customerIds', 'customerNames',
          'productId', 'productCode', 'productName', 'productIds', 'productCodes', 'productNames',
          'targetExpiries', 'targetBatches', 'companyMailRef', 'validFrom', 'validTo',
          'minQty', 'bonusQty', 'discountPct', 'flatDiscountAmount', 'specialRate',
          'maxQtyPerDay', 'maxQtyPerMonth', 'maxQtyTotal',
          'usedQtyTotal', 'usedQtyMonthKey', 'usedQtyThisMonth', 'usedQtyDayKey', 'usedQtyToday',
          'maxUsageCount', 'usedCount', 'salesmanName', 'remarks',
          'approvedBy', 'approvedByName', 'decisionDate', 'decisionNote',
          'createdBy', 'createdByName', 'createdAt', 'updatedAt',
        ]);
        const requiredKeys = [
          'orgId', 'offerNumber', 'title', 'offerType', 'status', 'company', 'validFrom',
          'minQty', 'bonusQty', 'discountPct', 'flatDiscountAmount', 'usedCount',
          'createdBy', 'createdByName', 'createdAt', 'updatedAt',
        ];
        const p = attempt.payload;
        const extraKeys = Object.keys(p).filter((k) => !allowedKeys.has(k));
        const missingKeys = requiredKeys.filter((k) => !(k in p));
        const badNums = Object.entries(p)
          .filter(([, v]) => typeof v === 'number' && (!Number.isFinite(v) || v < 0))
          .map(([k, v]) => `${k}=${v}`);
        const badLists = Object.entries(p)
          .filter(([, v]) => Array.isArray(v) && v.some((item) => typeof item !== 'string'))
          .map(([k]) => k);
        const optStrLimits: Record<string, number> = {
          customerId: 128,
          customerCode: 40,
          customerName: 140,
          productId: 128,
          productCode: 40,
          productName: 140,
          companyMailRef: 120,
          validTo: 20,
          usedQtyMonthKey: 10,
          usedQtyDayKey: 20,
          salesmanName: 120,
          remarks: 400,
          approvedBy: 128,
          approvedByName: 100,
          decisionDate: 20,
          decisionNote: 300,
        };
        const badOptStrs = Object.entries(optStrLimits)
          .filter(([k, max]) => k in p && (typeof p[k] !== 'string' || (p[k] as string).length > max))
          .map(([k]) => `${k}:${typeof p[k]}(${typeof p[k] === 'string' ? (p[k] as string).length : String(p[k])})`);
        const listLimits: Record<string, number> = {
          customerIds: 150,
          customerNames: 150,
          productIds: 150,
          productCodes: 150,
          productNames: 150,
          targetExpiries: 30,
          targetBatches: 40,
        };
        const listSizes: Record<string, number> = {};
        const badListLens: string[] = [];
        for (const [k, max] of Object.entries(listLimits)) {
          if (k in p) {
            const arr = p[k];
            const len = Array.isArray(arr) ? arr.length : -1;
            listSizes[k] = len;
            if (!Array.isArray(arr) || len > max || (len > 0 && typeof arr[0] !== 'string')) {
              badListLens.push(`${k}=${len}`);
            }
          }
        }
        const idRe = /^[a-zA-Z0-9_-]+$/;
        const offerNumRe = /^OFR-[0-9]{4}-[0-9]{4,}$/;
        const predicates = {
          offerIdOk: typeof offerId === 'string' && offerId.length > 0 && offerId.length <= 128 && idRe.test(offerId),
          orgOk: p.orgId === 'atlas-hq',
          offerNumOk:
            typeof p.offerNumber === 'string' &&
            p.offerNumber.length >= 7 &&
            p.offerNumber.length <= 32 &&
            offerNumRe.test(p.offerNumber),
          titleOk: typeof p.title === 'string' && p.title.length >= 1 && p.title.length <= 140,
          titleLen: typeof p.title === 'string' ? p.title.length : -1,
          companyOk: typeof p.company === 'string' && p.company.length >= 1 && p.company.length <= 60,
          companyLen: typeof p.company === 'string' ? p.company.length : -1,
          validFrom: p.validFrom,
          validFromOk: typeof p.validFrom === 'string' && p.validFrom.length >= 4 && p.validFrom.length <= 20,
          validTo: p.validTo ?? null,
          minQtyOk: typeof p.minQty === 'number' && p.minQty >= 1,
          minQty: p.minQty,
          bonusQty: p.bonusQty,
          discountPctOk: typeof p.discountPct === 'number' && p.discountPct >= 0 && p.discountPct <= 100,
          discountPct: p.discountPct,
          flatDiscountAmount: p.flatDiscountAmount,
          createdByOk:
            typeof p.createdBy === 'string' &&
            p.createdBy.length > 0 &&
            p.createdBy.length <= 128 &&
            idRe.test(p.createdBy),
          createdByNameOk:
            typeof p.createdByName === 'string' &&
            p.createdByName.length >= 1 &&
            p.createdByName.length <= 100,
          createdByNameLen: typeof p.createdByName === 'string' ? p.createdByName.length : -1,
          badOptStrs,
          listSizes,
          badListLens,
        };
        let tokEmail: string | null = null;
        let tokVer: boolean | null = null;
        try {
          const tok = await auth.currentUser?.getIdTokenResult();
          tokEmail = typeof tok?.claims?.email === 'string' ? tok.claims.email : null;
          tokVer = typeof tok?.claims?.email_verified === 'boolean' ? tok.claims.email_verified : null;
        } catch {
          // ignore token inspection error
        }
        console.error(
          'SALES_OFFER_RULE_PROBE:',
          JSON.stringify({
            offerId,
            offerNumber: p.offerNumber,
            offerType: p.offerType,
            offerScope: p.offerScope,
            status: p.status,
            company: p.company,
            cbEq: p.createdBy === auth.currentUser?.uid,
            tokEmail,
            tokVer,
            extraKeys,
            missingKeys,
            badNums,
            badLists,
            predicates,
            counterExists: attempt.counterExists,
            err: offerOnlyErr instanceof Error ? offerOnlyErr.message : String(offerOnlyErr),
          })
        );
        handleFirestoreError(offerOnlyErr, OperationType.WRITE, `${safePathBase} [offer_only]`);
      }

      // Offer write succeeded standalone — now commit the counter separately.
      const counterRef = doc(db, 'erpCounters', counterId);
      try {
        if (attempt.counterExists) {
          await updateDoc(counterRef, attempt.counterDoc);
        } else {
          await setDoc(counterRef, attempt.counterDoc);
        }
        console.warn(
          'Sales offer saved via sequential fallback because bundled runTransaction returned permission-denied:',
          JSON.stringify({ offerId, offerNumber: attempt.created.offerNumber, counterId })
        );
      } catch (cntErr) {
        console.error(
          'Sales offer saved via isolated fallback; erpCounters write denied:',
          JSON.stringify({
            offerId,
            offerNumber: attempt.created.offerNumber,
            counterId,
            counterExists: attempt.counterExists,
            err: cntErr instanceof Error ? cntErr.message : String(cntErr),
          })
        );
      }

      try {
        await logAudit(
          { ...actor, uid: authUid },
          'sales_offer.create',
          offerScope === 'expiry_batch' ? 'ExpiryOffers' : 'SalesOffers',
          attempt.created.id,
          `Created ${attempt.created.offerNumber} (${attempt.created.status}) - ${attempt.created.title}`
        );
      } catch (auditErr) {
        console.warn('Sales offer audit log skipped:', auditErr);
      }
      return attempt.created;
    }
    handleFirestoreError(error, OperationType.WRITE, currentPath || path);
  }
}

export async function recordSalesOfferUsage(
  actor: ActorContext,
  offer: SalesOffer,
  qtyUsed: number,
  usageDate?: string
): Promise<void> {
  const authUser = auth.currentUser;
  if (!authUser) throw new Error('You must be signed in to log offer usage.');
  const qty = Math.max(1, Math.floor(Number(qtyUsed) || 0));
  const dayKey = (usageDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const monthKey = dayKey.slice(0, 7);
  const path = `salesOffers/${offer.id}`;
  const ref = doc(db, 'salesOffers', offer.id);

  const buildUsageUpdate = (data: Partial<SalesOffer>): Record<string, unknown> => {
    const prevCount = Math.max(0, Math.floor(Number(data.usedCount) || 0));
    const prevTotal = Math.max(0, Math.floor(Number(data.usedQtyTotal) || 0));
    const prevMonth =
      data.usedQtyMonthKey === monthKey ? Math.max(0, Math.floor(Number(data.usedQtyThisMonth) || 0)) : 0;
    const prevDay =
      data.usedQtyDayKey === dayKey ? Math.max(0, Math.floor(Number(data.usedQtyToday) || 0)) : 0;
    return {
      usedCount: Number.isFinite(prevCount) ? prevCount + 1 : 1,
      usedQtyTotal: Number.isFinite(prevTotal) ? prevTotal + qty : qty,
      usedQtyMonthKey: monthKey,
      usedQtyThisMonth: Number.isFinite(prevMonth) ? prevMonth + qty : qty,
      usedQtyDayKey: dayKey,
      usedQtyToday: Number.isFinite(prevDay) ? prevDay + qty : qty,
      updatedAt: serverTimestamp(),
    };
  };

  let lastUpdatePayload: Record<string, unknown> | null = null;
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Offer record not found.');
      const updatePayload = buildUsageUpdate(snap.data() as Partial<SalesOffer>);
      lastUpdatePayload = updatePayload;
      tx.update(ref, updatePayload);
    });

    try {
      await logAudit(
        { ...actor, uid: authUser.uid },
        'sales_offer.usage',
        'SalesOffers',
        offer.id,
        `Logged ${qty} qty on ${offer.offerNumber} (${dayKey})`
      );
    } catch (auditErr) {
      console.warn('Sales offer usage audit log skipped:', auditErr);
    }
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    const isPermErr = /permission-denied|Missing or insufficient permissions/i.test(errMsg);
    if (isPermErr) {
      // Fallback to direct getDoc + updateDoc if runTransaction itself hit permission-denied
      try {
        let fallbackPayload: Record<string, unknown> | null = lastUpdatePayload;
        if (!fallbackPayload) {
          const snap = await getDoc(ref);
          fallbackPayload = buildUsageUpdate(
            snap.exists() ? (snap.data() as Partial<SalesOffer>) : offer
          );
        }
        const safeFallbackPayload = fallbackPayload as Record<string, unknown>;
        await updateDoc(ref, safeFallbackPayload);
        console.warn(
          'Sales offer usage updated via direct updateDoc fallback:',
          JSON.stringify({ offerId: offer.id, offerNumber: offer.offerNumber, qty, dayKey })
        );
        try {
          await logAudit(
            { ...actor, uid: authUser.uid },
            'sales_offer.usage',
            'SalesOffers',
            offer.id,
            `Logged ${qty} qty on ${offer.offerNumber} (${dayKey})`
          );
        } catch (auditErr) {
          console.warn('Sales offer usage audit log skipped:', auditErr);
        }
        return;
      } catch (directErr) {
        let tokEmail: string | null = null;
        let tokVer: boolean | null = null;
        try {
          const tok = await auth.currentUser?.getIdTokenResult();
          tokEmail = typeof tok?.claims?.email === 'string' ? tok.claims.email : null;
          tokVer = typeof tok?.claims?.email_verified === 'boolean' ? tok.claims.email_verified : null;
        } catch {
          // ignore
        }
        const capturedPayload = lastUpdatePayload as Record<string, unknown> | null;
        console.error(
          'SALES_OFFER_UPDATE_PROBE:',
          JSON.stringify({
            op: 'usage',
            offerId: offer.id,
            offerNumber: offer.offerNumber,
            payloadKeys: capturedPayload ? Object.keys(capturedPayload) : null,
            tokEmail,
            tokVer,
            err: directErr instanceof Error ? directErr.message : String(directErr),
          })
        );
        handleFirestoreError(directErr, OperationType.UPDATE, `${path} [usage]`);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, `${path} [usage]`);
  }
}

export async function reviewSalesOffer(
  actor: ActorContext,
  offer: SalesOffer,
  decision: 'approved' | 'rejected',
  decisionNote?: string
): Promise<void> {
  const authUser = auth.currentUser;
  if (!authUser) throw new Error('You must be signed in to review offers.');
  const path = `salesOffers/${offer.id}`;
  const today = new Date().toISOString().slice(0, 10);
  const note = clamp(decisionNote, 300) || (decision === 'approved' ? 'Approved' : 'Rejected');
  const reviewerName = clamp(actor.displayName || authUser.displayName || 'Manager', 100) || 'Manager';

  try {
    await updateDoc(doc(db, 'salesOffers', offer.id), {
      status: decision,
      approvedBy: authUser.uid,
      approvedByName: reviewerName,
      decisionDate: today,
      decisionNote: note,
      updatedAt: serverTimestamp(),
    });
    try {
      await logAudit(
        { ...actor, uid: authUser.uid },
        decision === 'approved' ? 'sales_offer.approve' : 'sales_offer.reject',
        'SalesOffers',
        offer.id,
        `${decision === 'approved' ? 'Approved' : 'Rejected'} ${offer.offerNumber} (${offer.title})`
      );
    } catch (auditErr) {
      console.warn('Sales offer audit log skipped:', auditErr);
    }
  } catch (error) {
    let tokEmail: string | null = null;
    let tokVer: boolean | null = null;
    let existingInfo: Record<string, unknown> | null = null;
    try {
      const tok = await auth.currentUser?.getIdTokenResult();
      tokEmail = typeof tok?.claims?.email === 'string' ? tok.claims.email : null;
      tokVer = typeof tok?.claims?.email_verified === 'boolean' ? tok.claims.email_verified : null;
      const snap = await getDoc(doc(db, 'salesOffers', offer.id));
      if (snap.exists()) {
        const d = snap.data() as Record<string, unknown>;
        existingInfo = {
          orgId: d.orgId,
          status: d.status,
          hasCreatedAt: 'createdAt' in d && d.createdAt != null,
          createdByEq: d.createdBy === authUser.uid,
          usedCountType: typeof d.usedCount,
          usedCountVal: d.usedCount,
          keysCount: Object.keys(d).length,
          keys: Object.keys(d),
        };
      }
    } catch {
      // ignore probe read failure
    }
    console.error(
      'SALES_OFFER_UPDATE_PROBE:',
      JSON.stringify({
        op: 'review',
        offerId: offer.id,
        offerNumber: offer.offerNumber,
        decision,
        reviewerName,
        tokEmail,
        tokVer,
        noteLen: note.length,
        existingInfo,
        err: error instanceof Error ? error.message : String(error),
      })
    );
    handleFirestoreError(error, OperationType.UPDATE, `${path} [review]`);
  }
}

export async function updateSalesOfferStatus(
  actor: ActorContext,
  offer: SalesOffer,
  nextStatus: SalesOfferStatus
): Promise<void> {
  assertPortalWritable('Sales Offer Update');
  const authUser = auth.currentUser;
  if (!authUser) throw new Error('You must be signed in to update offer status.');
  const path = `salesOffers/${offer.id}`;
  try {
    await updateDoc(doc(db, 'salesOffers', offer.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    try {
      await logAudit(
        { ...actor, uid: authUser.uid },
        'sales_offer.status',
        'SalesOffers',
        offer.id,
        `Updated ${offer.offerNumber} status: ${offer.status} -> ${nextStatus}`
      );
    } catch (auditErr) {
      console.warn('Sales offer audit log skipped:', auditErr);
    }
  } catch (error) {
    console.error(
      'SALES_OFFER_UPDATE_PROBE:',
      JSON.stringify({
        op: 'status',
        offerId: offer.id,
        offerNumber: offer.offerNumber,
        nextStatus,
        err: error instanceof Error ? error.message : String(error),
      })
    );
    handleFirestoreError(error, OperationType.UPDATE, `${path} [status]`);
  }
}

export async function deleteSalesOffer(
  actor: ActorContext,
  offer: SalesOffer
): Promise<void> {
  assertPortalWritable('Delete Sales Offer');
  const authUser = auth.currentUser;
  if (!authUser) throw new Error('You must be signed in to delete offers.');
  const path = `salesOffers/${offer.id}`;
  try {
    await deleteDoc(doc(db, 'salesOffers', offer.id));
    try {
      await logAudit(
        { ...actor, uid: authUser.uid },
        'sales_offer.delete',
        'SalesOffers',
        offer.id,
        `Deleted ${offer.offerNumber} - ${offer.title}`
      );
    } catch (auditErr) {
      console.warn('Sales offer audit log skipped:', auditErr);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
