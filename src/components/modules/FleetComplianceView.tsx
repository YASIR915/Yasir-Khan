import React, { useMemo, useState } from 'react';
import { AlertTriangle, Download, FileBadge, Fuel, ShieldAlert, Trash2 } from 'lucide-react';
import type {
  DistributorCertificate,
  ErpExtensionsState,
  FleetExpenseLog,
  FleetVehicle,
  NarcoticRegisterEntry,
} from '../../types/extensions';
import { daysBetweenIso, exportRowsToCsv, formatPkr, makeExtId } from '../../lib/erpExtensionsStore';

interface FleetComplianceViewProps {
  extensions: ErpExtensionsState;
  onUpdateExtensions: (next: ErpExtensionsState) => Promise<void>;
  principalCompanies: string[];
  companyName: string;
}

type TabId = 'fleet' | 'certificates' | 'narcotics';

export function FleetComplianceView({
  extensions,
  onUpdateExtensions,
  principalCompanies,
  companyName,
}: FleetComplianceViewProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<TabId>('fleet');

  // --- Fleet ---
  const [vehForm, setVehForm] = useState({ plateNumber: '', modelName: '', vehicleType: 'van' as FleetVehicle['vehicleType'], assignedDriver: '' });
  const [logForm, setLogForm] = useState({
    vehicleId: '',
    date: today,
    category: 'fuel' as FleetExpenseLog['category'],
    odometerKm: '',
    liters: '',
    amount: '',
    vendor: '',
    note: '',
  });

  const handleAddVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehForm.plateNumber.trim()) return;
    const v: FleetVehicle = {
      id: makeExtId('veh'),
      plateNumber: vehForm.plateNumber.trim().toUpperCase(),
      modelName: vehForm.modelName.trim() || 'Delivery Vehicle',
      vehicleType: vehForm.vehicleType,
      assignedDriver: vehForm.assignedDriver.trim() || 'Unassigned',
      status: 'active',
    };
    await onUpdateExtensions({ ...extensions, vehicles: [...extensions.vehicles, v] });
    setVehForm({ plateNumber: '', modelName: '', vehicleType: 'van', assignedDriver: '' });
  };

  const handleAddFleetLog = async (e: React.FormEvent) => {
    e.preventDefault();
    const veh = extensions.vehicles.find((v) => v.id === logForm.vehicleId);
    const amount = Number(logForm.amount) || 0;
    if (!veh || amount <= 0) return;
    const log: FleetExpenseLog = {
      id: makeExtId('flog'),
      vehicleId: veh.id,
      plateNumber: veh.plateNumber,
      date: logForm.date,
      category: logForm.category,
      odometerKm: Number(logForm.odometerKm) || 0,
      liters: logForm.liters ? Number(logForm.liters) : undefined,
      amount,
      vendor: logForm.vendor.trim() || undefined,
      note: logForm.note.trim() || undefined,
    };
    await onUpdateExtensions({ ...extensions, fleetLogs: [log, ...extensions.fleetLogs] });
    setLogForm({ vehicleId: veh.id, date: today, category: 'fuel', odometerKm: '', liters: '', amount: '', vendor: '', note: '' });
  };

  const vehicleStats = useMemo(() => {
    return extensions.vehicles.map((v) => {
      const logs = extensions.fleetLogs.filter((l) => l.vehicleId === v.id);
      const totalCost = logs.reduce((s, l) => s + l.amount, 0);
      const fuelLiters = logs.filter((l) => l.category === 'fuel').reduce((s, l) => s + (l.liters || 0), 0);
      const odoValues = logs.map((l) => l.odometerKm).filter((x) => x > 0);
      const kmSpan = odoValues.length >= 2 ? Math.max(...odoValues) - Math.min(...odoValues) : 0;
      const kmPerLiter = kmSpan > 0 && fuelLiters > 0 ? kmSpan / fuelLiters : 0;
      return { v, totalCost, fuelLiters, kmPerLiter };
    });
  }, [extensions.vehicles, extensions.fleetLogs]);

  // --- Certificates ---
  const [certForm, setCertForm] = useState({
    companyName: principalCompanies[0] || '',
    certificateType: 'distribution_agreement' as DistributorCertificate['certificateType'],
    referenceNo: '',
    issuedDate: today,
    expiryDate: today,
    contactPerson: '',
    contactPhone: '',
    renewalReminderDays: '30',
  });

  const handleAddCert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!certForm.companyName.trim() || !certForm.referenceNo.trim()) return;
    const cert: DistributorCertificate = {
      id: makeExtId('cert'),
      companyName: certForm.companyName.trim(),
      certificateType: certForm.certificateType,
      referenceNo: certForm.referenceNo.trim(),
      issuedDate: certForm.issuedDate,
      expiryDate: certForm.expiryDate,
      contactPerson: certForm.contactPerson.trim() || undefined,
      contactPhone: certForm.contactPhone.trim() || undefined,
      renewalReminderDays: Math.max(7, Number(certForm.renewalReminderDays) || 30),
    };
    await onUpdateExtensions({ ...extensions, certificates: [cert, ...extensions.certificates] });
    setCertForm({ companyName: principalCompanies[0] || '', certificateType: 'distribution_agreement', referenceNo: '', issuedDate: today, expiryDate: today, contactPerson: '', contactPhone: '', renewalReminderDays: '30' });
  };

  // --- Narcotics / Controlled Drugs ---
  const [narcForm, setNarcForm] = useState({
    date: today,
    productName: '',
    batchNo: '',
    expiryDate: '',
    entryType: 'sale_out' as NarcoticRegisterEntry['entryType'],
    qtyUnits: '',
    partyOrSupplier: '',
    licenseNumber: '',
    prescribingDoctorOrRef: '',
    invoiceRef: '',
  });

  const handleAddNarcotic = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(narcForm.qtyUnits) || 0;
    if (!narcForm.productName.trim() || !narcForm.batchNo.trim() || !narcForm.licenseNumber.trim() || qty <= 0) return;
    const rec: NarcoticRegisterEntry = {
      id: makeExtId('narc'),
      date: narcForm.date,
      productName: narcForm.productName.trim(),
      batchNo: narcForm.batchNo.trim().toUpperCase(),
      expiryDate: narcForm.expiryDate || undefined,
      entryType: narcForm.entryType,
      qtyUnits: qty,
      partyOrSupplier: narcForm.partyOrSupplier.trim(),
      licenseNumber: narcForm.licenseNumber.trim().toUpperCase(),
      prescribingDoctorOrRef: narcForm.prescribingDoctorOrRef.trim() || undefined,
      invoiceRef: narcForm.invoiceRef.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    await onUpdateExtensions({ ...extensions, narcoticsLog: [rec, ...extensions.narcoticsLog] });
    setNarcForm({ date: today, productName: '', batchNo: '', expiryDate: '', entryType: 'sale_out', qtyUnits: '', partyOrSupplier: '', licenseNumber: '', prescribingDoctorOrRef: '', invoiceRef: '' });
  };

  const narcoticBalanceByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of extensions.narcoticsLog) {
      const sign = n.entryType === 'sale_out' ? -1 : 1;
      const key = `${n.productName} | ${n.batchNo}`;
      map.set(key, (map.get(key) || 0) + sign * n.qtyUnits);
    }
    return Array.from(map.entries());
  }, [extensions.narcoticsLog]);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold text-slate-900">Fleet Fuel/Expenses, Certificates &amp; Narcotics Register</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Vehicle mileage &amp; maintenance logs, principal company authorizations, and legal controlled-drug traceability — {companyName}
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'fleet', label: 'Fleet & Fuel Expenses', icon: Fuel },
          { id: 'certificates', label: 'Distributor Certificates', icon: FileBadge },
          { id: 'narcotics', label: 'Narcotics / Controlled Register', icon: ShieldAlert },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as TabId)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg ${
                tab === t.id ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {tab === 'fleet' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form onSubmit={handleAddVehicle} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">Register Vehicle / Van / Bike</div>
              <div className="grid grid-cols-2 gap-2">
                <input required placeholder="Plate # (e.g. KHT-1234)" value={vehForm.plateNumber} onChange={(e) => setVehForm({ ...vehForm, plateNumber: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input placeholder="Model (e.g. Bolan / CD-70)" value={vehForm.modelName} onChange={(e) => setVehForm({ ...vehForm, modelName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <select value={vehForm.vehicleType} onChange={(e) => setVehForm({ ...vehForm, vehicleType: e.target.value as FleetVehicle['vehicleType'] })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="van">Delivery Van</option><option value="bike">Bike</option><option value="car">Car</option><option value="loader">Loader</option>
                </select>
                <input placeholder="Assigned Driver" value={vehForm.assignedDriver} onChange={(e) => setVehForm({ ...vehForm, assignedDriver: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Add Vehicle</button>
            </form>

            <form onSubmit={handleAddFleetLog} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">Log Fuel / Maintenance Expense</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <select required value={logForm.vehicleId} onChange={(e) => setLogForm({ ...logForm, vehicleId: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="">Select Vehicle...</option>
                  {extensions.vehicles.map((v) => <option key={v.id} value={v.id}>{v.plateNumber}</option>)}
                </select>
                <select value={logForm.category} onChange={(e) => setLogForm({ ...logForm, category: e.target.value as FleetExpenseLog['category'] })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="fuel">Fuel</option><option value="oil_change">Oil Change</option><option value="tyre">Tyre</option><option value="repair">Repair</option><option value="toll">Toll</option><option value="insurance">Insurance</option>
                </select>
                <input type="date" value={logForm.date} onChange={(e) => setLogForm({ ...logForm, date: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                <input type="number" min="0" placeholder="Odometer (KM)" value={logForm.odometerKm} onChange={(e) => setLogForm({ ...logForm, odometerKm: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input type="number" min="0" step="0.1" placeholder="Liters (if fuel)" value={logForm.liters} onChange={(e) => setLogForm({ ...logForm, liters: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input required type="number" min="1" placeholder="Amount (PKR)" value={logForm.amount} onChange={(e) => setLogForm({ ...logForm, amount: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" disabled={!extensions.vehicles.length} className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg">Save Expense Log</button>
            </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {vehicleStats.map((s) => (
              <div key={s.v.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-slate-900">{s.v.plateNumber}</span>
                  <span className="text-xs font-mono font-bold text-slate-900">{formatPkr(s.totalCost)}</span>
                </div>
                <div className="text-xs text-slate-500">{s.v.modelName} · {s.v.assignedDriver}</div>
                <div className="text-[11px] font-mono text-slate-600 pt-1">
                  Fuel: {s.fuelLiters.toFixed(1)} L {s.kmPerLiter > 0 ? `· Avg: ${s.kmPerLiter.toFixed(1)} km/L` : ''}
                </div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Vehicle</th>
                    <th className="py-2.5 px-4">Category</th>
                    <th className="py-2.5 px-4 text-right">Odometer</th>
                    <th className="py-2.5 px-4 text-right">Liters</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {extensions.fleetLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 px-4 font-mono">{l.date}</td>
                      <td className="py-2 px-4 font-mono font-medium">{l.plateNumber}</td>
                      <td className="py-2 px-4 capitalize">{l.category.replace('_', ' ')}</td>
                      <td className="py-2 px-4 text-right font-mono">{l.odometerKm || '—'}</td>
                      <td className="py-2 px-4 text-right font-mono">{l.liters ?? '—'}</td>
                      <td className="py-2 px-4 text-right font-mono font-semibold">{formatPkr(l.amount)}</td>
                      <td className="py-2 px-4 text-right">
                        <button type="button" onClick={() => void onUpdateExtensions({ ...extensions, fleetLogs: extensions.fleetLogs.filter((x) => x.id !== l.id) })} className="p-1 text-slate-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
                      </td>
                    </tr>
                  ))}
                  {extensions.fleetLogs.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-slate-500">No fuel or maintenance logs yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'certificates' && (
        <div className="space-y-5">
          <form onSubmit={handleAddCert} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="text-sm font-semibold text-slate-900">Add Distributor Certificate / License</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input required placeholder="Company / Authority" value={certForm.companyName} onChange={(e) => setCertForm({ ...certForm, companyName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <select value={certForm.certificateType} onChange={(e) => setCertForm({ ...certForm, certificateType: e.target.value as DistributorCertificate['certificateType'] })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="distribution_agreement">Distribution Agreement</option>
                <option value="drug_license">Drug License</option>
                <option value="warranty_letter">Warranty Letter</option>
                <option value="tax_exemption">Tax Exemption</option>
              </select>
              <input required placeholder="Reference / License #" value={certForm.referenceNo} onChange={(e) => setCertForm({ ...certForm, referenceNo: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input required type="date" value={certForm.expiryDate} onChange={(e) => setCertForm({ ...certForm, expiryDate: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input placeholder="Contact Person" value={certForm.contactPerson} onChange={(e) => setCertForm({ ...certForm, contactPerson: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input placeholder="Phone" value={certForm.contactPhone} onChange={(e) => setCertForm({ ...certForm, contactPhone: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input type="number" min="7" placeholder="Reminder Days Before" value={certForm.renewalReminderDays} onChange={(e) => setCertForm({ ...certForm, renewalReminderDays: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Save Certificate</button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Company</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Ref / License #</th>
                    <th className="py-2.5 px-4">Expiry</th>
                    <th className="py-2.5 px-4">Renewal Alert</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {extensions.certificates.map((c) => {
                    const daysLeft = daysBetweenIso(today, c.expiryDate);
                    const statusClass = daysLeft < 0 ? 'bg-red-50 text-red-800 border-red-200' : daysLeft <= c.renewalReminderDays ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-emerald-50 text-emerald-800 border-emerald-200';
                    return (
                      <tr key={c.id}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">{c.companyName}</td>
                        <td className="py-2.5 px-4 capitalize">{c.certificateType.replace('_', ' ')}</td>
                        <td className="py-2.5 px-4 font-mono">{c.referenceNo}</td>
                        <td className="py-2.5 px-4 font-mono">{c.expiryDate}</td>
                        <td className="py-2.5 px-4">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded ${statusClass}`}>
                            {daysLeft <= c.renewalReminderDays && <AlertTriangle className="w-3 h-3" />}
                            {daysLeft < 0 ? `Expired (${Math.abs(daysLeft)}d ago)` : `${daysLeft}d remaining`}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button type="button" onClick={() => void onUpdateExtensions({ ...extensions, certificates: extensions.certificates.filter((x) => x.id !== c.id) })} className="p-1 text-slate-400 hover:text-red-600"><Trash2 className="w-3.5 h-3.5" /></button>
                        </td>
                      </tr>
                    );
                  })}
                  {extensions.certificates.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-slate-500">No distributor certificates tracked yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'narcotics' && (
        <div className="space-y-5">
          <form onSubmit={handleAddNarcotic} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold text-slate-900">Record Narcotic / Controlled Drug Entry</div>
              <button
                type="button"
                onClick={() =>
                  exportRowsToCsv(
                    `narcotics-register-${today}.csv`,
                    ['Date', 'Product', 'Batch', 'Type', 'Qty', 'Party / Supplier', 'License #', 'Doctor/Ref', 'Invoice #'],
                    extensions.narcoticsLog.map((n) => [n.date, n.productName, n.batchNo, n.entryType, n.qtyUnits, n.partyOrSupplier, n.licenseNumber, n.prescribingDoctorOrRef || '', n.invoiceRef || ''])
                  )
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
              >
                <Download className="w-3.5 h-3.5" /> Export Legal Register
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input required type="date" value={narcForm.date} onChange={(e) => setNarcForm({ ...narcForm, date: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input required placeholder="Controlled Medicine Name" value={narcForm.productName} onChange={(e) => setNarcForm({ ...narcForm, productName: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input required placeholder="Batch #" value={narcForm.batchNo} onChange={(e) => setNarcForm({ ...narcForm, batchNo: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <select value={narcForm.entryType} onChange={(e) => setNarcForm({ ...narcForm, entryType: e.target.value as NarcoticRegisterEntry['entryType'] })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="purchase_in">Purchase IN (+)</option>
                <option value="sale_out">Sale OUT (-)</option>
                <option value="return_in">Return IN (+)</option>
                <option value="adjustment">Adjustment (+)</option>
              </select>
              <input required type="number" min="1" placeholder="Quantity (Units)" value={narcForm.qtyUnits} onChange={(e) => setNarcForm({ ...narcForm, qtyUnits: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input required placeholder="Party / Supplier Name" value={narcForm.partyOrSupplier} onChange={(e) => setNarcForm({ ...narcForm, partyOrSupplier: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <input required placeholder="Drug License # (Mandatory)" value={narcForm.licenseNumber} onChange={(e) => setNarcForm({ ...narcForm, licenseNumber: e.target.value })} className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              <input placeholder="Doctor / Form Ref" value={narcForm.prescribingDoctorOrRef} onChange={(e) => setNarcForm({ ...narcForm, prescribingDoctorOrRef: e.target.value })} className="px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end">
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg">Add Register Entry</button>
            </div>
          </form>

          {narcoticBalanceByItem.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {narcoticBalanceByItem.map(([k, bal]) => (
                <div key={k} className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs">
                  <span className="font-medium text-slate-800">{k}</span> · <span className="font-mono font-bold text-slate-900">Balance: {bal}</span>
                </div>
              ))}
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Medicine</th>
                    <th className="py-2.5 px-4">Batch</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4 text-right">Qty</th>
                    <th className="py-2.5 px-4">Party / Supplier</th>
                    <th className="py-2.5 px-4">License #</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {extensions.narcoticsLog.map((n) => (
                    <tr key={n.id}>
                      <td className="py-2 px-4 font-mono">{n.date}</td>
                      <td className="py-2 px-4 font-medium text-slate-900">{n.productName}</td>
                      <td className="py-2 px-4 font-mono">{n.batchNo}</td>
                      <td className="py-2 px-4 font-mono text-[11px] uppercase">{n.entryType.replace('_', ' ')}</td>
                      <td className="py-2 px-4 text-right font-mono font-bold">{n.entryType === 'sale_out' ? `-${n.qtyUnits}` : `+${n.qtyUnits}`}</td>
                      <td className="py-2 px-4">{n.partyOrSupplier}</td>
                      <td className="py-2 px-4 font-mono text-slate-700">{n.licenseNumber}</td>
                    </tr>
                  ))}
                  {extensions.narcoticsLog.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-slate-500">No controlled-drug entries logged yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
