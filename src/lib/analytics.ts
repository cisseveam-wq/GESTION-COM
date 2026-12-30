import {
  ClientOrder,
  ClientRecord,
  DirectPurchase,
  FieldReport,
  Opportunity,
  OpportunityStage,
  ProspectingEntry,
  SalesTask,
  STAGE_CONFIG,
  UserProfile,
} from '../types';
import { toDateFromFirestore } from './validation';

export interface WeeklySeriesPoint {
  key: string;
  label: string;
  revenue: number;
  pipeline: number;
  opportunities: number;
  reports: number;
}

export interface RepPerformanceSummary {
  uid: string;
  displayName: string;
  region: string;
  monthlyQuota: number;
  closedRevenue: number;
  collectedRevenue: number;
  remainingReceivable: number;
  pipelineRevenue: number;
  weightedPipeline: number;
  opportunitiesCount: number;
  ordersCount: number;
  directPurchasesCount: number;
  prospectingsCount: number;
  wonCount: number;
  conversionRate: number;
  reportsCount: number;
  tasksCompleted: number;
  tasksPending: number;
}

function getMondayKey(d: Date): { key: string; label: string } {
  const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  const y = copy.getFullYear();
  const m = String(copy.getMonth() + 1).padStart(2, '0');
  const dt = String(copy.getDate()).padStart(2, '0');
  return {
    key: `${y}-${m}-${dt}`,
    label: `${dt}/${m}`,
  };
}

export function buildWeeklySeries(
  opportunities: Opportunity[],
  reports: FieldReport[],
  weeksCount = 6,
  clientOrders: ClientOrder[] = [],
  directPurchases: DirectPurchase[] = [],
  prospectings: ProspectingEntry[] = []
): WeeklySeriesPoint[] {
  const now = new Date();
  const buckets: WeeklySeriesPoint[] = [];
  const bucketMap = new Map<string, WeeklySeriesPoint>();

  for (let i = weeksCount - 1; i >= 0; i--) {
    const refDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i * 7);
    const { key, label } = getMondayKey(refDate);
    if (!bucketMap.has(key)) {
      const point: WeeklySeriesPoint = {
        key,
        label: `S. ${label}`,
        revenue: 0,
        pipeline: 0,
        opportunities: 0,
        reports: 0,
      };
      buckets.push(point);
      bucketMap.set(key, point);
    }
  }

  for (const opp of opportunities) {
    const refDate = opp.prospectingDate
      ? new Date(`${opp.prospectingDate}T12:00:00`)
      : toDateFromFirestore(opp.createdAt);
    const { key } = getMondayKey(Number.isNaN(refDate.getTime()) ? new Date() : refDate);
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.opportunities += 1;
      if (opp.stage === 'gagne') {
        bucket.revenue += opp.amount;
      } else if (opp.stage !== 'perdu') {
        bucket.pipeline += opp.amount;
      }
    }
  }

  for (const order of clientOrders) {
    const refDate = order.orderDate
      ? new Date(`${order.orderDate}T12:00:00`)
      : toDateFromFirestore(order.createdAt);
    const { key } = getMondayKey(Number.isNaN(refDate.getTime()) ? new Date() : refDate);
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.revenue += order.paidAmount;
      bucket.pipeline += order.remainingAmount;
      bucket.opportunities += 1;
    }
  }

  for (const pur of directPurchases) {
    const refDate = pur.orderDate
      ? new Date(`${pur.orderDate}T12:00:00`)
      : toDateFromFirestore(pur.createdAt);
    const { key } = getMondayKey(Number.isNaN(refDate.getTime()) ? new Date() : refDate);
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.revenue += pur.amount;
      bucket.opportunities += 1;
    }
  }

  for (const prosp of prospectings) {
    const refDate = prosp.prospectingDate
      ? new Date(`${prosp.prospectingDate}T12:00:00`)
      : toDateFromFirestore(prosp.createdAt);
    const { key } = getMondayKey(Number.isNaN(refDate.getTime()) ? new Date() : refDate);
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.opportunities += 1;
      if (prosp.status !== 'annulee' && prosp.estimatedAmount) {
        bucket.pipeline += prosp.estimatedAmount;
      }
    }
  }

  for (const rep of reports) {
    const refDate = toDateFromFirestore(rep.createdAt);
    const { key } = getMondayKey(refDate);
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.reports += 1;
    }
  }

  return buckets;
}

