import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  FileSpreadsheet,
  Hash,
  Mail,
  MapPin,
  Phone,
  Plus,
  Search,
  Trash2,
  Upload,
  User as UserIcon,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/apiClient';
import {
  downloadClientsExcelTemplate,
  parseClientsExcelFile,
  type ParsedExcelResult,
} from '../lib/clientExcel';
import { ClientOrder, ClientRecord, UserProfile } from '../types';
import {
  clampNumber,
  clampText,
  FIELD_LIMITS,
  formatCurrencyFCFA,
} from '../lib/validation';

interface ClientOrdersViewProps {
  profile: UserProfile;
  users?: UserProfile[];
  clients: ClientRecord[];
  clientOrders: ClientOrder[];
  storageMode?: 'firestore' | 'backend';
  onRefresh?: () => Promise<void>;
}

export const ClientOrdersView: React.FC<ClientOrdersViewProps> = ({
  profile,
  users = [],
  clients,
  clientOrders,
  onRefresh,
}) => {
  const isAdmin = profile.role === 'admin';
  const [search, setSearch] = useState('');
  const [commercialFilter, setCommercialFilter] = useState<string>('all');
  const [groupByRep, setGroupByRep] = useState(true);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [showNewClient, setShowNewClient] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Client creation fields
  const [cCode, setCCode] = useState('');
  const [cCompany, setCCompany] = useState('');
  const [cContact, setCContact] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cSector, setCSector] = useState('');
  const [cCity, setCCity] = useState('');
  const [cAddress, setCAddress] = useState('');
  const [savingClient, setSavingClient] = useState(false);

  // Excel import modal state
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<ParsedExcelResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [parsingExcel, setParsingExcel] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // New order for selected client
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [orderRef, setOrderRef] = useState('');
  const [articlesSummary, setArticlesSummary] = useState('');
  const [totalAmount, setTotalAmount] = useState('');
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [initialPayment, setInitialPayment] = useState('');
  const [initialPaymentDate, setInitialPaymentDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [initialPaymentNote, setInitialPaymentNote] = useState('');
  const [savingOrder, setSavingOrder] = useState(false);

  // Add payment to existing order
  const [payingOrderId, setPayingOrderId] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [payNote, setPayNote] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);

  const ownerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) map.set(u.uid, u.displayName);
    for (const c of clients) {
      if (c.ownerId && c.ownerName && !map.has(c.ownerId)) map.set(c.ownerId, c.ownerName);
    }
    return map;
  }, [users, clients]);

  const commercialOptions = useMemo(() => {
    if (!isAdmin) return [];
    const seen = new Map<string, { uid: string; name: string; count: number }>();
    for (const u of users) {
      seen.set(u.uid, { uid: u.uid, name: u.displayName, count: 0 });
    }
    for (const c of clients) {
      const entry = seen.get(c.ownerId) || {
        uid: c.ownerId,
        name: c.ownerName || 'Commercial',
        count: 0,
      };
      entry.count += 1;
      seen.set(c.ownerId, entry);
    }
    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [isAdmin, users, clients]);

  const visibleClients = useMemo(() => {
    const base = isAdmin
      ? clients.filter((c) => commercialFilter === 'all' || c.ownerId === commercialFilter)
      : clients.filter((c) => c.ownerId === profile.uid);
    if (!search.trim()) return base;
    const q = search.toLowerCase();
    return base.filter((c) => {
      const repName = (c.ownerName || ownerNameMap.get(c.ownerId) || '').toLowerCase();
      return (
        (c.clientCode || '').toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        c.contactName.toLowerCase().includes(q) ||
        (c.contactPhone || '').toLowerCase().includes(q) ||
        (c.city || '').toLowerCase().includes(q) ||
        repName.includes(q)
      );
    });
  }, [clients, isAdmin, profile.uid, commercialFilter, search, ownerNameMap]);

  const groupedClients = useMemo(() => {
    const map = new Map<string, { ownerId: string; ownerName: string; clients: ClientRecord[] }>();
    for (const c of visibleClients) {
      const name = c.ownerName || ownerNameMap.get(c.ownerId) || 'Commercial';
      const g = map.get(c.ownerId) || { ownerId: c.ownerId, ownerName: name, clients: [] };
      g.clients.push(c);
      map.set(c.ownerId, g);
    }
    return Array.from(map.values()).sort((a, b) =>
      a.ownerName.localeCompare(b.ownerName, 'fr')
    );
  }, [visibleClients, ownerNameMap]);

  const activeClient = useMemo(() => {
    if (selectedClientId) {
      const found = visibleClients.find((c) => c.id === selectedClientId);
      if (found) return found;
    }
    return visibleClients[0] || null;
  }, [visibleClients, selectedClientId]);

  const ordersByClient = useMemo(() => {
    const map = new Map<string, ClientOrder[]>();
    for (const o of clientOrders) {
      if (profile.role !== 'admin' && o.ownerId !== profile.uid) continue;
      const list = map.get(o.clientId) || [];
      list.push(o);
      map.set(o.clientId, list);
    }
    return map;
  }, [clientOrders, profile.role, profile.uid]);

  const activeClientOrders = useMemo(
    () => (activeClient ? ordersByClient.get(activeClient.id) || [] : []),
    [activeClient, ordersByClient]
  );

  const clientFinancials = useMemo(() => {
    const totalOrdered = activeClientOrders.reduce((s, o) => s + o.totalAmount, 0);
    const totalPaid = activeClientOrders.reduce((s, o) => s + o.paidAmount, 0);
    const totalRemaining = activeClientOrders.reduce((s, o) => s + o.remainingAmount, 0);
    return { totalOrdered, totalPaid, totalRemaining };
  }, [activeClientOrders]);

  async function handleCreateClient(e: React.FormEvent) {
    e.preventDefault();
    if (!cCompany.trim() || !cContact.trim()) return;
    setSavingClient(true);
    setFeedback(null);
    try {
      const payload = {
        clientCode: clampText(cCode, FIELD_LIMITS.clientCode),
        companyName: clampText(cCompany, FIELD_LIMITS.companyName),
        contactName: clampText(cContact, FIELD_LIMITS.contactName),
        contactEmail: clampText(cEmail, FIELD_LIMITS.email),
        contactPhone: clampText(cPhone, FIELD_LIMITS.phone),
        sector: clampText(cSector, FIELD_LIMITS.sector),
        city: clampText(cCity, FIELD_LIMITS.city),
        address: clampText(cAddress || cCity, FIELD_LIMITS.address),
      };

      const res = await apiFetch<{ id?: string; queued?: boolean }>('/api/clients', {
        method: 'POST',
        body: JSON.stringify(payload),
        queueOffline: true,
        offlineLabel: `Nouveau client : ${payload.companyName}`,
        tempEntity: 'clients',
      });
      if (res?.id) setSelectedClientId(res.id);
      await onRefresh?.();
      setFeedback(
        res?.queued
          ? 'Fiche client enregistrée hors ligne (synchronisation automatique dès reconnexion).'
          : 'Fiche client enregistrée.'
      );

      setCCode('');
      setCCompany('');
      setCContact('');
      setCEmail('');
      setCPhone('');
      setCSector('');
      setCCity('');
      setCAddress('');
      setShowNewClient(false);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors de la création client.');
    } finally {
      setSavingClient(false);
    }
  }

  function handleOpenImportModal() {
    setShowImportModal(true);
    setImportFileName(null);
    setImportPreview(null);
    setImportError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  async function handleExcelFileSelected(file: File | null | undefined) {
    if (!file) return;
    setParsingExcel(true);
    setImportError(null);
    setImportPreview(null);
    setImportFileName(file.name);
    try {
      const parsed = await parseClientsExcelFile(file);
      if (parsed.validRows.length === 0) {
        setImportError(
          'Aucune ligne valide détectée. Vérifiez que votre fichier contient une colonne « Entreprise » ou « Nom client ».'
        );
      }
      setImportPreview(parsed);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Impossible de lire ce fichier Excel.'
      );
    } finally {
      setParsingExcel(false);
    }
  }

  async function handleConfirmExcelImport() {
    if (!importPreview || importPreview.validRows.length === 0) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setImportError(
        'Connexion internet requise pour importer un fichier Excel de clients.'
      );
      return;
    }

    setImportingExcel(true);
    setImportError(null);
    try {
      const res = await apiFetch<{
        importedCount: number;
        skippedDuplicates: number;
        invalidCount: number;
      }>('/api/clients/import', {
        method: 'POST',
        body: JSON.stringify({
          clients: importPreview.validRows.map((r) => ({
            clientCode: r.clientCode,
            companyName: r.companyName,
            contactName: r.contactName,
            contactPhone: r.contactPhone,
            contactEmail: r.contactEmail,
            city: r.city,
            sector: r.sector,
            address: r.address,
          })),
        }),
      });
      await onRefresh?.();
      setShowImportModal(false);
      setImportPreview(null);
      setImportFileName(null);
      const parts = [
        `${res.importedCount} client${res.importedCount > 1 ? 's' : ''} importé${res.importedCount > 1 ? 's' : ''}`,
      ];
      if (res.skippedDuplicates > 0) {
        parts.push(
          `${res.skippedDuplicates} doublon${res.skippedDuplicates > 1 ? 's' : ''} ignoré${res.skippedDuplicates > 1 ? 's' : ''}`
        );
      }
      if (res.invalidCount > 0) {
        parts.push(
          `${res.invalidCount} ligne${res.invalidCount > 1 ? 's' : ''} incomplète${res.invalidCount > 1 ? 's' : ''}`
        );
      }
      setFeedback(`Import Excel terminé : ${parts.join(', ')}.`);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Erreur lors de l’importation des clients.'
      );
    } finally {
      setImportingExcel(false);
    }
  }

  async function handleCreateOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!activeClient || !articlesSummary.trim()) return;
    const total = clampNumber(totalAmount, 0, FIELD_LIMITS.maxAmountFCFA);
    if (total <= 0) return;

    const firstPay = clampNumber(initialPayment, 0, total);
    const cleanOrderDate = clampText(orderDate, FIELD_LIMITS.prospectingDate);
    const cleanPayDate = clampText(initialPaymentDate, FIELD_LIMITS.prospectingDate) || cleanOrderDate;
    const cleanNote = clampText(initialPaymentNote, FIELD_LIMITS.paymentNote);
    const ref =
      orderRef.trim() ||
      `CMD-${new Date().getFullYear()}-${String(activeClientOrders.length + 1).padStart(3, '0')}`;

    setSavingOrder(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ queued?: boolean }>('/api/client-orders', {
        method: 'POST',
        body: JSON.stringify({
          clientId: activeClient.id,
          orderReference: clampText(ref, FIELD_LIMITS.orderReference),
          articlesSummary: clampText(articlesSummary, FIELD_LIMITS.articlesSummary),
          totalAmount: total,
          orderDate: cleanOrderDate,
          initialPayment: firstPay,
          initialPaymentDate: cleanPayDate,
          initialPaymentNote: cleanNote,
        }),
        queueOffline: true,
        offlineLabel: `Commande ${ref} (${activeClient.companyName})`,
        tempEntity: 'clientOrders',
      });
      await onRefresh?.();
      setFeedback(
        res?.queued
          ? `Commande ${ref} enregistrée hors ligne (synchronisation automatique).`
          : `Commande ${ref} enregistrée pour ${activeClient.companyName}.`
      );

      setOrderRef('');
      setArticlesSummary('');
      setTotalAmount('');
      setInitialPayment('');
      setInitialPaymentNote('');
      setShowNewOrder(false);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors de la création de commande.');
    } finally {
      setSavingOrder(false);
    }
  }

  async function handleAddPayment(e: React.FormEvent, order: ClientOrder) {
    e.preventDefault();
    if (order.remainingAmount <= 0) return;
    const added = clampNumber(payAmount, 0, order.remainingAmount);
    if (added <= 0) return;

    const cleanNote = clampText(payNote, FIELD_LIMITS.paymentNote);
    const cleanDate =
      clampText(payDate, FIELD_LIMITS.prospectingDate) || new Date().toISOString().slice(0, 10);

    setSavingPayment(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/client-orders/${encodeURIComponent(order.id)}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount: added,
          date: cleanDate,
          note: cleanNote,
        }),
        queueOffline: true,
        offlineLabel: `Paiement ${order.orderReference}`,
      });
      await onRefresh?.();
      setPayingOrderId(null);
      setPayAmount('');
      setPayNote('');
      setFeedback(
        `Paiement de ${formatCurrencyFCFA(added)} enregistré sur ${order.orderReference}.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors de l’ajout du paiement.');
    } finally {
      setSavingPayment(false);
    }
  }

  async function handleDeleteOrder(order: ClientOrder) {
    try {
      await apiFetch(`/api/client-orders/${encodeURIComponent(order.id)}`, {
        method: 'DELETE',
        queueOffline: true,
        offlineLabel: `Suppression commande ${order.orderReference}`,
      });
      await onRefresh?.();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Saisie Client & Suivi des Commandes
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Fiche détaillée de chaque client, historique complet de ses commandes, montants payés avec dates et soldes restants en FCFA.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleOpenImportModal}
            className="min-h-[42px] px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 text-sm font-medium rounded-xl inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            Importer Excel
          </button>
          <button
            type="button"
            onClick={() => setShowNewClient(true)}
            className="min-h-[42px] px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-xl inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Nouveau client
          </button>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center gap-2.5 p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Import Clients from Excel Modal */}
      {showImportModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-excel-title"
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl p-6 max-h-[90vh] overflow-y-auto space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="import-excel-title" className="text-lg font-bold text-slate-900">
                    Importer des clients depuis Excel
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Fichiers .xlsx, .xls ou .csv (max 1 000 clients, 5 Mo). Les colonnes françaises sont reconnues automatiquement.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-xs text-slate-600">
                <span className="font-semibold text-slate-800">Colonnes recommandées :</span>{' '}
                Code client, Entreprise, Contact principal, Téléphone, Email, Ville / Zone, Secteur, Adresse
              </div>
              <button
                type="button"
                onClick={downloadClientsExcelTemplate}
                className="min-h-[36px] px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-blue-600" />
                Modèle Excel
              </button>
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void handleExcelFileSelected(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-2xl p-6 text-center cursor-pointer transition-colors bg-slate-50/50"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => void handleExcelFileSelected(e.target.files?.[0])}
              />
              <Upload className="w-7 h-7 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-800">
                {parsingExcel
                  ? 'Lecture du fichier en cours…'
                  : importFileName
                    ? importFileName
                    : 'Cliquez ou déposez votre fichier Excel ici'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Formats acceptés : .xlsx, .xls, .csv
              </p>
            </div>

            {importError && (
              <div className="flex items-start gap-2.5 p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{importError}</span>
              </div>
            )}

            {importPreview && (
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <p className="text-[11px] text-slate-500">Lignes lues</p>
                    <p className="text-lg font-bold text-slate-900 tabular-nums">
                      {importPreview.rows.length}
                    </p>
                  </div>
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl">
                    <p className="text-[11px] text-emerald-700">Prêtes à importer</p>
                    <p className="text-lg font-bold text-emerald-700 tabular-nums">
                      {importPreview.validRows.length}
                    </p>
                  </div>
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl">
                    <p className="text-[11px] text-amber-700">Incomplètes</p>
                    <p className="text-lg font-bold text-amber-700 tabular-nums">
                      {importPreview.invalidCount}
                    </p>
                  </div>
                </div>

                {importPreview.rows.length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                      Aperçu ({Math.min(8, importPreview.rows.length)} première
                      {importPreview.rows.length > 1 ? 's' : ''} ligne
                      {importPreview.rows.length > 1 ? 's' : ''} sur {importPreview.rows.length})
                    </div>
                    <div className="overflow-x-auto max-h-60">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-100 text-slate-500 bg-white">
                            <th className="py-2 px-3 font-medium">Code</th>
                            <th className="py-2 px-3 font-medium">Entreprise</th>
                            <th className="py-2 px-3 font-medium">Contact</th>
                            <th className="py-2 px-3 font-medium">Téléphone</th>
                            <th className="py-2 px-3 font-medium">Ville</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {importPreview.rows.slice(0, 8).map((row) => (
                            <tr
                              key={row.rowNumber}
                              className={row.isValid ? 'bg-white' : 'bg-red-50/50 text-red-700'}
                            >
                              <td className="py-2 px-3 font-mono whitespace-nowrap">
                                {row.clientCode || '—'}
                              </td>
                              <td className="py-2 px-3 font-medium">
                                {row.companyName || row.error || '—'}
                              </td>
                              <td className="py-2 px-3">{row.contactName || '—'}</td>
                              <td className="py-2 px-3 tabular-nums whitespace-nowrap">
                                {row.contactPhone || '—'}
                              </td>
                              <td className="py-2 px-3">{row.city || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              Les clients dont le code client (ou le couple entreprise + contact) existe déjà seront automatiquement ignorés pour éviter les doublons. L&apos;importation nécessite une connexion internet active.
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="min-h-[40px] px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-xl cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={importingExcel || !importPreview || importPreview.validRows.length === 0}
                onClick={() => void handleConfirmExcelImport()}
                className="min-h-[40px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-medium rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {importingExcel
                  ? 'Importation…'
                  : `Importer ${importPreview?.validRows.length || 0} client${(importPreview?.validRows.length || 0) > 1 ? 's' : ''}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Client Modal */}
      {showNewClient && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-slate-900">Saisir un nouveau client</h2>
              <button
                type="button"
                onClick={() => setShowNewClient(false)}
                className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateClient} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Code client
                </label>
                <input
                  value={cCode}
                  onChange={(e) => setCCode(e.target.value)}
                  maxLength={FIELD_LIMITS.clientCode}
                  placeholder="Ex. CL-001"
                  className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm font-mono"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Entreprise / Nom du client *
                  </label>
                  <input
                    required
                    value={cCompany}
                    onChange={(e) => setCCompany(e.target.value)}
                    placeholder="Ex. Établissements Diallo & Fils"
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Contact principal *
                  </label>
                  <input
                    required
                    value={cContact}
                    onChange={(e) => setCContact(e.target.value)}
                    placeholder="Nom & prénom"
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Téléphone
                  </label>
                  <input
                    type="tel"
                    value={cPhone}
                    onChange={(e) => setCPhone(e.target.value)}
                    placeholder="+225 07 00 00 00 00"
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    value={cEmail}
                    onChange={(e) => setCEmail(e.target.value)}
                    placeholder="client@entreprise.com"
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Ville / Zone
                  </label>
                  <input
                    value={cCity}
                    onChange={(e) => setCCity(e.target.value)}
                    placeholder="Ex. Abidjan, Dakar, Douala"
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Secteur d&apos;activité
                  </label>
                  <input
                    value={cSector}
                    onChange={(e) => setCSector(e.target.value)}
                    placeholder="Ex. Commerce général, BTP"
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Adresse / Quartier
                </label>
                <input
                  value={cAddress}
                  onChange={(e) => setCAddress(e.target.value)}
                  placeholder="Adresse complète"
                  className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewClient(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-700 text-sm font-medium rounded-xl cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingClient}
                  className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-xl hover:bg-blue-700 cursor-pointer"
                >
                  {savingClient ? 'Enregistrement…' : 'Enregistrer le client'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Client Directory + Selected Client Orders Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Client List */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-100 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  isAdmin
                    ? 'Rechercher client, code, commercial…'
                    : 'Rechercher code, client, téléphone…'
                }
                className="w-full min-h-[40px] pl-9 pr-3 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {isAdmin && (
              <div className="flex items-center gap-2">
                <select
                  value={commercialFilter}
                  onChange={(e) => setCommercialFilter(e.target.value)}
                  aria-label="Filtrer les clients par commercial"
                  className="flex-1 min-w-0 min-h-[36px] px-2.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-700"
                >
                  <option value="all">
                    Tous les commerciaux ({clients.length})
                  </option>
                  {commercialOptions.map((opt) => (
                    <option key={opt.uid} value={opt.uid}>
                      {opt.name} ({opt.count})
                    </option>
                  ))}
                </select>
                {commercialFilter === 'all' && (
                  <button
                    type="button"
                    onClick={() => setGroupByRep((v) => !v)}
                    className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                      groupByRep
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Par commercial
                  </button>
                )}
              </div>
            )}
          </div>

          {visibleClients.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm text-slate-600">Aucun client enregistré.</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewClient(true)}
                  className="px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-xl cursor-pointer"
                >
                  Ajouter un client
                </button>
                <button
                  type="button"
                  onClick={handleOpenImportModal}
                  className="px-4 py-2 border border-slate-200 bg-white text-slate-700 text-xs font-medium rounded-xl cursor-pointer"
                >
                  Importer Excel
                </button>
              </div>
            </div>
          ) : (
            <div className="max-h-[620px] overflow-y-auto divide-y divide-slate-100">
              {isAdmin && groupByRep && commercialFilter === 'all'
                ? groupedClients.map((group) => (
                    <div key={group.ownerId}>
                      <div className="px-4 py-2 bg-slate-100/90 border-b border-slate-200 flex items-center justify-between gap-2 sticky top-0 z-10">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-800 truncate">
                          <UserIcon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          {group.ownerName}
                        </span>
                        <span className="text-[11px] font-medium text-slate-600 tabular-nums shrink-0">
                          {group.clients.length} client{group.clients.length > 1 ? 's' : ''}
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {group.clients.map((client) => {
                          const cOrders = ordersByClient.get(client.id) || [];
                          const cRemaining = cOrders.reduce((s, o) => s + o.remainingAmount, 0);
                          const selected = activeClient?.id === client.id;
                          return (
                            <button
                              key={client.id}
                              type="button"
                              onClick={() => {
                                setSelectedClientId(client.id);
                                setShowNewOrder(false);
                                setPayingOrderId(null);
                              }}
                              className={`w-full text-left p-4 transition-colors cursor-pointer ${
                                selected ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-semibold truncate">{client.companyName}</p>
                                <span
                                  className={`text-[11px] tabular-nums shrink-0 ${
                                    selected ? 'text-blue-200' : 'text-slate-500'
                                  }`}
                                >
                                  {cOrders.length} cmd
                                </span>
                              </div>
                              <p
                                className={`text-xs mt-0.5 truncate ${
                                  selected ? 'text-slate-300' : 'text-slate-500'
                                }`}
                              >
                                {client.clientCode ? (
                                  <span className="font-mono mr-1.5">{client.clientCode} ·</span>
                                ) : null}
                                {client.contactName}{' '}
                                {client.contactPhone ? `· ${client.contactPhone}` : ''}
                              </p>
                              <p
                                className={`inline-flex items-center gap-1 text-[11px] font-medium mt-1 ${
                                  selected ? 'text-blue-300' : 'text-blue-700'
                                }`}
                              >
                                <UserIcon className="w-3 h-3 shrink-0" />
                                {group.ownerName}
                              </p>
                              {cRemaining > 0 && (
                                <p
                                  className={`text-xs font-medium mt-1 tabular-nums ${
                                    selected ? 'text-amber-300' : 'text-amber-700'
                                  }`}
                                >
                                  Reste dû : {formatCurrencyFCFA(cRemaining)}
                                </p>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))
                : visibleClients.map((client) => {
                    const cOrders = ordersByClient.get(client.id) || [];
                    const cRemaining = cOrders.reduce((s, o) => s + o.remainingAmount, 0);
                    const selected = activeClient?.id === client.id;
                    const repName =
                      client.ownerName || ownerNameMap.get(client.ownerId) || 'Commercial';
                    return (
                      <button
                        key={client.id}
                        type="button"
                        onClick={() => {
                          setSelectedClientId(client.id);
                          setShowNewOrder(false);
                          setPayingOrderId(null);
                        }}
                        className={`w-full text-left p-4 transition-colors cursor-pointer ${
                          selected ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold truncate">{client.companyName}</p>
                          <span
                            className={`text-[11px] tabular-nums shrink-0 ${
                              selected ? 'text-blue-200' : 'text-slate-500'
                            }`}
                          >
                            {cOrders.length} cmd
                          </span>
                        </div>
                        <p
                          className={`text-xs mt-0.5 truncate ${
                            selected ? 'text-slate-300' : 'text-slate-500'
                          }`}
                        >
                          {client.clientCode ? (
                            <span className="font-mono mr-1.5">{client.clientCode} ·</span>
                          ) : null}
                          {client.contactName}{' '}
                          {client.contactPhone ? `· ${client.contactPhone}` : ''}
                        </p>
                        {isAdmin && (
                          <p
                            className={`inline-flex items-center gap-1 text-[11px] font-medium mt-1 ${
                              selected ? 'text-blue-300' : 'text-blue-700'
                            }`}
                          >
                            <UserIcon className="w-3 h-3 shrink-0" />
                            Commercial : {repName}
                          </p>
                        )}
                        {cRemaining > 0 && (
                          <p
                            className={`text-xs font-medium mt-1 tabular-nums ${
                              selected ? 'text-amber-300' : 'text-amber-700'
                            }`}
                          >
                            Reste dû : {formatCurrencyFCFA(cRemaining)}
                          </p>
                        )}
                      </button>
                    );
                  })}
            </div>
          )}
        </aside>

        {/* Right: Active Client Details & All Orders + Payments */}
        <div className="lg:col-span-8 space-y-5">
          {!activeClient ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
              Sélectionnez ou créez un client pour consulter ses coordonnées et saisir ses commandes en FCFA.
            </div>
          ) : (
            <>
              {/* Client Card Header & Info */}
              <section className="bg-white border border-slate-200 rounded-2xl p-6">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pb-5 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2">
                      <Building2 className="w-5 h-5 text-blue-600 shrink-0" />
                      <h2 className="text-xl font-bold text-slate-900">
                        {activeClient.companyName}
                      </h2>
                    </div>
                    <p className="text-sm text-slate-600 mt-1">
                      Contact : <span className="font-medium text-slate-900">{activeClient.contactName}</span>
                      {activeClient.sector ? ` · ${activeClient.sector}` : ''}
                    </p>
                    {isAdmin && (
                      <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
                        <UserIcon className="w-3.5 h-3.5" />
                        Commercial assigné :{' '}
                        {activeClient.ownerName ||
                          ownerNameMap.get(activeClient.ownerId) ||
                          'Commercial'}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-3 text-xs text-slate-600">
                      {activeClient.clientCode && (
                        <span className="inline-flex items-center gap-1 font-mono font-medium text-slate-800">
                          <Hash className="w-3.5 h-3.5 text-slate-400" />
                          {activeClient.clientCode}
                        </span>
                      )}
                      {activeClient.contactPhone && (
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <Phone className="w-3.5 h-3.5 text-slate-400" />
                          {activeClient.contactPhone}
                        </span>
                      )}
                      {activeClient.contactEmail && (
                        <span className="inline-flex items-center gap-1.5">
                          <Mail className="w-3.5 h-3.5 text-slate-400" />
                          {activeClient.contactEmail}
                        </span>
                      )}
                      {(activeClient.city || activeClient.address) && (
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" />
                          {activeClient.address || activeClient.city}
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowNewOrder((v) => !v)}
                    className="min-h-[42px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-xl inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Nouvelle commande
                  </button>
                </div>

                {/* Client Financial Totals in FCFA */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-5">
                  <div>
                    <p className="text-xs text-slate-500">Total des commandes</p>
                    <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                      {formatCurrencyFCFA(clientFinancials.totalOrdered)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Total montants payés</p>
                    <p className="mt-1 text-lg font-bold text-emerald-600 tabular-nums">
                      {formatCurrencyFCFA(clientFinancials.totalPaid)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Montant restant à payer</p>
                    <p className="mt-1 text-lg font-bold text-amber-600 tabular-nums">
                      {formatCurrencyFCFA(clientFinancials.totalRemaining)}
                    </p>
                  </div>
                </div>
              </section>

              {/* Add Order Form */}
              {showNewOrder && (
                <form
                  onSubmit={handleCreateOrder}
                  className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
                >
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <h3 className="text-base font-semibold text-slate-900">
                      Enregistrer une commande pour {activeClient.companyName}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowNewOrder(false)}
                      className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Référence commande
                      </label>
                      <input
                        value={orderRef}
                        onChange={(e) => setOrderRef(e.target.value)}
                        placeholder={`CMD-${new Date().getFullYear()}-001`}
                        className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Date de commande *
                      </label>
                      <input
                        type="date"
                        required
                        value={orderDate}
                        onChange={(e) => setOrderDate(e.target.value)}
                        className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Montant total (FCFA) *
                      </label>
                      <input
                        type="number"
                        min="1"
                        required
                        value={totalAmount}
                        onChange={(e) => setTotalAmount(e.target.value)}
                        placeholder="Ex. 450000"
                        className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Articles / Détails de la commande *
                    </label>
                    <input
                      required
                      value={articlesSummary}
                      onChange={(e) => setArticlesSummary(e.target.value)}
                      placeholder="Ex. 10 cartons de matériel bureautique, 2 imprimantes"
                      className="w-full min-h-[42px] px-3.5 border border-slate-300 rounded-xl text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2 border-t border-slate-100">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Montant payé initial (FCFA)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={initialPayment}
                        onChange={(e) => setInitialPayment(e.target.value)}
                        placeholder="0"
                        className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Date du paiement
                      </label>
                      <input
                        type="date"
                        value={initialPaymentDate}
                        onChange={(e) => setInitialPaymentDate(e.target.value)}
                        className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Note / Mode de paiement
                      </label>
                      <input
                        value={initialPaymentNote}
                        onChange={(e) => setInitialPaymentNote(e.target.value)}
                        placeholder="Ex. Espèces, Mobile Money"
                        className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewOrder(false)}
                      className="px-4 py-2 border border-slate-200 text-slate-700 text-xs font-medium rounded-xl cursor-pointer"
                    >
                      Annuler
                    </button>
                    <button
                      type="submit"
                      disabled={savingOrder}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-xl cursor-pointer"
                    >
                      {savingOrder ? 'Enregistrement…' : 'Enregistrer la commande'}
                    </button>
                  </div>
                </form>
              )}

              {/* All Orders & Payment History List */}
              <section className="space-y-4">
                {activeClientOrders.length === 0 ? (
                  <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
                    <p className="text-sm text-slate-600">
                      Aucune commande enregistrée pour {activeClient.companyName}.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowNewOrder(true)}
                      className="mt-3 px-4 py-2 bg-blue-600 text-white text-xs font-medium rounded-xl cursor-pointer"
                    >
                      Saisir la première commande
                    </button>
                  </div>
                ) : (
                  activeClientOrders.map((order) => (
                    <div
                      key={order.id}
                      className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2.5 text-xs text-slate-500 tabular-nums">
                            <span className="font-semibold text-slate-900 text-sm">
                              {order.orderReference}
                            </span>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5" />
                              Commandé le {order.orderDate}
                            </span>
                          </div>
                          <p className="text-sm text-slate-700 mt-1">{order.articlesSummary}</p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {order.remainingAmount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayingOrderId(
                                  payingOrderId === order.id ? null : order.id
                                );
                                setPayAmount(String(order.remainingAmount));
                              }}
                              className="min-h-[38px] px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                              Ajouter un paiement
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteOrder(order)}
                            title="Supprimer la commande"
                            className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Order Amounts Summary */}
                      <div className="grid grid-cols-3 gap-3 py-3 border-y border-slate-100 text-xs">
                        <div>
                          <span className="text-slate-500">Montant commande</span>
                          <p className="font-bold text-slate-900 text-sm tabular-nums mt-0.5">
                            {formatCurrencyFCFA(order.totalAmount)}
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-500">Montant payé</span>
                          <p className="font-bold text-emerald-600 text-sm tabular-nums mt-0.5">
                            {formatCurrencyFCFA(order.paidAmount)}
                          </p>
                        </div>
                        <div>
                          <span className="text-slate-500">Montant restant</span>
                          <p
                            className={`font-bold text-sm tabular-nums mt-0.5 ${
                              order.remainingAmount === 0
                                ? 'text-emerald-600'
                                : 'text-amber-600'
                            }`}
                          >
                            {order.remainingAmount === 0
                              ? 'Soldé (0 FCFA)'
                              : formatCurrencyFCFA(order.remainingAmount)}
                          </p>
                        </div>
                      </div>

                      {/* Dated Payment History */}
                      <div>
                        <p className="text-xs font-semibold text-slate-700 mb-2">
                          Historique des paiements ({order.payments.length})
                        </p>
                        {order.payments.length === 0 ? (
                          <p className="text-xs text-slate-500">
                            Aucun versement enregistré pour cette commande.
                          </p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="border-b border-slate-100 text-slate-500">
                                  <th className="py-1.5 pr-4 font-medium">Date de paiement</th>
                                  <th className="py-1.5 pr-4 font-medium">Note</th>
                                  <th className="py-1.5 text-right font-medium">Montant payé</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-50">
                                {order.payments.map((p, idx) => (
                                  <tr key={`${order.id}-pay-${idx}`}>
                                    <td className="py-1.5 pr-4 tabular-nums text-slate-700">
                                      {p.date}
                                    </td>
                                    <td className="py-1.5 pr-4 text-slate-500">
                                      {p.note || 'Versement client'}
                                    </td>
                                    <td className="py-1.5 text-right font-semibold text-emerald-600 tabular-nums">
                                      {formatCurrencyFCFA(p.amount)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>

                      {/* Inline Add Payment Form */}
                      {payingOrderId === order.id && (
                        <form
                          onSubmit={(e) => void handleAddPayment(e, order)}
                          className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end"
                        >
                          <div>
                            <label className="block text-[11px] font-medium text-slate-700 mb-1">
                              Montant payé (FCFA) *
                            </label>
                            <input
                              type="number"
                              min="1"
                              max={order.remainingAmount}
                              required
                              value={payAmount}
                              onChange={(e) => setPayAmount(e.target.value)}
                              className="w-full min-h-[38px] px-3 border border-slate-300 rounded-lg text-xs font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-700 mb-1">
                              Date du paiement *
                            </label>
                            <input
                              type="date"
                              required
                              value={payDate}
                              onChange={(e) => setPayDate(e.target.value)}
                              className="w-full min-h-[38px] px-3 border border-slate-300 rounded-lg text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-700 mb-1">
                              Mode / Note
                            </label>
                            <input
                              value={payNote}
                              onChange={(e) => setPayNote(e.target.value)}
                              placeholder="Virement, espèces…"
                              className="w-full min-h-[38px] px-3 border border-slate-300 rounded-lg text-xs"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={savingPayment}
                            className="min-h-[38px] px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium rounded-lg cursor-pointer"
                          >
                            {savingPayment ? 'Validation…' : 'Valider versement'}
                          </button>
                        </form>
                      )}
                    </div>
                  ))
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
