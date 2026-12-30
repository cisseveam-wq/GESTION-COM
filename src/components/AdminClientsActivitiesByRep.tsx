import React, { useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckSquare,
  Compass,
  FileText,
  Layers,
  List,
  ReceiptText,
  Search,
  ShoppingBag,
  User as UserIcon,
} from 'lucide-react';
import {
  ClientOrder,
  ClientRecord,
  DELIVERY_STATUS_LABELS,
  DirectPurchase,
  FieldReport,
  PROSPECTING_STATUS_LABELS,
  ProspectingEntry,
  SalesTask,
  UserProfile,
} from '../types';
import { formatCurrencyFCFA, toDateFromFirestore } from '../lib/validation';

interface AdminClientsActivitiesByRepProps {
  users: UserProfile[];
  clients: ClientRecord[];
  clientOrders: ClientOrder[];
  prospectings: ProspectingEntry[];
  directPurchases: DirectPurchase[];
  fieldReports: FieldReport[];
  tasks: SalesTask[];
  selectedCommercialId: string;
  onSelectCommercialId: (uid: string) => void;
}

type ActivityKind = 'all' | 'commande' | 'prospection' | 'achat_direct' | 'compte_rendu' | 'tache';

interface UnifiedActivity {
  id: string;
  kind: Exclude<ActivityKind, 'all'>;
  ownerId: string;
  ownerName: string;
  title: string;
  subtitle: string;
  dateLabel: string;
  sortTime: number;
  amount?: number;
  statusLabel?: string;
  statusTone?: string;
}

const KIND_META: Record<
  Exclude<ActivityKind, 'all'>,
  { label: string; icon: React.ComponentType<{ className?: string }>; badgeClass: string }
