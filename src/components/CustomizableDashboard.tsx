import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  CheckCircle2,
  ChevronRight,
  Plus,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import { apiFetch } from '../lib/apiClient';
import {
  ClientOrder,
  ClientRecord,
  DashboardWidgetId,
  DEFAULT_USER_WIDGETS,
  DirectPurchase,
  FieldReport,
  Opportunity,
  ProspectingEntry,
  PushNotification,
  SalesTask,
  SENTIMENT_LABELS,
  UserProfile,
  VISIT_TYPE_LABELS,
  WIDGET_LABELS,
} from '../types';
import {
  buildMonthlySalesSeries,
  buildWeeklySeries,
  computeRegionalSalesBreakdown,
} from '../lib/analytics';
import { formatCurrencyFCFA, toDateFromFirestore } from '../lib/validation';
import {
  GeoDistributionRechartsCard,
  MonthlySalesRechartsCard,
  WeeklyPerformanceRechartsCard,
} from './SalesCharts';

interface CustomizableDashboardProps {
  profile: UserProfile;
  users?: UserProfile[];
  clients?: ClientRecord[];
  opportunities: Opportunity[];
  clientOrders: ClientOrder[];
  directPurchases: DirectPurchase[];
  prospectings: ProspectingEntry[];
  fieldReports: FieldReport[];
  tasks: SalesTask[];
  notifications: PushNotification[];
  storageMode?: 'firestore' | 'backend';
  onRefresh?: () => Promise<void>;
  onNavigate: (tab: string) => void;
  onCompleteTask: (task: SalesTask) => Promise<void>;
  onMarkNotifRead: (notif: PushNotification) => Promise<void>;
}

