import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Customer, DistributionSale, SalesRep } from '../types/erp';
import { WhatsAppRecipientOption, normalizeWhatsAppPhone } from '../lib/whatsappShare';
import { WhatsAppPdfRequest, WhatsAppShareModal } from '../components/WhatsAppShareModal';

interface WhatsAppShareContextValue {
  openWhatsAppPdf: (request: WhatsAppPdfRequest) => void;
  findCustomerPhone: (custNameOrCode: string) => string;
  findRepPhone: (repNameOrCode: string) => string;
}

const WhatsAppShareContext = createContext<WhatsAppShareContextValue>({
  openWhatsAppPdf: () => {},
  findCustomerPhone: () => '',
  findRepPhone: () => '',
});

interface WhatsAppShareProviderProps {
  companyName: string;
  customers: Customer[];
  salesReps: SalesRep[];
  distributionSales: DistributionSale[];
  children: React.ReactNode;
}

export function WhatsAppShareProvider({
  companyName,
  customers,
  salesReps,
  distributionSales,
  children,
}: WhatsAppShareProviderProps) {
  const [activeRequest, setActiveRequest] = useState<WhatsAppPdfRequest | null>(null);

  const recipients = useMemo<WhatsAppRecipientOption[]>(() => {
    const out: WhatsAppRecipientOption[] = [];
    const seen = new Set<string>();

    const push = (opt: WhatsAppRecipientOption) => {
      const norm = normalizeWhatsAppPhone(opt.phone);
      if (!norm) return;
      const key = `${opt.kind}:${norm}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(opt);
    };

    salesReps.forEach((rep) => {
      if (rep.phone) {
        push({
          id: `rep:${rep.id}`,
          name: rep.repName,
          subLabel: `${rep.repCode} · ${rep.companies.join('/')}`,
          phone: rep.phone,
          kind: 'MR / Staff',
        });
      }
    });

    customers.forEach((cust) => {
      if (cust.phone) {
        push({
          id: `cust:${cust.id}`,
          name: cust.name,
          subLabel: cust.custCode ? `Code ${cust.custCode}` : cust.company,
          phone: cust.phone,
          kind: 'Customer',
        });
      }
    });

    distributionSales.forEach((sale) => {
      if (sale.custPhone) {
        push({
          id: `dist:${sale.custCode}`,
          name: sale.custName,
          subLabel: `Code ${sale.custCode} · ${sale.custAdd1 || sale.custAdd2 || ''}`,
          phone: sale.custPhone,
          kind: 'Customer',
        });
      }
    });

    return out;
  }, [customers, salesReps, distributionSales]);

  const findCustomerPhone = useCallback(
    (custNameOrCode: string): string => {
      const q = (custNameOrCode || '').trim().toLowerCase();
      if (!q) return '';
      const fromCustomer = customers.find(
        (c) =>
          c.phone &&
          ((c.custCode || '').trim().toLowerCase() === q || c.name.trim().toLowerCase() === q)
      );
      if (fromCustomer?.phone) return fromCustomer.phone;
      const fromDist = distributionSales.find(
        (s) =>
          s.custPhone &&
          (s.custCode.trim().toLowerCase() === q || s.custName.trim().toLowerCase() === q)
      );
      return fromDist?.custPhone || '';
    },
    [customers, distributionSales]
  );

  const findRepPhone = useCallback(
    (repNameOrCode: string): string => {
      const q = (repNameOrCode || '').trim().toLowerCase();
      if (!q) return '';
      const found = salesReps.find(
        (r) =>
          r.phone &&
          (r.repCode.trim().toLowerCase() === q || r.repName.trim().toLowerCase() === q)
      );
      return found?.phone || '';
    },
    [salesReps]
  );

  const openWhatsAppPdf = useCallback((request: WhatsAppPdfRequest) => {
    setActiveRequest(request);
  }, []);

  return (
    <WhatsAppShareContext.Provider
      value={{ openWhatsAppPdf, findCustomerPhone, findRepPhone }}
    >
      {children}
      <WhatsAppShareModal
        request={activeRequest}
        companyName={companyName}
        recipients={recipients}
        onClose={() => setActiveRequest(null)}
      />
    </WhatsAppShareContext.Provider>
  );
}

export function useWhatsAppShare(): WhatsAppShareContextValue {
  return useContext(WhatsAppShareContext);
}
