import React, { useMemo, useState } from 'react';
import { CheckCircle2, Search, ShoppingBag, Trash2, User as UserIcon } from 'lucide-react';
import { apiFetch } from '../lib/apiClient';
import {
  DELIVERY_STATUS_LABELS,
  DeliveryStatus,
  DirectPurchase,
  UserProfile,
} from '../types';
import {
  clampNumber,
  clampText,
  FIELD_LIMITS,
  formatCurrencyFCFA,
} from '../lib/validation';

interface DirectPurchaseViewProps {
  profile: UserProfile;
  users?: UserProfile[];
  directPurchases: DirectPurchase[];
  storageMode?: 'firestore' | 'backend';
  onRefresh?: () => Promise<void>;
}

export const DirectPurchaseView: React.FC<DirectPurchaseViewProps> = ({
  profile,
  users = [],
  directPurchases,
  onRefresh,
}) => {
  const isAdmin = profile.role === 'admin';
  const [clientName, setClientName] = useState('');
  const [clientContact, setClientContact] = useState('');
  const [articleName, setArticleName] = useState('');
  const [amount, setAmount] = useState('');
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [deliveryDate, setDeliveryDate] = useState(new Date().toISOString().slice(0, 10));
  const [deliveryStatus, setDeliveryStatus] = useState<DeliveryStatus>('en_preparation');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [commercialFilter, setCommercialFilter] = useState<string>('all');

  const ownerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    users.forEach((u) => {
      map.set(u.uid, u.displayName || u.email || 'Commercial');
    });
    directPurchases.forEach((p) => {
      if (p.ownerId && p.ownerName && !map.has(p.ownerId)) {
        map.set(p.ownerId, p.ownerName);
      }
    });
    return map;
  }, [users, directPurchases]);

  const commercialOptions = useMemo(() => {
    const ids = new Set<string>();
    users.filter((u) => u.role === 'commercial').forEach((u) => ids.add(u.uid));
    directPurchases.forEach((p) => {
      if (p.ownerId) ids.add(p.ownerId);
    });
    return Array.from(ids)
      .map((uid) => ({ uid, name: ownerNameMap.get(uid) || 'Commercial' }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [users, directPurchases, ownerNameMap]);

  const visiblePurchases = useMemo(() => {
    const base = isAdmin
      ? directPurchases
      : directPurchases.filter((p) => p.ownerId === profile.uid);
    return base.filter((p) => {
      if (isAdmin && commercialFilter !== 'all' && p.ownerId !== commercialFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      const repName = (ownerNameMap.get(p.ownerId) || p.ownerName || '').toLowerCase();
      return (
        p.clientName.toLowerCase().includes(q) ||
        p.clientContact.toLowerCase().includes(q) ||
        p.articleName.toLowerCase().includes(q) ||
        repName.includes(q)
      );
    });
  }, [directPurchases, isAdmin, profile.uid, commercialFilter, search, ownerNameMap]);

  const totalAmount = useMemo(
    () => visiblePurchases.reduce((s, p) => s + p.amount, 0),
    [visiblePurchases]
  );
  const deliveredCount = useMemo(
    () => visiblePurchases.filter((p) => p.deliveryStatus === 'livree').length,
    [visiblePurchases]
  );

  async function handleSavePurchase(e: React.FormEvent) {
    e.preventDefault();
    if (
      !clientName.trim() ||
      !clientContact.trim() ||
      !articleName.trim() ||
      !orderDate ||
      !deliveryDate
    ) {
      return;
    }

    const numericAmount = clampNumber(amount, 0, FIELD_LIMITS.maxAmountFCFA);
    if (numericAmount <= 0) return;

    setSaving(true);
    setFeedback(null);
    try {
      const payload = {
        clientName: clampText(clientName, FIELD_LIMITS.contactName),
        clientContact: clampText(clientContact, FIELD_LIMITS.clientContact),
        articleName: clampText(articleName, FIELD_LIMITS.articleName),
        amount: numericAmount,
        orderDate: clampText(orderDate, FIELD_LIMITS.prospectingDate),
        deliveryDate: clampText(deliveryDate, FIELD_LIMITS.prospectingDate),
        deliveryStatus,
      };
      const res = await apiFetch<{ queued?: boolean }>('/api/direct-purchases', {
        method: 'POST',
        body: JSON.stringify(payload),
        queueOffline: true,
        offlineLabel: `Achat direct : ${payload.clientName}`,
        tempEntity: 'directPurchases',
      });
      await onRefresh?.();
      setFeedback(
        res?.queued
          ? 'Achat direct enregistré hors ligne (synchronisation automatique dès reconnexion).'
          : 'Achat direct enregistré.'
      );
      setClientName('');
      setClientContact('');
      setArticleName('');
      setAmount('');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(purchase: DirectPurchase, nextStatus: DeliveryStatus) {
    try {
      await apiFetch(`/api/direct-purchases/${encodeURIComponent(purchase.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ deliveryStatus: nextStatus }),
        queueOffline: true,
        offlineLabel: `Statut livraison : ${purchase.clientName}`,
      });
      await onRefresh?.();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur de mise à jour.');
    }
  }

  async function handleDelete(purchase: DirectPurchase) {
    try {
      await apiFetch(`/api/direct-purchases/${encodeURIComponent(purchase.id)}`, {
        method: 'DELETE',
        queueOffline: true,
        offlineLabel: `Suppression achat : ${purchase.clientName}`,
      });
      await onRefresh?.();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur de suppression.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Achat Direct</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Enregistrez les ventes directes avec client, contact, article, montant en FCFA, date de commande et date de livraison.
        </p>
      </div>

      {feedback && (
        <div className="flex items-center gap-2.5 p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">Volume achats directs</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCurrencyFCFA(totalAmount)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">Commandes enregistrées</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {visiblePurchases.length}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">Livraisons effectuées</p>
          <p className="mt-2 text-2xl font-bold text-emerald-600 tabular-nums">
            {deliveredCount} / {visiblePurchases.length}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Direct Purchase Form */}
        <form
          onSubmit={handleSavePurchase}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <ShoppingBag className="w-5 h-5 text-blue-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Nouvel achat direct
            </h2>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nom du client *
            </label>
            <input
              required
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="Nom complet ou entreprise"
              className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Contact du client *
            </label>
            <input
              required
              value={clientContact}
              onChange={(e) => setClientContact(e.target.value)}
              placeholder="Téléphone ou email"
              className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nom de l&apos;article *
            </label>
            <input
              required
              value={articleName}
              onChange={(e) => setArticleName(e.target.value)}
              placeholder="Désignation de l'article"
              className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Montant de l&apos;achat (FCFA) *
            </label>
            <input
              type="number"
              min="1"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Ex. 125000"
              className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm font-mono tabular-nums"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Date de commande *
              </label>
              <input
                type="date"
                required
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Date de livraison *
              </label>
              <input
                type="date"
                required
                value={deliveryDate}
                onChange={(e) => setDeliveryDate(e.target.value)}
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Statut de livraison
            </label>
            <select
              value={deliveryStatus}
              onChange={(e) => setDeliveryStatus(e.target.value as DeliveryStatus)}
              className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm bg-white"
            >
              <option value="en_preparation">En préparation</option>
              <option value="en_cours">En livraison</option>
              <option value="livree">Livrée</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[46px] px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium rounded-xl cursor-pointer"
          >
            {saving ? 'Enregistrement…' : 'Enregistrer l’achat direct'}
          </button>
        </form>

        {/* Direct Purchases Ledger Table */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">
              Liste des achats directs
            </h2>
            <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
              {isAdmin && (
                <select
                  value={commercialFilter}
                  onChange={(e) => setCommercialFilter(e.target.value)}
                  className="min-h-[38px] px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700"
                >
                  <option value="all">Tous les commerciaux</option>
                  {commercialOptions.map((c) => (
                    <option key={c.uid} value={c.uid}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    isAdmin ? 'Client, article, commercial…' : 'Filtrer par client ou article…'
                  }
                  className="w-full min-h-[38px] pl-9 pr-3 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                />
              </div>
            </div>
          </div>

          {visiblePurchases.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Aucun achat direct enregistré pour le moment.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Client & Contact</th>
                    <th className="py-3 px-4">Article</th>
                    <th className="py-3 px-4 text-right">Montant</th>
                    <th className="py-3 px-4">Commande / Livraison</th>
                    <th className="py-3 px-4">Statut</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {visiblePurchases.map((pur) => {
                    const repName = ownerNameMap.get(pur.ownerId) || pur.ownerName || 'Commercial';
                    return (
                    <tr key={pur.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{pur.clientName}</p>
                        <p className="text-xs text-slate-500">{pur.clientContact}</p>
                        {isAdmin && (
                          <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-100 text-[11px] font-medium">
                            <UserIcon className="w-3 h-3" />
                            {repName}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-800">{pur.articleName}</td>
                      <td className="py-3 px-4 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrencyFCFA(pur.amount)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                        <p>Cmd : {pur.orderDate}</p>
                        <p className="text-slate-500">Liv : {pur.deliveryDate}</p>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={pur.deliveryStatus}
                          onChange={(e) =>
                            void handleStatusChange(pur, e.target.value as DeliveryStatus)
                          }
                          className={`text-xs font-medium bg-white border border-slate-200 rounded-lg px-2 py-1 ${DELIVERY_STATUS_LABELS[pur.deliveryStatus].tone}`}
                        >
                          {(Object.keys(DELIVERY_STATUS_LABELS) as DeliveryStatus[]).map((st) => (
                            <option key={st} value={st}>
                              {DELIVERY_STATUS_LABELS[st].label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDelete(pur)}
                          title="Supprimer"
                          className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
