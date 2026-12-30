import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Globe2, TrendingUp } from 'lucide-react';
import {
  MonthlySalesPoint,
  RegionalSalesPoint,
  RepPerformanceSummary,
  WeeklySeriesPoint,
} from '../lib/analytics';
import { formatCurrencyFCFA } from '../lib/validation';

const GEO_PALETTE = [
  '#2563EB', // Cobalt Blue
  '#059669', // Emerald
  '#0F172A', // Slate 900
  '#D97706', // Amber
  '#4F46E5', // Indigo
  '#0284C7', // Sky
  '#64748B', // Slate 500
  '#DC2626', // Crimson
];

function formatCompactFCFA(value: number): string {
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(1).replace('.0', '')} Md`;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace('.0', '')} M`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)} k`;
  }
  return String(value);
}

interface TooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
  payload?: Record<string, unknown>;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string;
}

const CurrencyChartTooltip: React.FC<CustomTooltipProps> = ({ active, payload, label }) => {
  if (!active || !payload || payload.length === 0) return null;
  const firstPayload = payload[0]?.payload as { ordersCount?: number } | undefined;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-lg text-xs space-y-1.5 min-w-[190px]">
      <div className="flex items-center justify-between gap-3 pb-1 border-b border-slate-100">
        <span className="font-semibold text-slate-900">{label}</span>
        {typeof firstPayload?.ordersCount === 'number' && (
          <span className="text-[11px] text-slate-500 tabular-nums">
            {firstPayload.ordersCount} vente(s)
          </span>
        )}
      </div>
      {payload.map((entry, idx) => (
        <div key={`${entry.dataKey || idx}`} className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-slate-600">
            <span
              className="w-2 h-2 rounded-xs shrink-0"
              style={{ backgroundColor: entry.color || '#2563EB' }}
            />
            {entry.name}
          </span>
          <span className="font-semibold text-slate-900 tabular-nums">
            {formatCurrencyFCFA(Number(entry.value || 0))}
          </span>
        </div>
      ))}
    </div>
  );
};

interface MonthlySalesRechartsCardProps {
  data6: MonthlySalesPoint[];
  data12: MonthlySalesPoint[];
  subtitle?: string;
}

export const MonthlySalesRechartsCard: React.FC<MonthlySalesRechartsCardProps> = ({
  data6,
  data12,
  subtitle = 'Commandes clients, achats directs et opportunités gagnées (FCFA)',
}) => {
  const [monthsRange, setMonthsRange] = useState<6 | 12>(6);
  const [chartType, setChartType] = useState<'area' | 'bar'>('area');

  const series = monthsRange === 12 ? data12 : data6;

  const totals = useMemo(() => {
    return series.reduce(
      (acc, pt) => ({
        totalSales: acc.totalSales + pt.totalSales,
        collected: acc.collected + pt.collected,
        remaining: acc.remaining + pt.remaining,
        ordersCount: acc.ordersCount + pt.ordersCount,
      }),
      { totalSales: 0, collected: 0, remaining: 0, ordersCount: 0 }
    );
  }, [series]);

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-5">
        <div>
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-blue-600 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">
              Ventes totales par mois (FCFA)
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setMonthsRange(6)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                monthsRange === 6
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              6 mois
            </button>
            <button
              type="button"
              onClick={() => setMonthsRange(12)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                monthsRange === 12
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              12 mois
            </button>
          </div>

          <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setChartType('area')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                chartType === 'area'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Courbe
            </button>
            <button
              type="button"
              onClick={() => setChartType('bar')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                chartType === 'bar'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Barres
            </button>
          </div>
        </div>
      </div>

      <div className="w-full h-64 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          {chartType === 'area' ? (
            <AreaChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="salesTotalGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2563EB" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="salesCollectedGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#059669" stopOpacity={0.18} />
                  <stop offset="95%" stopColor="#059669" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: '#64748B', fontSize: 11 }}
                axisLine={{ stroke: '#E2E8F0' }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatCompactFCFA}
                tick={{ fill: '#64748B', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip content={<CurrencyChartTooltip />} />
              <Area
                type="monotone"
                dataKey="totalSales"
                name="Ventes totales"
                stroke="#2563EB"
                strokeWidth={2.2}
                fillOpacity={1}
                fill="url(#salesTotalGrad)"
              />
              <Area
                type="monotone"
                dataKey="collected"
                name="Encaissé"
                stroke="#059669"
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#salesCollectedGrad)"
              />
            </AreaChart>
          ) : (
            <BarChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: '#64748B', fontSize: 11 }}
                axisLine={{ stroke: '#E2E8F0' }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatCompactFCFA}
                tick={{ fill: '#64748B', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip content={<CurrencyChartTooltip />} />
              <Bar dataKey="totalSales" name="Ventes totales" fill="#2563EB" radius={[4, 4, 0, 0]} />
              <Bar dataKey="collected" name="Encaissé" fill="#059669" radius={[4, 4, 0, 0]} />
              <Bar dataKey="remaining" name="Reste dû" fill="#D97706" radius={[4, 4, 0, 0]} />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>

      <div className="mt-4 pt-3.5 border-t border-slate-100 grid grid-cols-3 gap-3 text-xs">
        <div>
          <p className="text-slate-500">Ventes totales ({monthsRange} mois)</p>
          <p className="font-semibold text-slate-900 tabular-nums mt-0.5">
            {formatCurrencyFCFA(totals.totalSales)}
          </p>
        </div>
        <div>
          <p className="text-slate-500">Montants encaissés</p>
          <p className="font-semibold text-emerald-600 tabular-nums mt-0.5">
            {formatCurrencyFCFA(totals.collected)}
          </p>
        </div>
        <div>
          <p className="text-slate-500">Soldes restants</p>
          <p className="font-semibold text-amber-600 tabular-nums mt-0.5">
            {formatCurrencyFCFA(totals.remaining)}
          </p>
        </div>
      </div>
    </section>
  );
};

interface GeoDistributionRechartsCardProps {
  zones: RegionalSalesPoint[];
  subtitle?: string;
}

export const GeoDistributionRechartsCard: React.FC<GeoDistributionRechartsCardProps> = ({
  zones,
  subtitle = 'Part du chiffre d’affaires FCFA par zone commerciale',
}) => {
  const [metric, setMetric] = useState<'totalSales' | 'collected'>('totalSales');

  const chartSlices = useMemo(
    () =>
      zones
        .filter((z) => z[metric] > 0)
        .map((z, idx) => ({
          name: z.zone,
          value: z[metric],
          ordersCount: z.ordersCount,
          repsCount: z.repsCount,
          color: GEO_PALETTE[idx % GEO_PALETTE.length],
        })),
    [zones, metric]
  );

  const grandTotal = useMemo(
    () => chartSlices.reduce((s, item) => s + item.value, 0),
    [chartSlices]
  );

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <Globe2 className="w-4 h-4 text-slate-800 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">
              Répartition par zone géographique
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>

        <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg shrink-0 self-start">
          <button
            type="button"
            onClick={() => setMetric('totalSales')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              metric === 'totalSales'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            CA Total
          </button>
          <button
            type="button"
            onClick={() => setMetric('collected')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              metric === 'collected'
                ? 'bg-white text-slate-900 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Encaissé
          </button>
        </div>
      </div>

      {chartSlices.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
          Aucune vente enregistrée pour afficher la répartition géographique en temps réel.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
          <div className="md:col-span-5 h-56 min-w-0 relative">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={chartSlices}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={52}
                  outerRadius={82}
                  paddingAngle={2}
                >
                  {chartSlices.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} stroke="#FFFFFF" strokeWidth={2} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) => formatCurrencyFCFA(Number(value || 0))}
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-4">
              <span className="text-[10px] font-medium text-slate-500">Total zones</span>
              <span className="text-xs font-bold text-slate-900 tabular-nums mt-0.5">
                {formatCompactFCFA(grandTotal)} FCFA
              </span>
            </div>
          </div>

          <div className="md:col-span-7 divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {zones.map((z, idx) => {
              const amount = z[metric];
              const pct = grandTotal > 0 ? Math.round((amount / grandTotal) * 100) : 0;
              const swatchColor =
                amount > 0 ? GEO_PALETTE[idx % GEO_PALETTE.length] : '#CBD5E1';
              return (
                <div
                  key={z.zone}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: swatchColor }}
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">{z.zone}</p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {z.ordersCount} vente(s) · {z.repsCount} commercial(aux)
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-semibold text-slate-900 tabular-nums">
                      {formatCurrencyFCFA(amount)}
                    </p>
                    <p className="text-[11px] text-slate-500 tabular-nums">{pct} %</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};

interface WeeklyPerformanceRechartsCardProps {
  data: WeeklySeriesPoint[];
  title?: string;
  subtitle?: string;
  onExplore?: () => void;
}

export const WeeklyPerformanceRechartsCard: React.FC<WeeklyPerformanceRechartsCardProps> = ({
  data,
  title = 'Performance hebdomadaire (6 dernières semaines)',
  subtitle = 'Encaissé (bleu) vs Reste dû & Prospection (ardoise) en FCFA',
  onExplore,
}) => {
  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex items-center justify-between mb-5 gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        {onExplore && (
          <button
            type="button"
            onClick={onExplore}
            className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Explorer →
          </button>
        )}
      </div>

      <div className="w-full h-56 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fill: '#64748B', fontSize: 11 }}
              axisLine={{ stroke: '#E2E8F0' }}
              tickLine={false}
            />
            <YAxis
              tickFormatter={formatCompactFCFA}
              tick={{ fill: '#64748B', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={52}
            />
            <Tooltip content={<CurrencyChartTooltip />} />
            <Bar dataKey="revenue" name="Encaissé" fill="#2563EB" radius={[4, 4, 0, 0]} />
            <Bar
              dataKey="pipeline"
              name="Reste dû / Prospection"
              fill="#94A3B8"
              radius={[4, 4, 0, 0]}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
};

interface RepComparisonRechartsCardProps {
  reps: RepPerformanceSummary[];
}

export const RepComparisonRechartsCard: React.FC<RepComparisonRechartsCardProps> = ({ reps }) => {
  const chartData = useMemo(
    () =>
      reps.map((r) => ({
        name: r.displayName.split(' ').slice(0, 2).join(' '),
        fullName: r.displayName,
        region: r.region,
        closedRevenue: r.closedRevenue,
        collectedRevenue: r.collectedRevenue,
        monthlyQuota: r.monthlyQuota,
      })),
    [reps]
  );

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-5">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Performance comparée par commercial (FCFA)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            CA réalisé, montants encaissés et objectif mensuel en temps réel
          </p>
        </div>
        <div className="flex items-center gap-4 text-[11px] text-slate-600 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-blue-600" />
            CA Réalisé
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" />
            Encaissé
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-300" />
            Objectif
          </span>
        </div>
      </div>

      {chartData.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
          Aucun compte commercial actif à comparer pour le moment.
        </div>
      ) : (
        <div className="w-full h-64 min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: '#64748B', fontSize: 11 }}
                axisLine={{ stroke: '#E2E8F0' }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={formatCompactFCFA}
                tick={{ fill: '#64748B', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={54}
              />
              <Tooltip content={<CurrencyChartTooltip />} />
              <Bar dataKey="closedRevenue" name="CA Réalisé" fill="#2563EB" radius={[4, 4, 0, 0]} />
              <Bar
                dataKey="collectedRevenue"
                name="Encaissé"
                fill="#059669"
                radius={[4, 4, 0, 0]}
              />
              <Bar
                dataKey="monthlyQuota"
                name="Objectif mensuel"
                fill="#CBD5E1"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
};
