import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Mail,
  MapPin,
  Package,
  Phone,
  PlusCircle,
  Search,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { apiFetch } from '../lib/apiClient';
import {
  FieldReport,
  PROSPECTING_STATUS_LABELS,
  ProspectingEntry,
  ProspectingStatus,
  SentimentType,
  UserProfile,
  VisitType,
} from '../types';
import {
  clampNumber,
  clampText,
  FIELD_LIMITS,
  formatCurrencyFCFA,
  toDateFromFirestore,
} from '../lib/validation';
import { triggerBrowserNotification } from '../lib/notifications';

interface ProspectionViewProps {
  profile: UserProfile;
  users?: UserProfile[];
  prospectings: ProspectingEntry[];
  fieldReports: FieldReport[];
  storageMode?: 'firestore' | 'backend';
  onRefresh?: () => Promise<void>;
}

export const ProspectionView: React.FC<ProspectionViewProps> = ({
  profile,
  users = [],
  prospectings,
  fieldReports,
  onRefresh,
}) => {
  const isAdmin = profile.role === 'admin';
  const [mode, setMode] = useState<'prospection' | 'compte_rendu'>('prospection');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProspectingStatus>('all');
  const [commercialFilter, setCommercialFilter] = useState<string>('all');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Prospecting fields requested by user
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [prospectingDate, setProspectingDate] = useState(
    new Date().toISOString().slice(0, 10)
  );
  const [prospectingTime, setProspectingTime] = useState('10:00');
  const [prospectingLocation, setProspectingLocation] = useState('');
  const [requestedItems, setRequestedItems] = useState('');
  const [estimatedAmount, setEstimatedAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [createReminder, setCreateReminder] = useState(true);

  // Field report fields (mobile quick report)
  const [repCompany, setRepCompany] = useState('');
  const [repContact, setRepContact] = useState('');
  const [visitType, setVisitType] = useState<VisitType>('visite_terrain');
  const [repLocation, setRepLocation] = useState('');
  const [sentiment, setSentiment] = useState<SentimentType>('positif');
  const [summary, setSummary] = useState('');
  const [nextAction, setNextAction] = useState('');

  const ownerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    users.forEach((u) => {
      map.set(u.uid, u.displayName || u.email || 'Commercial');
    });
    prospectings.forEach((p) => {
      if (p.ownerId && p.ownerName && !map.has(p.ownerId)) {
        map.set(p.ownerId, p.ownerName);
      }
    });
    fieldReports.forEach((r) => {
      if (r.ownerId && r.ownerName && !map.has(r.ownerId)) {
        map.set(r.ownerId, r.ownerName);
      }
    });
    return map;
  }, [users, prospectings, fieldReports]);

  const commercialOptions = useMemo(() => {
    const ids = new Set<string>();
    users.filter((u) => u.role === 'commercial').forEach((u) => ids.add(u.uid));
    prospectings.forEach((p) => {
      if (p.ownerId) ids.add(p.ownerId);
    });
    fieldReports.forEach((r) => {
      if (r.ownerId) ids.add(r.ownerId);
    });
    return Array.from(ids)
      .map((uid) => ({ uid, name: ownerNameMap.get(uid) || 'Commercial' }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [users, prospectings, fieldReports, ownerNameMap]);

  const visibleProspectings = useMemo(() => {
    const base = isAdmin
      ? prospectings
      : prospectings.filter((p) => p.ownerId === profile.uid);
    return base.filter((p) => {
      if (isAdmin && commercialFilter !== 'all' && p.ownerId !== commercialFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      const repName = (ownerNameMap.get(p.ownerId) || p.ownerName || '').toLowerCase();
      return (
        p.companyName.toLowerCase().includes(q) ||
        p.contactName.toLowerCase().includes(q) ||
        p.requestedItems.toLowerCase().includes(q) ||
        p.prospectingLocation.toLowerCase().includes(q) ||
        repName.includes(q)
      );
    });
  }, [prospectings, isAdmin, profile.uid, commercialFilter, statusFilter, search, ownerNameMap]);

  const myReports = useMemo(() => {
    const base = isAdmin
      ? fieldReports
      : fieldReports.filter((r) => r.ownerId === profile.uid);
    const filtered = isAdmin && commercialFilter !== 'all'
      ? base.filter((r) => r.ownerId === commercialFilter)
      : base;
    return filtered.slice(0, isAdmin ? 30 : 8);
  }, [fieldReports, isAdmin, profile.uid, commercialFilter]);

  async function handleSaveProspecting(e: React.FormEvent) {
    e.preventDefault();
    if (
      !companyName.trim() ||
      !contactName.trim() ||
      !contactPhone.trim() ||
      !prospectingLocation.trim() ||
      !requestedItems.trim()
    ) {
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    const safeCompany = clampText(companyName, FIELD_LIMITS.companyName);
    const safeContact = clampText(contactName, FIELD_LIMITS.contactName);
    const safePhone = clampText(contactPhone, FIELD_LIMITS.phone);
    const safeEmail = clampText(contactEmail, FIELD_LIMITS.email);
    const safeLocation = clampText(prospectingLocation, FIELD_LIMITS.prospectingLocation);
    const safeDate = clampText(prospectingDate, FIELD_LIMITS.prospectingDate);
    const safeTime = clampText(prospectingTime, FIELD_LIMITS.prospectingTime);
    const safeItems = clampText(requestedItems, FIELD_LIMITS.requestedItems);
    const safeEst = clampNumber(estimatedAmount, 0, FIELD_LIMITS.maxAmountFCFA);
    const safeNotes = clampText(notes, FIELD_LIMITS.notes);

    try {
      const res = await apiFetch<{ id?: string; queued?: boolean }>('/api/prospectings', {
        method: 'POST',
        body: JSON.stringify({
          companyName: safeCompany,
          contactName: safeContact,
          contactPhone: safePhone,
          contactEmail: safeEmail,
          prospectingDate: safeDate,
          prospectingTime: safeTime,
          prospectingLocation: safeLocation,
          requestedItems: safeItems,
          estimatedAmount: safeEst,
          notes: safeNotes,
          createReminder,
        }),
        queueOffline: true,
        offlineLabel: `Prospection : ${safeCompany}`,
        tempEntity: 'prospectings',
      });
      await onRefresh?.();
      setFeedback(
        res?.queued
          ? 'Prospection enregistrée hors ligne (synchronisation automatique dès reconnexion).'
          : 'Prospection enregistrée.'
      );

      void triggerBrowserNotification(
        'Prospection enregistrée',
        `${safeCompany} · ${safeDate} à ${safeTime} (${safeLocation})`,
        res?.id || `${Date.now()}`
      );

      setCompanyName('');
      setContactName('');
      setContactPhone('');
      setContactEmail('');
      setProspectingLocation('');
      setRequestedItems('');
      setEstimatedAmount('');
      setNotes('');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveReport(e: React.FormEvent) {
    e.preventDefault();
    if (!repCompany.trim() || !repContact.trim() || !summary.trim()) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const payload = {
        clientName: clampText(repContact, FIELD_LIMITS.contactName),
        companyName: clampText(repCompany, FIELD_LIMITS.companyName),
        visitType,
        location: clampText(repLocation || 'Sur site', FIELD_LIMITS.address),
        summary: clampText(summary, FIELD_LIMITS.summary),
        nextAction: clampText(nextAction, FIELD_LIMITS.nextAction),
        sentiment,
      };
      const res = await apiFetch<{ queued?: boolean }>('/api/field-reports', {
        method: 'POST',
        body: JSON.stringify(payload),
        queueOffline: true,
        offlineLabel: `Compte-rendu : ${payload.companyName}`,
        tempEntity: 'fieldReports',
      });
      await onRefresh?.();
      setFeedback(
        res?.queued
          ? 'Compte-rendu terrain enregistré hors ligne (synchronisation automatique dès reconnexion).'
          : 'Compte-rendu terrain enregistré.'
      );
      setRepCompany('');
      setRepContact('');
      setRepLocation('');
      setSummary('');
      setNextAction('');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusChange(entry: ProspectingEntry, status: ProspectingStatus) {
    try {
      await apiFetch(`/api/prospectings/${encodeURIComponent(entry.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
        queueOffline: true,
        offlineLabel: `Statut prospection : ${entry.companyName}`,
      });
      await onRefresh?.();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur de mise à jour.');
    }
  }

  async function handleDeleteProspecting(entry: ProspectingEntry) {
    try {
      await apiFetch(`/api/prospectings/${encodeURIComponent(entry.id)}`, {
        method: 'DELETE',
        queueOffline: true,
        offlineLabel: `Suppression prospection : ${entry.companyName}`,
      });
      await onRefresh?.();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erreur de suppression.');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Prospection Terrain & Comptes-rendus
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Enregistrez chaque prospection avec entreprise, contact, numéro, mail, date, heure, lieu et articles demandés.
          </p>
        </div>

        <div className="inline-flex p-1 bg-slate-100 rounded-xl self-start">
          <button
            type="button"
            onClick={() => {
              setMode('prospection');
              setFeedback(null);
            }}
            className={`min-h-[42px] px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'prospection'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Prospection
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('compte_rendu');
              setFeedback(null);
            }}
            className={`min-h-[42px] px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'compte_rendu'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Compte-rendu terrain
          </button>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center gap-2.5 p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Column */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6">
          {mode === 'prospection' ? (
            <form onSubmit={handleSaveProspecting} className="space-y-4">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                <PlusCircle className="w-5 h-5 text-blue-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  Nouvelle fiche de prospection
                </h2>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Entreprise *
                </label>
                <input
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Nom de l'entreprise prospectée"
                  className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nom du contact *
                  </label>
                  <input
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Nom & prénom"
                    className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Numéro de téléphone *
                  </label>
                  <input
                    type="tel"
                    required
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    placeholder="+225 07 00 00 00 00"
                    className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Mail du contact
                </label>
                <input
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="contact@entreprise.com"
                  className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3.5">
                <div>
                  <label className="flex items-center gap-1 text-xs font-medium text-slate-700 mb-1">
                    <Calendar className="w-3.5 h-3.5" />
                    Date de la prospection *
                  </label>
                  <input
                    type="date"
                    required
                    value={prospectingDate}
                    onChange={(e) => setProspectingDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="flex items-center gap-1 text-xs font-medium text-slate-700 mb-1">
                    <Clock className="w-3.5 h-3.5" />
                    Heure *
                  </label>
                  <input
                    type="time"
                    required
                    value={prospectingTime}
                    onChange={(e) => setProspectingTime(e.target.value)}
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="flex items-center gap-1 text-xs font-medium text-slate-700 mb-1">
                  <MapPin className="w-3.5 h-3.5" />
                  Lieu de la prospection *
                </label>
                <input
                  required
                  value={prospectingLocation}
                  onChange={(e) => setProspectingLocation(e.target.value)}
                  placeholder="Quartier, rue, zone industrielle…"
                  className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="flex items-center gap-1 text-xs font-medium text-slate-700 mb-1">
                  <Package className="w-3.5 h-3.5" />
                  Articles demandés *
                </label>
                <textarea
                  rows={2}
                  required
                  value={requestedItems}
                  onChange={(e) => setRequestedItems(e.target.value)}
                  placeholder="Listez les produits, références ou quantités souhaitées par le prospect…"
                  className="w-full p-3 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Estimation budgétaire (FCFA)
                </label>
                <input
                  type="number"
                  min="0"
                  value={estimatedAmount}
                  onChange={(e) => setEstimatedAmount(e.target.value)}
                  placeholder="Ex. 1500000"
                  className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Observations / Notes
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Commentaires complémentaires…"
                  className="w-full p-3 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <label className="flex items-center gap-3 min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer">
                <input
                  type="checkbox"
                  checked={createReminder}
                  onChange={(e) => setCreateReminder(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                <span className="text-xs font-medium text-slate-700">
                  Ajouter un rappel push de rendez-vous pour cette prospection
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium rounded-xl cursor-pointer"
              >
                {submitting ? 'Enregistrement…' : 'Enregistrer la prospection'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSaveReport} className="space-y-4">
              <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
                <FileText className="w-5 h-5 text-blue-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  Compte-rendu terrain rapide
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Entreprise *
                  </label>
                  <input
                    required
                    value={repCompany}
                    onChange={(e) => setRepCompany(e.target.value)}
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Contact *
                  </label>
                  <input
                    required
                    value={repContact}
                    onChange={(e) => setRepContact(e.target.value)}
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Type d&apos;échange
                  </label>
                  <select
                    value={visitType}
                    onChange={(e) => setVisitType(e.target.value as VisitType)}
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm bg-white"
                  >
                    <option value="visite_terrain">Visite terrain</option>
                    <option value="appel">Appel téléphonique</option>
                    <option value="visioconference">Visioconférence</option>
                    <option value="salon">Salon / Événement</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Lieu
                  </label>
                  <input
                    value={repLocation}
                    onChange={(e) => setRepLocation(e.target.value)}
                    className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['positif', 'neutre', 'risque'] as SentimentType[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSentiment(s)}
                    className={`min-h-[40px] px-2 text-xs font-medium rounded-xl border cursor-pointer ${
                      sentiment === s
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {s === 'positif' ? 'Favorable' : s === 'neutre' ? 'Neutre' : 'À surveiller'}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Compte-rendu détaillé *
                </label>
                <textarea
                  rows={3}
                  required
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  className="w-full p-3 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Prochaine action
                </label>
                <input
                  value={nextAction}
                  onChange={(e) => setNextAction(e.target.value)}
                  className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium rounded-xl cursor-pointer"
              >
                {submitting ? 'Enregistrement…' : 'Synchroniser le compte-rendu'}
              </button>
            </form>
          )}
        </div>

        {/* List Column */}
        <div className="lg:col-span-7 space-y-4">
          {mode === 'prospection' ? (
            <>
              <div className="flex flex-col sm:flex-row gap-3 justify-between flex-wrap">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={
                      isAdmin
                        ? 'Rechercher entreprise, contact, article, commercial…'
                        : 'Rechercher entreprise, contact, article demandé…'
                    }
                    className="w-full min-h-[42px] pl-9 pr-3 bg-white border border-slate-200 rounded-xl text-sm"
                  />
                </div>
                {isAdmin && (
                  <select
                    value={commercialFilter}
                    onChange={(e) => setCommercialFilter(e.target.value)}
                    className="min-h-[42px] px-3 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700"
                  >
                    <option value="all">Tous les commerciaux</option>
                    {commercialOptions.map((c) => (
                      <option key={c.uid} value={c.uid}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as 'all' | ProspectingStatus)}
                  className="min-h-[42px] px-3 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-700"
                >
                  <option value="all">Tous les statuts</option>
                  {(Object.keys(PROSPECTING_STATUS_LABELS) as ProspectingStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {PROSPECTING_STATUS_LABELS[st].label}
                    </option>
                  ))}
                </select>
              </div>

              {visibleProspectings.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
                  Aucune prospection enregistrée pour ces critères.
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleProspectings.map((item) => {
                    const repName = ownerNameMap.get(item.ownerId) || item.ownerName || 'Commercial';
                    return (
                    <div
                      key={item.id}
                      className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-bold text-slate-900">
                              {item.companyName}
                            </h3>
                            {isAdmin && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-100 text-[11px] font-medium">
                                <UserIcon className="w-3 h-3" />
                                {repName}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 mt-0.5">
                            Contact : <span className="font-medium text-slate-900">{item.contactName}</span>
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <select
                            value={item.status}
                            onChange={(e) =>
                              void handleStatusChange(item, e.target.value as ProspectingStatus)
                            }
                            className={`text-xs font-medium bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 ${PROSPECTING_STATUS_LABELS[item.status].tone}`}
                          >
                            {(Object.keys(PROSPECTING_STATUS_LABELS) as ProspectingStatus[]).map(
                              (st) => (
                                <option key={st} value={st}>
                                  {PROSPECTING_STATUS_LABELS[st].label}
                                </option>
                              )
                            )}
                          </select>
                          <button
                            type="button"
                            onClick={() => void handleDeleteProspecting(item)}
                            className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Supprimer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Phone className="w-3.5 h-3.5 text-slate-400" />
                          {item.contactPhone}
                        </span>
                        {item.contactEmail && (
                          <span className="inline-flex items-center gap-1">
                            <Mail className="w-3.5 h-3.5 text-slate-400" />
                            {item.contactEmail}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {item.prospectingDate} à {item.prospectingTime}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" />
                          {item.prospectingLocation}
                        </span>
                      </div>

                      <div className="pt-2.5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <p className="text-xs text-slate-800">
                          <span className="font-semibold text-slate-900">Articles demandés : </span>
                          {item.requestedItems}
                        </p>
                        {typeof item.estimatedAmount === 'number' && item.estimatedAmount > 0 && (
                          <span className="text-xs font-bold text-blue-600 tabular-nums shrink-0">
                            {formatCurrencyFCFA(item.estimatedAmount)}
                          </span>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                <h2 className="text-base font-semibold text-slate-900">
                  Derniers comptes-rendus terrain
                </h2>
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
              </div>
              {myReports.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  Aucun compte-rendu terrain enregistré.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {myReports.map((rep) => {
                    const repName = ownerNameMap.get(rep.ownerId) || rep.ownerName || 'Commercial';
                    return (
                      <div key={rep.id} className="py-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-slate-900">
                              {rep.companyName} · {rep.clientName}
                            </p>
                            {isAdmin && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-100 text-[11px] font-medium">
                                <UserIcon className="w-3 h-3" />
                                {repName}
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-slate-500 tabular-nums shrink-0">
                            {toDateFromFirestore(rep.createdAt).toLocaleDateString('fr-FR')}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{rep.location || 'Sur site'}</p>
                        <p className="text-xs text-slate-700 mt-1.5 leading-relaxed">{rep.summary}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
