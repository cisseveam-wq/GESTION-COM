import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import {
  ClientOrder,
  ClientRecord,
  DirectPurchase,
  FieldReport,
  Opportunity,
  ProspectingEntry,
  SalesTask,
  UserProfile,
} from '../types';
import {
  buildMonthlySalesSeries,
  buildWeeklySeries,
  computeRegionalSalesBreakdown,
  computeRepSummaries,
  computeStageBreakdown,
} from '../lib/analytics';
import { formatCurrencyFCFA } from '../lib/validation';
import {
  GeoDistributionRechartsCard,
  MonthlySalesRechartsCard,
  RepComparisonRechartsCard,
  WeeklyPerformanceRechartsCard,
} from './SalesCharts';

interface AnalyticsViewProps {
  profile: UserProfile;
  users: UserProfile[];
  clients?: ClientRecord[];
  opportunities: Opportunity[];
  clientOrders: ClientOrder[];
  directPurchases: DirectPurchase[];
  prospectings: ProspectingEntry[];
  fieldReports: FieldReport[];
  tasks: SalesTask[];
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  profile,
  users,
  clients = [],
  opportunities,
  clientOrders,
  directPurchases,
  prospectings,
  fieldReports,
  tasks,
}) => {
  const [selectedUid, setSelectedUid] = useState<string>(
    profile.role === 'admin' ? 'all' : profile.uid
  );

  const scopeFilter = <T extends { ownerId: string }>(items: T[]) => {
    if (profile.role !== 'admin') {
      return items.filter((i) => i.ownerId === profile.uid);
    }
    if (selectedUid === 'all') return items;
    return items.filter((i) => i.ownerId === selectedUid);
  };

  const scopedOpps = useMemo(
    () => scopeFilter(opportunities),
    [opportunities, profile.role, profile.uid, selectedUid]
  );
  const scopedOrders = useMemo(
    () => scopeFilter(clientOrders),
    [clientOrders, profile.role, profile.uid, selectedUid]
  );
  const scopedPurchases = useMemo(
    () => scopeFilter(directPurchases),
    [directPurchases, profile.role, profile.uid, selectedUid]
  );
  const scopedProspectings = useMemo(
    () => scopeFilter(prospectings),
    [prospectings, profile.role, profile.uid, selectedUid]
  );
  const scopedReports = useMemo(
    () => scopeFilter(fieldReports),
    [fieldReports, profile.role, profile.uid, selectedUid]
  );
  const scopedTasks = useMemo(
    () => scopeFilter(tasks),
    [tasks, profile.role, profile.uid, selectedUid]
  );

  const scopedClients = useMemo(
    () => scopeFilter(clients),
    [clients, profile.role, profile.uid, selectedUid]
  );

  const scopedUsers = useMemo(() => {
    if (profile.role !== 'admin') return [profile];
    if (selectedUid === 'all') return users.length > 0 ? users : [profile];
    return users.filter((u) => u.uid === selectedUid);
  }, [profile, users, selectedUid]);

  const weeklySeries = useMemo(
    () =>
      buildWeeklySeries(
        scopedOpps,
        scopedReports,
        8,
        scopedOrders,
        scopedPurchases,
        scopedProspectings
      ),
    [scopedOpps, scopedReports, scopedOrders, scopedPurchases, scopedProspectings]
  );

  const monthlySales6 = useMemo(
    () => buildMonthlySalesSeries(scopedOrders, scopedPurchases, scopedOpps, 6),
    [scopedOrders, scopedPurchases, scopedOpps]
  );

  const monthlySales12 = useMemo(
    () => buildMonthlySalesSeries(scopedOrders, scopedPurchases, scopedOpps, 12),
    [scopedOrders, scopedPurchases, scopedOpps]
  );

  const geoZones = useMemo(
    () =>
      computeRegionalSalesBreakdown(
        scopedUsers,
        scopedOrders,
        scopedPurchases,
        scopedOpps,
        scopedClients
      ),
    [scopedUsers, scopedOrders, scopedPurchases, scopedOpps, scopedClients]
  );

  const stageBreakdown = useMemo(
    () => computeStageBreakdown(scopedOpps),
    [scopedOpps]
  );

  const repSummaries = useMemo(
    () =>
      computeRepSummaries(
        users,
        opportunities,
        fieldReports,
        tasks,
        clientOrders,
        directPurchases,
        prospectings
      ),
    [users, opportunities, fieldReports, tasks, clientOrders, directPurchases, prospectings]
  );

  const visibleRepSummaries = useMemo(
    () =>
      repSummaries.filter((r) => {
        if (profile.role !== 'admin') return r.uid === profile.uid;
        if (selectedUid !== 'all') return r.uid === selectedUid;
        return true;
      }),
    [repSummaries, profile.role, profile.uid, selectedUid]
  );

  const ordersTotal = scopedOrders.reduce((s, o) => s + o.totalAmount, 0);
  const ordersPaid = scopedOrders.reduce((s, o) => s + o.paidAmount, 0);
  const ordersRemaining = scopedOrders.reduce((s, o) => s + o.remainingAmount, 0);
  const purchasesTotal = scopedPurchases.reduce((s, p) => s + p.amount, 0);
  const oppsWonTotal = scopedOpps
    .filter((o) => o.stage === 'gagne')
    .reduce((s, o) => s + o.amount, 0);

  const totalSalesFCFA = ordersTotal + purchasesTotal + oppsWonTotal;
  const totalCollectedFCFA = ordersPaid + purchasesTotal + oppsWonTotal;
  const salesCount =
    scopedOrders.length +
    scopedPurchases.length +
    scopedOpps.filter((o) => o.stage === 'gagne').length;
  const avgSaleSize = salesCount > 0 ? Math.round(totalSalesFCFA / salesCount) : 0;

  const maxStageAmount = Math.max(10000, ...stageBreakdown.map((s) => s.amount));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Analytique & Performance Hebdomadaire
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Suivi hebdomadaire détaillé des encaissements en FCFA, des ventes directes et de la prospection.
          </p>
        </div>

        {profile.role === 'admin' && (
          <select
            value={selectedUid}
            onChange={(e) => setSelectedUid(e.target.value)}
            className="min-h-[42px] px-3.5 bg-white border border-slate-200 rounded-xl text-sm font-medium text-slate-800"
          >
            <option value="all">Toute l&apos;équipe commerciale</option>
            {users.map((u) => (
              <option key={u.uid} value={u.uid}>
                {u.displayName} ({u.region || 'National'})
              </option>
            ))}
          </select>
        )}
      </div>

      {/* KPI Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">CA Réalisé (FCFA)</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCurrencyFCFA(totalSalesFCFA)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {salesCount} vente(s) enregistrée(s)
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">Montants encaissés</p>
          <p className="mt-2 text-2xl font-bold text-emerald-600 tabular-nums">
            {formatCurrencyFCFA(totalCollectedFCFA)}
          </p>
          <p className="mt-1 text-xs text-amber-600 tabular-nums">
            Reste dû : {formatCurrencyFCFA(ordersRemaining)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">Panier moyen</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatCurrencyFCFA(avgSaleSize)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Par commande / achat direct</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs text-slate-500 font-medium">Prospection & Terrain</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {scopedProspectings.length} prospect(s)
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {scopedReports.length} CR · {scopedTasks.filter((t) => t.status === 'terminee').length} tâches
          </p>
        </div>
      </div>

      {/* Monthly Sales & Geographic Breakdown (Recharts) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="min-w-0">
          <MonthlySalesRechartsCard data6={monthlySales6} data12={monthlySales12} />
        </div>
        <div className="min-w-0">
          <GeoDistributionRechartsCard zones={geoZones} />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Weekly Revenue & Activity Recharts Bar Chart */}
        <div className="lg:col-span-7 min-w-0">
          <WeeklyPerformanceRechartsCard
            data={weeklySeries}
            title="Progression hebdomadaire (8 semaines)"
            subtitle="Montants encaissés (bleu) et restes dus / prospections (ardoise) en FCFA"
          />
        </div>

        {/* Activity & Receivables Breakdown */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Répartition financière (FCFA)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Commandes clients, achats directs et recouvrement
              </p>
            </div>
            <BarChart3 className="w-5 h-5 text-slate-700" />
          </div>

          <div className="space-y-4">
            {[
              {
                key: 'orders_paid',
                label: `Commandes encaissées (${scopedOrders.length})`,
                amount: ordersPaid,
                color: 'bg-emerald-600',
              },
              {
                key: 'orders_rem',
                label: 'Soldes restants à payer',
                amount: ordersRemaining,
                color: 'bg-amber-500',
              },
              {
                key: 'direct_purchases',
                label: `Achats directs (${scopedPurchases.length})`,
                amount: purchasesTotal,
                color: 'bg-blue-600',
              },
              {
                key: 'prospectings',
                label: `Prospections estimées (${scopedProspectings.length})`,
                amount: scopedProspectings.reduce((s, p) => s + (p.estimatedAmount || 0), 0),
                color: 'bg-slate-600',
              },
              ...(oppsWonTotal > 0 || maxStageAmount > 10000
                ? [
                    {
                      key: 'opps_won',
                      label: 'Opportunités signées',
                      amount: oppsWonTotal,
                      color: 'bg-indigo-600',
                    },
                  ]
                : []),
            ].map((row) => {
              const maxVal = Math.max(
                10000,
                ordersPaid,
                ordersRemaining,
                purchasesTotal,
                oppsWonTotal,
                scopedProspectings.reduce((s, p) => s + (p.estimatedAmount || 0), 0)
              );
              const pct = row.amount > 0 ? Math.max(4, Math.round((row.amount / maxVal) * 100)) : 0;
              return (
                <div key={row.key}>
                  <div className="flex items-center justify-between text-xs mb-1.5 gap-2">
                    <span className="font-medium text-slate-800">{row.label}</span>
                    <span className="font-semibold text-slate-900 tabular-nums shrink-0">
                      {formatCurrencyFCFA(row.amount)}
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      style={{ width: `${pct}%` }}
                      className={`h-full rounded-full ${row.color}`}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Rep Comparison Recharts Bar Chart */}
      <RepComparisonRechartsCard reps={visibleRepSummaries} />

      {/* Individual Performance Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900">
            Tableau comparatif individuel (FCFA)
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Commercial</th>
                <th className="py-3 px-4 text-right">Objectif mensuel</th>
                <th className="py-3 px-4 text-right">CA Réalisé</th>
                <th className="py-3 px-4 text-right">Encaissé</th>
                <th className="py-3 px-4 text-right">Reste dû</th>
                <th className="py-3 px-4 text-right">Atteinte</th>
                <th className="py-3 px-4 text-right">Prospections</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {repSummaries
                .filter((r) => profile.role === 'admin' || r.uid === profile.uid)
                .map((rep) => {
                  const pct =
                    rep.monthlyQuota > 0
                      ? Math.round((rep.closedRevenue / rep.monthlyQuota) * 100)
                      : 0;
                  return (
                    <tr key={rep.uid} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{rep.displayName}</p>
                        <p className="text-xs text-slate-500">{rep.region}</p>
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700 whitespace-nowrap">
                        {formatCurrencyFCFA(rep.monthlyQuota)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrencyFCFA(rep.closedRevenue)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-emerald-600 whitespace-nowrap">
                        {formatCurrencyFCFA(rep.collectedRevenue)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-amber-600 whitespace-nowrap">
                        {formatCurrencyFCFA(rep.remainingReceivable)}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums font-semibold text-blue-600">
                        {pct} %
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                        {rep.prospectingsCount}
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