export function computeRepSummaries(
  users: UserProfile[],
  opportunities: Opportunity[],
  reports: FieldReport[],
  tasks: SalesTask[],
  clientOrders: ClientOrder[] = [],
  directPurchases: DirectPurchase[] = [],
  prospectings: ProspectingEntry[] = []
): RepPerformanceSummary[] {
  return users
    .filter((u) => u.status === 'active')
    .map((u) => {
      const repOpps = opportunities.filter((o) => o.ownerId === u.uid);
      const repOrders = clientOrders.filter((o) => o.ownerId === u.uid);
      const repPurchases = directPurchases.filter((p) => p.ownerId === u.uid);
      const repProspectings = prospectings.filter((p) => p.ownerId === u.uid);
      const repReports = reports.filter((r) => r.ownerId === u.uid);
      const repTasks = tasks.filter((t) => t.ownerId === u.uid);

      const wonOpps = repOpps.filter((o) => o.stage === 'gagne');
      const activeOpps = repOpps.filter((o) => o.stage !== 'gagne' && o.stage !== 'perdu');
      const closedOppsCount = repOpps.filter(
        (o) => o.stage === 'gagne' || o.stage === 'perdu'
      ).length;

      const ordersTotal = repOrders.reduce((s, o) => s + o.totalAmount, 0);
      const ordersPaid = repOrders.reduce((s, o) => s + o.paidAmount, 0);
      const ordersRemaining = repOrders.reduce((s, o) => s + o.remainingAmount, 0);
      const purchasesTotal = repPurchases.reduce((s, p) => s + p.amount, 0);

      const closedRevenue =
        wonOpps.reduce((s, o) => s + o.amount, 0) + ordersTotal + purchasesTotal;
      const collectedRevenue =
        wonOpps.reduce((s, o) => s + o.amount, 0) + ordersPaid + purchasesTotal;
      const prospectingPipe = repProspectings
        .filter((p) => p.status !== 'annulee' && p.status !== 'convertie')
        .reduce((s, p) => s + (p.estimatedAmount || 0), 0);

      const pipelineRevenue =
        activeOpps.reduce((s, o) => s + o.amount, 0) + prospectingPipe;
      const weightedPipeline =
        activeOpps.reduce((s, o) => s + (o.amount * (o.probability || 0)) / 100, 0) +
        prospectingPipe * 0.35;

      return {
        uid: u.uid,
        displayName: u.displayName,
        region: u.region || 'National',
        monthlyQuota: u.monthlyQuota || 5000000,
        closedRevenue,
        collectedRevenue,
        remainingReceivable: ordersRemaining,
        pipelineRevenue,
        weightedPipeline,
        opportunitiesCount: repOpps.length + repProspectings.length,
        ordersCount: repOrders.length,
        directPurchasesCount: repPurchases.length,
        prospectingsCount: repProspectings.length,
        wonCount: wonOpps.length + repOrders.length + repPurchases.length,
        conversionRate:
          closedOppsCount > 0 ? Math.round((wonOpps.length / closedOppsCount) * 100) : 0,
        reportsCount: repReports.length,
        tasksCompleted: repTasks.filter((t) => t.status === 'terminee').length,
        tasksPending: repTasks.filter((t) => t.status !== 'terminee').length,
      };
    });
}

export function computeStageBreakdown(opportunities: Opportunity[]) {
  const stages: OpportunityStage[] = [
    'prospection',
    'qualification',
    'proposition',
    'negociation',
    'gagne',
    'perdu',
  ];
  return stages.map((stage) => {
    const items = opportunities.filter((o) => o.stage === stage);
    return {
      stage: STAGE_CONFIG[stage].label,
      stageKey: stage,
      count: items.length,
      amount: items.reduce((s, o) => s + o.amount, 0),
    };
  });
}

export interface MonthlySalesPoint {
  key: string;
  label: string;
  totalSales: number;
  collected: number;
  remaining: number;
  ordersCount: number;
}

export interface RegionalSalesPoint {
  zone: string;
  totalSales: number;
  collected: number;
  remaining: number;
  ordersCount: number;
  repsCount: number;
  sharePct: number;
}

function getMonthKey(d: Date): { key: string; label: string } {
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const y = safe.getFullYear();
  const m = safe.getMonth();
  const key = `${y}-${String(m + 1).padStart(2, '0')}`;
  const rawLabel = safe.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });
  const label = rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1);
  return { key, label };
}