> = {
  commande: {
    label: 'Commande',
    icon: ReceiptText,
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  prospection: {
    label: 'Prospection',
    icon: Compass,
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  achat_direct: {
    label: 'Achat direct',
    icon: ShoppingBag,
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  compte_rendu: {
    label: 'Compte-rendu',
    icon: FileText,
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  tache: {
    label: 'Tâche / RDV',
    icon: CheckSquare,
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

export const AdminClientsActivitiesByRep: React.FC<AdminClientsActivitiesByRepProps> = ({
  users,
  clients,
  clientOrders,
  prospectings,
  directPurchases,
  fieldReports,
  tasks,
  selectedCommercialId,
  onSelectCommercialId,
}) => {
  const [subTab, setSubTab] = useState<'clients' | 'activites'>('clients');
  const [activityKind, setActivityKind] = useState<ActivityKind>('all');
  const [groupByRep, setGroupByRep] = useState(true);
  const [search, setSearch] = useState('');

  const ownerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      map.set(u.uid, u.displayName);
    }
    for (const c of clients) {
      if (c.ownerId && c.ownerName && !map.has(c.ownerId)) map.set(c.ownerId, c.ownerName);
    }
    for (const p of prospectings) {
      if (p.ownerId && p.ownerName && !map.has(p.ownerId)) map.set(p.ownerId, p.ownerName);
    }
    for (const o of clientOrders) {
      if (o.ownerId && o.ownerName && !map.has(o.ownerId)) map.set(o.ownerId, o.ownerName);
    }
    for (const d of directPurchases) {
      if (d.ownerId && d.ownerName && !map.has(d.ownerId)) map.set(d.ownerId, d.ownerName);
    }
    for (const r of fieldReports) {
      if (r.ownerId && r.ownerName && !map.has(r.ownerId)) map.set(r.ownerId, r.ownerName);
    }
    return map;
  }, [users, clients, prospectings, clientOrders, directPurchases, fieldReports]);

  const commercialOptions = useMemo(() => {
    const seen = new Map<string, { uid: string; name: string; clientCount: number }>();
    for (const u of users) {
      seen.set(u.uid, { uid: u.uid, name: u.displayName, clientCount: 0 });
    }
    for (const c of clients) {
      const existing = seen.get(c.ownerId) || {
        uid: c.ownerId,
        name: c.ownerName || 'Commercial',
        clientCount: 0,
      };
      existing.clientCount += 1;
      seen.set(c.ownerId, existing);
    }
    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [users, clients]);

  const ordersByClient = useMemo(() => {
    const map = new Map<string, ClientOrder[]>();
    for (const o of clientOrders) {
      const list = map.get(o.clientId) || [];
      list.push(o);
      map.set(o.clientId, list);
    }
    return map;
  }, [clientOrders]);

  const filteredClients = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter((c) => {
      if (selectedCommercialId !== 'all' && c.ownerId !== selectedCommercialId) return false;
      if (!q) return true;
      const repName = (c.ownerName || ownerNameMap.get(c.ownerId) || '').toLowerCase();
      return (
        (c.clientCode || '').toLowerCase().includes(q) ||
        c.companyName.toLowerCase().includes(q) ||
        c.contactName.toLowerCase().includes(q) ||
        (c.city || '').toLowerCase().includes(q) ||
        (c.contactPhone || '').toLowerCase().includes(q) ||
        repName.includes(q)
      );
    });
  }, [clients, selectedCommercialId, search, ownerNameMap]);

  const groupedClients = useMemo(() => {
    const groups = new Map<
      string,
      { ownerId: string; ownerName: string; clients: ClientRecord[]; totalOrdered: number; totalRemaining: number }
    >();
    for (const c of filteredClients) {
      const name = c.ownerName || ownerNameMap.get(c.ownerId) || 'Commercial';
      const g = groups.get(c.ownerId) || {
        ownerId: c.ownerId,
        ownerName: name,
        clients: [],
        totalOrdered: 0,
        totalRemaining: 0,
      };
      g.clients.push(c);
      const cOrders = ordersByClient.get(c.id) || [];
      g.totalOrdered += cOrders.reduce((s, o) => s + o.totalAmount, 0);
      g.totalRemaining += cOrders.reduce((s, o) => s + o.remainingAmount, 0);
      groups.set(c.ownerId, g);
    }
    return Array.from(groups.values()).sort((a, b) =>
      a.ownerName.localeCompare(b.ownerName, 'fr')
    );
  }, [filteredClients, ownerNameMap, ordersByClient]);

  const allActivities = useMemo<UnifiedActivity[]>(() => {
    const items: UnifiedActivity[] = [];

    for (const o of clientOrders) {
      const dt = o.orderDate ? new Date(`${o.orderDate.slice(0, 10)}T12:00:00`) : toDateFromFirestore(o.createdAt);
      items.push({
        id: `cmd_${o.id}`,
        kind: 'commande',
        ownerId: o.ownerId,
        ownerName: o.ownerName || ownerNameMap.get(o.ownerId) || 'Commercial',
        title: `${o.clientName} — ${o.orderReference}`,
        subtitle: o.articlesSummary,
        dateLabel: o.orderDate || dt.toLocaleDateString('fr-FR'),
        sortTime: Number.isNaN(dt.getTime()) ? toDateFromFirestore(o.createdAt).getTime() : dt.getTime(),
        amount: o.totalAmount,
        statusLabel:
          o.remainingAmount > 0
            ? `Reste ${formatCurrencyFCFA(o.remainingAmount)}`
            : 'Soldée',
        statusTone: o.remainingAmount > 0 ? 'text-amber-700' : 'text-emerald-700',
      });
    }

    for (const p of prospectings) {
      const dt = p.prospectingDate
        ? new Date(`${p.prospectingDate.slice(0, 10)}T${p.prospectingTime || '12:00'}:00`)
        : toDateFromFirestore(p.createdAt);
      const st = PROSPECTING_STATUS_LABELS[p.status];
      items.push({
        id: `prsp_${p.id}`,
        kind: 'prospection',
        ownerId: p.ownerId,
        ownerName: p.ownerName || ownerNameMap.get(p.ownerId) || 'Commercial',
        title: `${p.companyName} (${p.contactName})`,
        subtitle: `${p.requestedItems} · ${p.prospectingLocation}`,
        dateLabel: `${p.prospectingDate}${p.prospectingTime ? ` à ${p.prospectingTime}` : ''}`,
        sortTime: Number.isNaN(dt.getTime()) ? toDateFromFirestore(p.createdAt).getTime() : dt.getTime(),
        amount: p.estimatedAmount && p.estimatedAmount > 0 ? p.estimatedAmount : undefined,
        statusLabel: st?.label,
        statusTone: st?.tone,
      });
    }

    for (const d of directPurchases) {
      const dt = d.orderDate ? new Date(`${d.orderDate.slice(0, 10)}T12:00:00`) : toDateFromFirestore(d.createdAt);
      const st = DELIVERY_STATUS_LABELS[d.deliveryStatus];
      items.push({
        id: `ach_${d.id}`,
        kind: 'achat_direct',
        ownerId: d.ownerId,
        ownerName: d.ownerName || ownerNameMap.get(d.ownerId) || 'Commercial',
        title: `${d.clientName} — ${d.articleName}`,
        subtitle: `Contact : ${d.clientContact} · Livraison : ${d.deliveryDate}`,
        dateLabel: d.orderDate || dt.toLocaleDateString('fr-FR'),
        sortTime: Number.isNaN(dt.getTime()) ? toDateFromFirestore(d.createdAt).getTime() : dt.getTime(),
        amount: d.amount,
        statusLabel: st?.label,
        statusTone: st?.tone,
      });
    }

    for (const r of fieldReports) {
      const dt = toDateFromFirestore(r.createdAt);
      items.push({
        id: `rep_${r.id}`,
        kind: 'compte_rendu',
        ownerId: r.ownerId,
        ownerName: r.ownerName || ownerNameMap.get(r.ownerId) || 'Commercial',
        title: `${r.companyName} · ${r.clientName}`,
        subtitle: r.summary,
        dateLabel: dt.toLocaleDateString('fr-FR'),
        sortTime: dt.getTime(),
        statusLabel:
          r.sentiment === 'positif'
            ? 'Favorable'
            : r.sentiment === 'risque'
              ? 'À surveiller'
              : 'Neutre',
        statusTone:
          r.sentiment === 'positif'
            ? 'text-emerald-700'
            : r.sentiment === 'risque'
              ? 'text-red-700'
              : 'text-slate-600',
      });
    }

    for (const t of tasks) {
      const dt = t.dueDate
        ? new Date(`${t.dueDate.slice(0, 10)}T${t.dueTime || '12:00'}:00`)
        : toDateFromFirestore(t.createdAt);
      items.push({
        id: `tsk_${t.id}`,
        kind: 'tache',
        ownerId: t.ownerId,
        ownerName: ownerNameMap.get(t.ownerId) || 'Commercial',
        title: t.title,
        subtitle: [t.clientName, t.location].filter(Boolean).join(' · ') || 'Agenda commercial',
        dateLabel: `${t.dueDate}${t.dueTime ? ` à ${t.dueTime}` : ''}`,
        sortTime: Number.isNaN(dt.getTime()) ? toDateFromFirestore(t.createdAt).getTime() : dt.getTime(),
        statusLabel:
          t.status === 'terminee'
            ? 'Terminée'
            : t.status === 'en_cours'
              ? 'En cours'
              : 'À faire',
        statusTone: t.status === 'terminee' ? 'text-emerald-700' : 'text-amber-700',
      });
    }

    return items.sort((a, b) => b.sortTime - a.sortTime);
  }, [clientOrders, prospectings, directPurchases, fieldReports, tasks, ownerNameMap]);

  const filteredActivities = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allActivities.filter((a) => {
      if (selectedCommercialId !== 'all' && a.ownerId !== selectedCommercialId) return false;
      if (activityKind !== 'all' && a.kind !== activityKind) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.subtitle.toLowerCase().includes(q) ||
        a.ownerName.toLowerCase().includes(q)
      );
    });
  }, [allActivities, selectedCommercialId, activityKind, search]);

  const scopedStats = useMemo(() => {
    const matchOwner = (ownerId: string) =>
      selectedCommercialId === 'all' || ownerId === selectedCommercialId;
    const scClients = clients.filter((c) => matchOwner(c.ownerId));
    const scOrders = clientOrders.filter((o) => matchOwner(o.ownerId));
    const scPurchases = directPurchases.filter((d) => matchOwner(d.ownerId));
    const scProspects = prospectings.filter((p) => matchOwner(p.ownerId));
    const scReports = fieldReports.filter((r) => matchOwner(r.ownerId));
    const scTasks = tasks.filter((t) => matchOwner(t.ownerId));
    const revenue =
      scOrders.reduce((s, o) => s + o.totalAmount, 0) +
      scPurchases.reduce((s, d) => s + d.amount, 0);
    const remaining = scOrders.reduce((s, o) => s + o.remainingAmount, 0);
    return {
      clientsCount: scClients.length,
      ordersCount: scOrders.length,
      revenue,
      remaining,
      activitiesCount:
        scOrders.length +
        scPurchases.length +
        scProspects.length +
        scReports.length +
        scTasks.length,
      prospectsCount: scProspects.length,
      reportsCount: scReports.length,
      tasksPending: scTasks.filter((t) => t.status !== 'terminee').length,
    };
  }, [clients, clientOrders, directPurchases, prospectings, fieldReports, tasks, selectedCommercialId]);

  const selectedLabel =
    selectedCommercialId === 'all'
      ? 'Tous les commerciaux'
      : ownerNameMap.get(selectedCommercialId) || 'Commercial sélectionné';

  return (
    <section
      id="admin-clients-activites-rep"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header & Commercial Selector */}
      <div className="p-5 sm:p-6 border-b border-slate-100 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Clients &amp; Activités par commercial
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Chaque client est associé au nom de son commercial. Filtrez ou regroupez pour suivre le portefeuille et toutes les activités terrain.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <div className="relative">
              <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={selectedCommercialId}
                onChange={(e) => onSelectCommercialId(e.target.value)}
                aria-label="Filtrer par commercial"
                className="w-full sm:w-64 min-h-[42px] pl-9 pr-3 bg-slate-50 border border-slate-300 rounded-xl text-xs sm:text-sm font-medium text-slate-800"
              >
                <option value="all">
                  Tous les commerciaux ({clients.length} client{clients.length > 1 ? 's' : ''})
                </option>
                {commercialOptions.map((opt) => (
                  <option key={opt.uid} value={opt.uid}>
                    {opt.name} ({opt.clientCount} client{opt.clientCount > 1 ? 's' : ''})
                  </option>
                ))}
              </select>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher…"
                className="w-full sm:w-48 min-h-[42px] pl-9 pr-3 bg-white border border-slate-200 rounded-xl text-xs sm:text-sm"
              />
            </div>
          </div>
        </div>

        {/* Summary KPI Strip for Selected Commercial */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
            <p className="text-[11px] text-slate-500">Clients ({selectedCommercialId === 'all' ? 'total' : 'rep'})</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {scopedStats.clientsCount}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
            <p className="text-[11px] text-slate-500">CA cumulé</p>
            <p className="text-sm font-bold text-slate-900 tabular-nums mt-1 truncate">
              {formatCurrencyFCFA(scopedStats.revenue)}
            </p>
          </div>
          <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl">
            <p className="text-[11px] text-amber-800">Reste dû</p>
            <p className="text-sm font-bold text-amber-700 tabular-nums mt-1 truncate">
              {formatCurrencyFCFA(scopedStats.remaining)}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
            <p className="text-[11px] text-slate-500">Prospections</p>
            <p className="text-lg font-bold text-indigo-700 tabular-nums mt-0.5">
              {scopedStats.prospectsCount}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
            <p className="text-[11px] text-slate-500">Comptes-rendus</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {scopedStats.reportsCount}
            </p>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
            <p className="text-[11px] text-slate-500">Tâches actives</p>
            <p className="text-lg font-bold text-blue-700 tabular-nums mt-0.5">
              {scopedStats.tasksPending}
            </p>
          </div>
        </div>

        {/* Sub-Tabs & Group Toggle */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
          <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1 w-fit">
            <button
              type="button"
              onClick={() => setSubTab('clients')}
              className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                subTab === 'clients'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              Clients ({filteredClients.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('activites')}
              className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                subTab === 'activites'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              Activités ({filteredActivities.length})
            </button>
          </div>

          {subTab === 'clients' && selectedCommercialId === 'all' && (
            <button
              type="button"
              onClick={() => setGroupByRep((v) => !v)}
              className="min-h-[36px] px-3 py-1.5 border border-slate-200 hover:bg-slate-50 rounded-lg text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 w-fit cursor-pointer"
            >
              {groupByRep ? <List className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
              {groupByRep ? 'Affichage liste simple' : 'Grouper par commercial'}
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      {subTab === 'clients' ? (
        filteredClients.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Aucun client trouvé pour {selectedLabel}.
          </div>
        ) : groupByRep && selectedCommercialId === 'all' ? (
          <div className="divide-y divide-slate-200">
            {groupedClients.map((group) => (
              <div key={group.ownerId} className="bg-white">
                <div className="px-5 py-3 bg-slate-50 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
                      <UserIcon className="w-3.5 h-3.5 text-blue-600" />
                      {group.ownerName}
                    </span>
                    <span className="text-[11px] font-medium text-slate-600">
                      · {group.clients.length} client{group.clients.length > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-xs tabular-nums">
                    <span className="text-slate-600">
                      Cmd : <strong className="text-slate-900">{formatCurrencyFCFA(group.totalOrdered)}</strong>
                    </span>
                    {group.totalRemaining > 0 && (
                      <span className="text-amber-700 font-semibold">
                        Reste dû : {formatCurrencyFCFA(group.totalRemaining)}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectCommercialId(group.ownerId)}
                      className="text-blue-600 hover:text-blue-800 font-medium cursor-pointer"
                    >
                      Voir ses activités
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-500 bg-white">
                        <th className="py-2.5 px-5 font-medium">Code</th>
                        <th className="py-2.5 px-4 font-medium">Entreprise &amp; Contact</th>
                        <th className="py-2.5 px-4 font-medium">Commercial</th>
                        <th className="py-2.5 px-4 font-medium">Ville / Zone</th>
                        <th className="py-2.5 px-4 font-medium text-right">Cmd</th>
                        <th className="py-2.5 px-4 font-medium text-right">Total CA</th>
                        <th className="py-2.5 px-5 font-medium text-right">Reste dû</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {group.clients.map((c) => {
                        const cOrders = ordersByClient.get(c.id) || [];
                        const ordered = cOrders.reduce((s, o) => s + o.totalAmount, 0);
                        const remaining = cOrders.reduce((s, o) => s + o.remainingAmount, 0);
                        return (
                          <tr key={c.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-5 font-mono text-slate-600 whitespace-nowrap">
                              {c.clientCode || '—'}
                            </td>
                            <td className="py-2.5 px-4">
                              <p className="font-semibold text-slate-900">{c.companyName}</p>
                              <p className="text-slate-500">
                                {c.contactName}
                                {c.contactPhone ? ` · ${c.contactPhone}` : ''}
                              </p>
                            </td>
                            <td className="py-2.5 px-4">
                              <span className="inline-flex items-center gap-1 font-medium text-blue-700 whitespace-nowrap">
                                <UserIcon className="w-3 h-3" />
                                {group.ownerName}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-slate-600">
                              {c.city || c.address || '—'}
                            </td>
                            <td className="py-2.5 px-4 text-right tabular-nums text-slate-700">
                              {cOrders.length}
                            </td>
                            <td className="py-2.5 px-4 text-right tabular-nums font-medium text-slate-900 whitespace-nowrap">
                              {formatCurrencyFCFA(ordered)}
                            </td>
                            <td
                              className={`py-2.5 px-5 text-right tabular-nums font-medium whitespace-nowrap ${
                                remaining > 0 ? 'text-amber-700' : 'text-emerald-600'
                              }`}
                            >
                              {formatCurrencyFCFA(remaining)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="py-3 px-5 font-medium">Code</th>
                  <th className="py-3 px-4 font-medium">Entreprise &amp; Contact</th>
                  <th className="py-3 px-4 font-medium">Commercial</th>
                  <th className="py-3 px-4 font-medium">Ville / Zone</th>
                  <th className="py-3 px-4 font-medium text-right">Cmd</th>
                  <th className="py-3 px-4 font-medium text-right">Total CA</th>
                  <th className="py-3 px-5 font-medium text-right">Reste dû</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredClients.map((c) => {
                  const repName = c.ownerName || ownerNameMap.get(c.ownerId) || 'Commercial';
                  const cOrders = ordersByClient.get(c.id) || [];
                  const ordered = cOrders.reduce((s, o) => s + o.totalAmount, 0);
                  const remaining = cOrders.reduce((s, o) => s + o.remainingAmount, 0);
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-5 font-mono text-slate-600 whitespace-nowrap">
                        {c.clientCode || '—'}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900">{c.companyName}</p>
                        <p className="text-slate-500">
                          {c.contactName}
                          {c.contactPhone ? ` · ${c.contactPhone}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1 font-medium text-blue-700 whitespace-nowrap">
                          <UserIcon className="w-3 h-3" />
                          {repName}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {c.city || c.address || '—'}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                        {cOrders.length}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {formatCurrencyFCFA(ordered)}
                      </td>
                      <td
                        className={`py-3 px-5 text-right tabular-nums font-medium whitespace-nowrap ${
                          remaining > 0 ? 'text-amber-700' : 'text-emerald-600'
                        }`}
                      >
                        {formatCurrencyFCFA(remaining)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="p-5 space-y-4">
          {/* Activity Kind Filter Chips */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', 'Toutes'],
                ['commande', 'Commandes'],
                ['prospection', 'Prospections'],
                ['achat_direct', 'Achats directs'],
                ['compte_rendu', 'Comptes-rendus'],
                ['tache', 'Tâches / RDV'],
              ] as [ActivityKind, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActivityKind(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                  activityKind === key
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredActivities.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              Aucune activité trouvée pour {selectedLabel}.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-[560px] overflow-y-auto">
              {filteredActivities.map((act) => {
                const meta = KIND_META[act.kind];
                const Icon = meta.icon;
                return (
                  <div
                    key={act.id}
                    className="p-4 hover:bg-slate-50/70 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${meta.badgeClass}`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                            {meta.label}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                            <UserIcon className="w-3 h-3" />
                            {act.ownerName}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-slate-900 mt-0.5">
                          {act.title}
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">
                          {act.subtitle}
                        </p>
                      </div>
                    </div>

                    <div className="sm:text-right shrink-0 space-y-0.5 pl-11 sm:pl-0">
                      <p className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {act.dateLabel}
                      </p>
                      {typeof act.amount === 'number' && (
                        <p className="text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatCurrencyFCFA(act.amount)}
                        </p>
                      )}
                      {act.statusLabel && (
                        <p className={`text-[11px] font-semibold whitespace-nowrap ${act.statusTone || 'text-slate-600'}`}>
                          {act.statusLabel}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