export const CustomizableDashboard: React.FC<CustomizableDashboardProps> = ({
  profile,
  users = [],
  clients = [],
  opportunities,
  clientOrders,
  directPurchases,
  prospectings,
  fieldReports,
  tasks,
  notifications,
  onRefresh,
  onNavigate,
  onCompleteTask,
  onMarkNotifRead,
}) => {
  const [customizing, setCustomizing] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const [scopeMode, setScopeMode] = useState<'team' | 'mine'>(
    profile.role === 'admin' ? 'team' : 'mine'
  );

  const isTeamScope = profile.role === 'admin' && scopeMode === 'team';

  const activeWidgets: DashboardWidgetId[] = useMemo(() => {
    if (profile.dashboardLayout && profile.dashboardLayout.length > 0) {
      return profile.dashboardLayout;
    }
    return DEFAULT_USER_WIDGETS;
  }, [profile.dashboardLayout]);

  const myOpportunities = useMemo(
    () => (isTeamScope ? opportunities : opportunities.filter((o) => o.ownerId === profile.uid)),
    [opportunities, profile.uid, isTeamScope]
  );
  const myOrders = useMemo(
    () => (isTeamScope ? clientOrders : clientOrders.filter((o) => o.ownerId === profile.uid)),
    [clientOrders, profile.uid, isTeamScope]
  );
  const myPurchases = useMemo(
    () => (isTeamScope ? directPurchases : directPurchases.filter((p) => p.ownerId === profile.uid)),
    [directPurchases, profile.uid, isTeamScope]
  );
  const myProspectings = useMemo(
    () => (isTeamScope ? prospectings : prospectings.filter((p) => p.ownerId === profile.uid)),
    [prospectings, profile.uid, isTeamScope]
  );
  const myReports = useMemo(
    () => (isTeamScope ? fieldReports : fieldReports.filter((r) => r.ownerId === profile.uid)),
    [fieldReports, profile.uid, isTeamScope]
  );
  const myTasks = useMemo(
    () => (isTeamScope ? tasks : tasks.filter((t) => t.ownerId === profile.uid)),
    [tasks, profile.uid, isTeamScope]
  );
  const myClients = useMemo(
    () => (isTeamScope ? clients : clients.filter((c) => c.ownerId === profile.uid)),
    [clients, profile.uid, isTeamScope]
  );
  const scopedUsers = useMemo(() => {
    if (isTeamScope) {
      return users.length > 0 ? users : [profile];
    }
    return [profile];
  }, [isTeamScope, users, profile]);

  const myNotifications = useMemo(
    () =>
      notifications.filter(
        (n) => (n.recipientId === profile.uid || n.recipientId === 'all') && !n.isRead
      ),
    [notifications, profile.uid]
  );

  // FCFA financial KPIs across Client Orders, Direct Purchases & Opportunities
  const ordersTotal = useMemo(
    () => myOrders.reduce((s, o) => s + o.totalAmount, 0),
    [myOrders]
  );
  const ordersPaid = useMemo(
    () => myOrders.reduce((s, o) => s + o.paidAmount, 0),
    [myOrders]
  );
  const ordersRemaining = useMemo(
    () => myOrders.reduce((s, o) => s + o.remainingAmount, 0),
    [myOrders]
  );
  const directPurchasesTotal = useMemo(
    () => myPurchases.reduce((s, p) => s + p.amount, 0),
    [myPurchases]
  );
  const oppsWonTotal = useMemo(
    () => myOpportunities.filter((o) => o.stage === 'gagne').reduce((s, o) => s + o.amount, 0),
    [myOpportunities]
  );

  const totalRevenue = ordersTotal + directPurchasesTotal + oppsWonTotal;
  const totalCollected = ordersPaid + directPurchasesTotal + oppsWonTotal;

  const prospectingPipeline = useMemo(
    () =>
      myProspectings
        .filter((p) => p.status !== 'annulee' && p.status !== 'convertie')
        .reduce((s, p) => s + (p.estimatedAmount || 0), 0) +
      myOpportunities
        .filter((o) => o.stage !== 'gagne' && o.stage !== 'perdu')
        .reduce((s, o) => s + o.amount, 0),
    [myProspectings, myOpportunities]
  );

  const quota = useMemo(() => {
    if (isTeamScope) {
      const activeCommercials = scopedUsers.filter((u) => u.role === 'commercial' && u.status === 'active');
      const teamQuota = activeCommercials.reduce((s, u) => s + (u.monthlyQuota || 0), 0);
      return teamQuota > 0 ? teamQuota : profile.monthlyQuota || 5000000;
    }
    return profile.monthlyQuota || 5000000;
  }, [isTeamScope, scopedUsers, profile.monthlyQuota]);

  const attainmentPct = quota > 0 ? Math.min(100, Math.round((totalRevenue / quota) * 100)) : 0;
  const rawAttainmentPct = quota > 0 ? Math.round((totalRevenue / quota) * 100) : 0;
  const remainingToQuota = Math.max(0, quota - totalRevenue);

  const weeklySeries = useMemo(
    () =>
      buildWeeklySeries(
        myOpportunities,
        myReports,
        6,
        myOrders,
        myPurchases,
        myProspectings
      ),
    [myOpportunities, myReports, myOrders, myPurchases, myProspectings]
  );

  const monthlySales6 = useMemo(
    () => buildMonthlySalesSeries(myOrders, myPurchases, myOpportunities, 6),
    [myOrders, myPurchases, myOpportunities]
  );

  const monthlySales12 = useMemo(
    () => buildMonthlySalesSeries(myOrders, myPurchases, myOpportunities, 12),
    [myOrders, myPurchases, myOpportunities]
  );

  const geoZones = useMemo(
    () =>
      computeRegionalSalesBreakdown(
        scopedUsers,
        myOrders,
        myPurchases,
        myOpportunities,
        myClients
      ),
    [scopedUsers, myOrders, myPurchases, myOpportunities, myClients]
  );

  async function saveLayout(nextLayout: DashboardWidgetId[]) {
    setSavingLayout(true);
    try {
      await apiFetch('/api/profile/layout', {
        method: 'PATCH',
        body: JSON.stringify({ dashboardLayout: nextLayout }),
        queueOffline: true,
        offlineLabel: 'Sauvegarde disposition tableau de bord',
      });
      await onRefresh?.();
    } catch {
      // ignore non-blocking layout save error
    } finally {
      setSavingLayout(false);
    }
  }

  function toggleWidget(id: DashboardWidgetId) {
    const exists = activeWidgets.includes(id);
    const next = exists
      ? activeWidgets.filter((w) => w !== id)
      : [...activeWidgets, id];
    if (next.length === 0) return;
    void saveLayout(next);
  }

  function moveWidget(id: DashboardWidgetId, dir: -1 | 1) {
    const idx = activeWidgets.indexOf(id);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= activeWidgets.length) return;
    const copy = [...activeWidgets];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    void saveLayout(copy);
  }

  const circleRadius = 46;
  const circleCirc = 2 * Math.PI * circleRadius;
  const strokeDashoffset = circleCirc - (attainmentPct / 100) * circleCirc;

  return (
    <div className="space-y-6">
      {/* Header row with quick actions & customization toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Tableau de bord — {isTeamScope ? 'Vue Équipe' : profile.displayName}
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {isTeamScope
              ? `Suivi temps réel des commerciaux · Objectif consolidé ${formatCurrencyFCFA(quota)}`
              : `Suivi personnel en temps réel · ${profile.region || 'Zone Nationale'} · Objectif mensuel ${formatCurrencyFCFA(quota)}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {profile.role === 'admin' && (
            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setScopeMode('team')}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  scopeMode === 'team'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Vue équipe
              </button>
              <button
                type="button"
                onClick={() => setScopeMode('mine')}
                className={`min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  scopeMode === 'mine'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Mes ventes
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setCustomizing((v) => !v)}
            className="min-h-[42px] px-3.5 py-2 bg-white border border-slate-200 hover:border-slate-300 text-slate-700 text-xs sm:text-sm font-medium rounded-xl inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" />
            {customizing ? 'Fermer' : 'Personnaliser'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('clients')}
            className="min-h-[42px] px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-medium rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Saisie client
          </button>
          <button
            type="button"
            onClick={() => onNavigate('prospection')}
            className="min-h-[42px] px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-medium rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Prospection
          </button>
          <button
            type="button"
            onClick={() => onNavigate('achat_direct')}
            className="min-h-[42px] px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-medium rounded-xl inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Achat direct
          </button>
        </div>
      </div>

      {/* Personalization panel */}
      {customizing && (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Disposition personnalisée du tableau de bord
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Activez, masquez ou réorganisez vos blocs d&apos;indicateurs. Vos choix sont synchronisés sur tous vos appareils.
              </p>
            </div>
            {savingLayout && (
              <span className="text-xs text-blue-600 font-medium">Enregistrement…</span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 mt-4">
            {(Object.keys(WIDGET_LABELS) as DashboardWidgetId[]).map((widgetId) => {
              const enabled = activeWidgets.includes(widgetId);
              const idx = activeWidgets.indexOf(widgetId);
              return (
                <div
                  key={widgetId}
                  className="flex items-center justify-between gap-2 p-3 border border-slate-200 rounded-lg bg-slate-50/70"
                >
                  <label className="flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={() => toggleWidget(widgetId)}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className="truncate">{WIDGET_LABELS[widgetId]}</span>
                  </label>
                  {enabled && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => moveWidget(widgetId, -1)}
                        disabled={idx === 0}
                        aria-label="Monter"
                        className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveWidget(widgetId, 1)}
                        disabled={idx === activeWidgets.length - 1}
                        aria-label="Descendre"
                        className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Top 4-column FCFA summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">CA Réalisé (FCFA)</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCurrencyFCFA(totalRevenue)}
          </p>
          <p className="mt-1 text-xs text-emerald-600 font-medium tabular-nums">
            {rawAttainmentPct}% de l&apos;objectif mensuel
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">Montants encaissés</p>
          <p className="mt-2 text-2xl font-bold text-emerald-600 tabular-nums">
            {formatCurrencyFCFA(totalCollected)}
          </p>
          <p className="mt-1 text-xs text-amber-600 font-medium tabular-nums">
            Reste à recouvrer : {formatCurrencyFCFA(ordersRemaining)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">Prospections & Estimation</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {myProspectings.length} fiche(s)
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Potentiel : {formatCurrencyFCFA(prospectingPipeline)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">Achats directs & Commandes</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {myPurchases.length + myOrders.length} vente(s)
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {myTasks.filter((t) => t.status !== 'terminee').length} tâche(s) en cours
          </p>
        </div>
      </div>

      {/* Real-time Recharts Analytics: Monthly Sales & Geographic Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="min-w-0">
          <MonthlySalesRechartsCard
            data6={monthlySales6}
            data12={monthlySales12}
            subtitle={
              isTeamScope
                ? 'Ventes totales mensuelles de l’équipe en temps réel (FCFA)'
                : 'Vos ventes totales mensuelles en temps réel (FCFA)'
            }
          />
        </div>
        <div className="min-w-0">
          <GeoDistributionRechartsCard
            zones={geoZones}
            subtitle={
              isTeamScope
                ? 'Répartition du chiffre d’affaires par zone géographique'
                : 'Répartition par ville client et zone commerciale (FCFA)'
            }
          />
        </div>
      </div>

      {/* Ordered customizable widgets */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {activeWidgets.map((widgetId) => {
          if (widgetId === 'quota_mensuel') {
            return (
              <section
                key={widgetId}
                className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
              >
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Objectif mensuel personnel
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Progression temps réel en FCFA vers votre quota
                    </p>
                  </div>
                  <Target className="w-5 h-5 text-blue-600" />
                </div>

                <div className="flex items-center gap-6 my-2">
                  <div className="relative w-28 h-28 shrink-0">
                    <svg className="w-28 h-28 -rotate-90" viewBox="0 0 112 112">
                      <circle
                        cx="56"
                        cy="56"
                        r={circleRadius}
                        stroke="#E2E8F0"
                        strokeWidth="10"
                        fill="none"
                      />
                      <circle
                        cx="56"
                        cy="56"
                        r={circleRadius}
                        stroke={rawAttainmentPct >= 100 ? '#16A34A' : '#2563EB'}
                        strokeWidth="10"
                        strokeLinecap="round"
                        fill="none"
                        strokeDasharray={circleCirc}
                        strokeDashoffset={strokeDashoffset}
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-xl font-bold text-slate-900 tabular-nums">
                        {rawAttainmentPct}%
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3 flex-1 min-w-0">
                    <div>
                      <p className="text-xs text-slate-500">Total ventes ce mois</p>
                      <p className="text-lg font-bold text-slate-900 tabular-nums">
                        {formatCurrencyFCFA(totalRevenue)}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs gap-2">
                      <span className="text-slate-500">Reste à réaliser</span>
                      <span className="font-semibold text-slate-900 tabular-nums">
                        {formatCurrencyFCFA(remainingToQuota)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="text-slate-500">Reste à encaisser</span>
                      <span className="font-semibold text-amber-600 tabular-nums">
                        {formatCurrencyFCFA(ordersRemaining)}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate('analytics')}
                  className="mt-5 w-full min-h-[40px] px-3 py-2 border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 rounded-lg flex items-center justify-between cursor-pointer"
                >
                  <span>Voir l&apos;analyse hebdomadaire détaillée</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </section>
            );
          }

          if (widgetId === 'performance_hebdo') {
            return (
              <div key={widgetId} className="lg:col-span-7 min-w-0">
                <WeeklyPerformanceRechartsCard
                  data={weeklySeries}
                  onExplore={() => onNavigate('analytics')}
                />
              </div>
            );
          }

          if (widgetId === 'opportunites_actives') {
            const recentOrders = myOrders.slice(0, 3);
            const recentPurchases = myPurchases.slice(0, 3);
            return (
              <section
                key={widgetId}
                className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6"
              >
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-semibold text-slate-900">
                    Commandes clients & Achats directs récents
                  </h2>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onNavigate('clients')}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Clients →
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('achat_direct')}
                      className="text-xs font-medium text-emerald-600 hover:text-emerald-700 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Achats →
                    </button>
                  </div>
                </div>

                {recentOrders.length === 0 && recentPurchases.length === 0 ? (
                  <div className="py-8 text-center">
                    <p className="text-sm text-slate-600">
                      Aucune commande client ni achat direct enregistré.
                    </p>
                    <div className="mt-3 flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('clients')}
                        className="px-4 py-2 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800 cursor-pointer"
                      >
                        Saisir un client
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('achat_direct')}
                        className="px-4 py-2 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
                      >
                        Achat direct
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {recentOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="py-3 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {ord.clientName} · {ord.orderReference}
                          </p>
                          <p className="text-xs text-slate-500 truncate mt-0.5 tabular-nums">
                            Commande {ord.orderDate} · Payé {formatCurrencyFCFA(ord.paidAmount)} · Reste {formatCurrencyFCFA(ord.remainingAmount)}
                          </p>
                        </div>
                        <span className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                          {formatCurrencyFCFA(ord.totalAmount)}
                        </span>
                      </div>
                    ))}
                    {recentPurchases.map((pur) => (
                      <div
                        key={pur.id}
                        className="py-3 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            Achat direct : {pur.clientName} — {pur.articleName}
                          </p>
                          <p className="text-xs text-slate-500 truncate mt-0.5 tabular-nums">
                            Cmd {pur.orderDate} · Livraison {pur.deliveryDate}
                          </p>
                        </div>
                        <span className="text-sm font-semibold text-emerald-700 tabular-nums shrink-0">
                          {formatCurrencyFCFA(pur.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          }

          if (widgetId === 'taches_rdv') {
            const openTasks = myTasks.filter((t) => t.status !== 'terminee').slice(0, 5);
            return (
              <section
                key={widgetId}
                className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6"
              >
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-semibold text-slate-900">
                    Tâches & Prochaines prospections
                  </h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('taches')}
                    className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Agenda →
                  </button>
                </div>

                {openTasks.length === 0 ? (
                  <div className="py-8 text-center">
                    <p className="text-sm text-slate-600">
                      Toutes vos tâches et relances sont à jour.
                    </p>
                    <button
                      type="button"
                      onClick={() => onNavigate('prospection')}
                      className="mt-3 px-4 py-2 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Planifier une prospection
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {openTasks.map((task) => (
                      <div key={task.id} className="py-3 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => void onCompleteTask(task)}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-emerald-600 transition-colors cursor-pointer"
                          title="Marquer comme terminée"
                        >
                          <CheckCircle2 className="w-5 h-5" />
                        </button>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {task.title}
                          </p>
                          <p className="text-xs text-slate-500 truncate mt-0.5 tabular-nums">
                            {task.dueDate} {task.dueTime ? `à ${task.dueTime}` : ''}
                            {task.location ? ` · ${task.location}` : ''}
                          </p>
                        </div>
                        <span
                          className={`text-xs font-medium shrink-0 ${
                            task.priority === 'urgente'
                              ? 'text-red-600'
                              : task.priority === 'haute'
                                ? 'text-amber-600'
                                : 'text-slate-500'
                          }`}
                        >
                          {task.priority === 'urgente'
                            ? 'Urgent'
                            : task.priority === 'haute'
                              ? 'Prioritaire'
                              : 'Normal'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          }

          if (widgetId === 'comptes_rendus') {
            const latest = myReports.slice(0, 4);
            return (
              <section
                key={widgetId}
                className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6"
              >
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-semibold text-slate-900">
                    Comptes-rendus terrain récents
                  </h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('prospection')}
                    className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Prospection & CR →
                  </button>
                </div>

                {latest.length === 0 ? (
                  <div className="py-8 text-center">
                    <p className="text-sm text-slate-600">
                      Aucun compte-rendu terrain enregistré pour le moment.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {latest.map((rep) => (
                      <div key={rep.id} className="py-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {rep.companyName} · {rep.clientName}
                          </p>
                          <span className={`text-xs font-medium shrink-0 ${SENTIMENT_LABELS[rep.sentiment].color}`}>
                            {SENTIMENT_LABELS[rep.sentiment].label}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {VISIT_TYPE_LABELS[rep.visitType]} · {rep.location || 'À distance'} ·{' '}
                          {toDateFromFirestore(rep.createdAt).toLocaleDateString('fr-FR')}
                        </p>
                        <p className="text-xs text-slate-700 mt-1.5 line-clamp-2 leading-relaxed">
                          {rep.summary}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          }

          // alertes_recentes
          return (
            <section
              key={widgetId}
              className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6"
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-slate-700" />
                  <h2 className="text-base font-semibold text-slate-900">
                    Alertes urgentes & Rappels ({myNotifications.length})
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('taches')}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Rappels →
                </button>
              </div>

              {myNotifications.length === 0 ? (
                <div className="py-8 text-center text-sm text-slate-500">
                  Aucune alerte non lue. Les rappels de rendez-vous et alertes s&apos;affichent ici en temps réel.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {myNotifications.slice(0, 4).map((notif) => (
                    <div key={notif.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900">
                          {notif.title}
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5">{notif.body}</p>
                        <p className="text-[11px] text-slate-400 mt-1">
                          {notif.senderName} ·{' '}
                          {toDateFromFirestore(notif.createdAt).toLocaleTimeString('fr-FR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onMarkNotifRead(notif)}
                        className="text-xs font-medium text-blue-600 hover:text-blue-700 shrink-0 cursor-pointer"
                      >
                        Lu
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
};