function parseDateCandidate(dateStr?: string, createdAt?: unknown): Date {
  if (dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
    const parsed = new Date(`${dateStr.slice(0, 10)}T12:00:00`);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return toDateFromFirestore(createdAt);
}

export function buildMonthlySalesSeries(
  clientOrders: ClientOrder[] = [],
  directPurchases: DirectPurchase[] = [],
  opportunities: Opportunity[] = [],
  monthsCount = 6
): MonthlySalesPoint[] {
  const now = new Date();
  const buckets: MonthlySalesPoint[] = [];
  const bucketMap = new Map<string, MonthlySalesPoint>();

  for (let i = monthsCount - 1; i >= 0; i--) {
    const ref = new Date(now.getFullYear(), now.getMonth() - i, 15);
    const { key, label } = getMonthKey(ref);
    if (!bucketMap.has(key)) {
      const point: MonthlySalesPoint = {
        key,
        label,
        totalSales: 0,
        collected: 0,
        remaining: 0,
        ordersCount: 0,
      };
      buckets.push(point);
      bucketMap.set(key, point);
    }
  }

  for (const order of clientOrders) {
    const { key } = getMonthKey(parseDateCandidate(order.orderDate, order.createdAt));
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.totalSales += order.totalAmount || 0;
      bucket.collected += order.paidAmount || 0;
      bucket.remaining += order.remainingAmount || 0;
      bucket.ordersCount += 1;
    }
  }

  for (const pur of directPurchases) {
    const { key } = getMonthKey(parseDateCandidate(pur.orderDate, pur.createdAt));
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.totalSales += pur.amount || 0;
      bucket.collected += pur.amount || 0;
      bucket.ordersCount += 1;
    }
  }

  for (const opp of opportunities) {
    if (opp.stage !== 'gagne') continue;
    const { key } = getMonthKey(parseDateCandidate(opp.prospectingDate, opp.createdAt));
    const bucket = bucketMap.get(key);
    if (bucket) {
      bucket.totalSales += opp.amount || 0;
      bucket.collected += opp.amount || 0;
      bucket.ordersCount += 1;
    }
  }

  return buckets;
}

export function computeRegionalSalesBreakdown(
  users: UserProfile[],
  clientOrders: ClientOrder[] = [],
  directPurchases: DirectPurchase[] = [],
  opportunities: Opportunity[] = [],
  clients: ClientRecord[] = []
): RegionalSalesPoint[] {
  const userRegionByUid = new Map<string, string>();
  const repsPerRegion = new Map<string, Set<string>>();

  for (const u of users) {
    if (u.status === 'suspended') continue;
    const reg = (u.region || '').trim() || 'Zone Nationale';
    userRegionByUid.set(u.uid, reg);
    if (!repsPerRegion.has(reg)) repsPerRegion.set(reg, new Set());
    repsPerRegion.get(reg)!.add(u.uid);
  }

  const clientCityById = new Map<string, string>();
  for (const c of clients) {
    const city = (c.city || '').trim();
    if (city) clientCityById.set(c.id, city);
  }

  const distinctUserRegions = new Set<string>(Array.from(userRegionByUid.values()));
  const useClientCityFallback = distinctUserRegions.size <= 1 && clientCityById.size > 0;

  const zoneMap = new Map<
    string,
    { totalSales: number; collected: number; remaining: number; ordersCount: number; owners: Set<string> }
  >();

  const ensureZone = (zoneName: string) => {
    const clean = zoneName.trim() || 'Zone Nationale';
    if (!zoneMap.has(clean)) {
      zoneMap.set(clean, {
        totalSales: 0,
        collected: 0,
        remaining: 0,
        ordersCount: 0,
        owners: new Set<string>(),
      });
    }
    return zoneMap.get(clean)!;
  };

  for (const order of clientOrders) {
    const fallbackZone = userRegionByUid.get(order.ownerId) || 'Zone Nationale';
    const zone = useClientCityFallback
      ? clientCityById.get(order.clientId) || fallbackZone
      : fallbackZone;
    const entry = ensureZone(zone);
    entry.totalSales += order.totalAmount || 0;
    entry.collected += order.paidAmount || 0;
    entry.remaining += order.remainingAmount || 0;
    entry.ordersCount += 1;
    entry.owners.add(order.ownerId);
  }

  for (const pur of directPurchases) {
    const zone = userRegionByUid.get(pur.ownerId) || 'Zone Nationale';
    const entry = ensureZone(zone);
    entry.totalSales += pur.amount || 0;
    entry.collected += pur.amount || 0;
    entry.ordersCount += 1;
    entry.owners.add(pur.ownerId);
  }

  for (const opp of opportunities) {
    if (opp.stage !== 'gagne') continue;
    const zone = userRegionByUid.get(opp.ownerId) || 'Zone Nationale';
    const entry = ensureZone(zone);
    entry.totalSales += opp.amount || 0;
    entry.collected += opp.amount || 0;
    entry.ordersCount += 1;
    entry.owners.add(opp.ownerId);
  }

  // Ensure active commercial zones are still represented when viewing team overview
  if (users.length > 1) {
    for (const [reg, uids] of repsPerRegion.entries()) {
      const entry = ensureZone(reg);
      for (const uid of uids) entry.owners.add(uid);
    }
  }

  const grandTotal = Array.from(zoneMap.values()).reduce((s, v) => s + v.totalSales, 0);

  return Array.from(zoneMap.entries())
    .map(([zone, val]) => ({
      zone,
      totalSales: val.totalSales,
      collected: val.collected,
      remaining: val.remaining,
      ordersCount: val.ordersCount,
      repsCount: Math.max(val.owners.size, repsPerRegion.get(zone)?.size || 0),
      sharePct: grandTotal > 0 ? Math.round((val.totalSales / grandTotal) * 100) : 0,
    }))
    .sort((a, b) => b.totalSales - a.totalSales);
}
