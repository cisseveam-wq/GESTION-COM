import crypto from 'crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type DbEngine = 'supabase';

export const REQUIRED_TABLES = [
  'admin_auth',
  'commercial_accounts',
  'clients',
  'client_orders',
  'prospectings',
  'direct_purchases',
  'field_reports',
  'tasks',
  'chat_messages',
  'notifications',
  'weekly_reports',
  'app_settings',
] as const;

let supabaseClient: SupabaseClient | null = null;
let cachedKeyFingerprint = '';

function resolveSupabaseEnv() {
  const url = (process.env.SUPABASE_URL || process.env.Project_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.API_KEY ||
    ''
  ).trim();
  return { url, serviceKey };
}

export function getSupabaseHost(): string | null {
  const { url } = resolveSupabaseEnv();
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

export function isSupabaseConfigured(): boolean {
  const { url, serviceKey } = resolveSupabaseEnv();
  return Boolean(url.startsWith('https://') && serviceKey);
}

export function getSupabase(): SupabaseClient {
  const { url, serviceKey } = resolveSupabaseEnv();
  if (!url || !url.startsWith('https://') || !serviceKey) {
    throw new Error(
      'Supabase non configuré : renseignez SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY dans Settings → Secrets.'
    );
  }
  const fp = `${url}|${serviceKey.length}`;
  if (!supabaseClient || cachedKeyFingerprint !== fp) {
    supabaseClient = createClient(url, serviceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
    cachedKeyFingerprint = fp;
  }
  return supabaseClient;
}

export function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  return (
    e.code === 'PGRST205' ||
    e.code === '42P01' ||
    (typeof e.message === 'string' &&
      (e.message.includes('Could not find the table') ||
        (e.message.includes('relation') && e.message.includes('does not exist'))))
  );
}

export function throwSupabaseError(context: string, err: unknown): never {
  if (isMissingTableError(err)) {
    console.warn(`Supabase table missing [${context}]: run supabase/schema.sql in SQL Editor.`);
    throw new Error(
      'Tables Supabase absentes : exécutez le script supabase/schema.sql dans Supabase → SQL Editor.',
      { cause: err }
    );
  }
  console.error(`Supabase error [${context}]:`, err);
  throw new Error('Erreur de communication avec la base Supabase.', { cause: err });
}

export async function initDatabase(): Promise<{ engine: DbEngine; database: string }> {
  const host = getSupabaseHost();
  if (!isSupabaseConfigured() || !host) {
    throw new Error(
      'Supabase non configuré : ajoutez SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY dans Settings → Secrets.'
    );
  }
  console.log(`Supabase backend configured for "${host}".`);
  return { engine: 'supabase', database: host };
}

export function getDbEngine(): DbEngine {
  return 'supabase';
}

export async function checkDbHealth(): Promise<{
  connected: boolean;
  schemaReady: boolean;
  missingTables: string[];
  host: string | null;
}> {
  const host = getSupabaseHost();
  if (!isSupabaseConfigured()) {
    return { connected: false, schemaReady: false, missingTables: [...REQUIRED_TABLES], host };
  }
  try {
    const sb = getSupabase();
    const { url, serviceKey } = resolveSupabaseEnv();
    const res = await fetch(`${url}/rest/v1/`, {
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
    });
    if (!res.ok) {
      return { connected: false, schemaReady: false, missingTables: [...REQUIRED_TABLES], host };
    }
    const spec = (await res.json()) as { paths?: Record<string, unknown> };
    const existing = new Set(
      Object.keys(spec.paths || {})
        .filter((p) => p.startsWith('/') && p.length > 1)
        .map((p) => p.slice(1))
    );
    const missingTables = REQUIRED_TABLES.filter((t) => !existing.has(t));
    // Verify client object works cleanly when schema is ready
    if (missingTables.length === 0) {
      const { error } = await sb.from('admin_auth').select('id').limit(1);
      if (error && !isMissingTableError(error)) {
        return { connected: false, schemaReady: false, missingTables: [], host };
      }
    }
    return {
      connected: true,
      schemaReady: missingTables.length === 0,
      missingTables,
      host,
    };
  } catch {
    return { connected: false, schemaReady: false, missingTables: [...REQUIRED_TABLES], host };
  }
}

// Ephemeral in-memory fallback if SESSION_SECRET env var is not configured
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export interface SessionPayload {
  uid: string;
  role: 'admin' | 'commercial';
  displayName: string;
  email: string;
  exp: number;
}

export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(storedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const full: SessionPayload = {
    ...payload,
    exp: Date.now() + 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!decoded || typeof decoded.uid !== 'string' || decoded.exp < Date.now()) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

async function upsertAppSetting(settingKey: string, valueJson: string, now: string): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb
    .from('app_settings')
    .upsert({ key: settingKey, value_json: valueJson, updated_at: now }, { onConflict: 'key' });
  if (error) throwSupabaseError('upsertAppSetting', error);
}

export async function getDashboardLayout(uid: string): Promise<string[] | undefined> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('app_settings')
    .select('value_json')
    .eq('key', `layout_${uid}`)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) return undefined;
    throwSupabaseError('getDashboardLayout', error);
  }
  if (!data?.value_json) return undefined;
  try {
    const parsed = JSON.parse(String(data.value_json));
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export async function setDashboardLayout(uid: string, layout: string[]): Promise<void> {
  await upsertAppSetting(`layout_${uid}`, JSON.stringify(layout), new Date().toISOString());
}

export async function getWeeklySchedule() {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('app_settings')
    .select('value_json')
    .eq('key', 'weekly_schedule')
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) return null;
    throwSupabaseError('getWeeklySchedule', error);
  }
  if (!data?.value_json) return null;
  try {
    return JSON.parse(String(data.value_json));
  } catch {
    return null;
  }
}

export async function setWeeklySchedule(config: Record<string, unknown>): Promise<void> {
  await upsertAppSetting('weekly_schedule', JSON.stringify(config), new Date().toISOString());
}

export interface CommercialAccountRow {
  id: string;
  email: string;
  display_name: string;
  phone: string;
  region: string;
  monthly_quota: number;
  role: 'admin' | 'commercial';
  status: 'active' | 'pending' | 'suspended';
  created_by: string;
  created_at: string;
  updated_at: string;
}

export async function mapCommercialRowToProfile(row: CommercialAccountRow) {
  return {
    uid: row.id,
    displayName: row.display_name,
    email: row.email,
    phone: row.phone || undefined,
    role: row.role,
    status: row.status,
    monthlyQuota: Number(row.monthly_quota || 0),
    region: row.region || 'Zone Nationale',
    twoFactorEnabled: false,
    dashboardLayout: await getDashboardLayout(row.id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getAdminProfile() {
  return {
    uid: 'admin_root',
    displayName: process.env.ADMIN_LOGIN?.trim() || 'Admin',
    email: 'admin@tajplast.local',
    role: 'admin' as const,
    status: 'active' as const,
    monthlyQuota: 10000000,
    region: 'Direction Générale',
    twoFactorEnabled: false,
    dashboardLayout: await getDashboardLayout('admin_root'),
  };
}

export interface AdminAuthRow {
  id: number;
  login: string;
  password_hash: string;
  salt: string;
  claimed_at: string;
}

export async function getAdminAuthRow(): Promise<AdminAuthRow | undefined> {
  const sb = getSupabase();
  const { data, error } = await sb
    .from('admin_auth')
    .select('id, login, password_hash, salt, claimed_at')
    .eq('id', 1)
    .maybeSingle();
  if (error) {
    throwSupabaseError('getAdminAuthRow', error);
  }
  return (data as AdminAuthRow) || undefined;
}

export interface AdminAccountRow {
  id: string;
  login: string;
  display_name: string;
  password_hash?: string;
  salt?: string;
  status: 'active' | 'suspended';
  created_by: string;
  created_at: string;
  updated_at: string;
}

export async function getSecondaryAdminProfile(row: AdminAccountRow) {
  return {
    uid: row.id,
    displayName: row.display_name,
    email: 'admin@tajplast.local',
    role: 'admin' as const,
    status: 'active' as const,
    monthlyQuota: 10000000,
    region: 'Direction Générale',
    twoFactorEnabled: false,
    dashboardLayout: await getDashboardLayout(row.id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function insertAdminAuthRow(row: AdminAuthRow): Promise<void> {
  const sb = getSupabase();
  const { error } = await sb.from('admin_auth').insert(row);
  if (error) throwSupabaseError('insertAdminAuthRow', error);
}

export async function listAllCommercials(includeSuspended = true) {
  const sb = getSupabase();
  let query = sb
    .from('commercial_accounts')
    .select('id, email, display_name, phone, region, monthly_quota, role, status, created_by, created_at, updated_at');
  if (includeSuspended) {
    query = query.order('created_at', { ascending: false });
  } else {
    query = query.eq('status', 'active').order('display_name', { ascending: true });
  }
  const { data, error } = await query;
  if (error) throwSupabaseError('listAllCommercials', error);
  return Promise.all(((data || []) as CommercialAccountRow[]).map((r) => mapCommercialRowToProfile(r)));
}

// Compute period start & end bounds (YYYY-MM-DD) for weekly or monthly AI reports
export function resolvePeriodRange(periodType: 'semaine' | 'mois', periodRef?: string) {
  const now = new Date();
  if (periodType === 'mois') {
    const match =
      periodRef && /^\d{4}-\d{2}$/.test(periodRef) ? periodRef : now.toISOString().slice(0, 7);
    const [yStr, mStr] = match.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    const startDate = `${yStr}-${mStr}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    const endDate = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`;
    const labelDate = new Date(year, month - 1, 15);
    const periodLabel = `Mois de ${labelDate.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`;
    return { startDate, endDate, periodLabel, periodKey: match };
  }

  let base = now;
  if (periodRef && /^\d{4}-\d{2}-\d{2}$/.test(periodRef)) {
    const parsed = new Date(`${periodRef}T12:00:00`);
    if (!Number.isNaN(parsed.getTime())) base = parsed;
  }
  const day = base.getDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() + diffToMon);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  const toISO = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const startDate = toISO(monday);
  const endDate = toISO(sunday);
  const periodLabel = `Semaine du ${monday.toLocaleDateString('fr-FR')} au ${sunday.toLocaleDateString('fr-FR')}`;
  return { startDate, endDate, periodLabel, periodKey: startDate };
}

export async function buildAllCommercialsPeriodDataset(
  periodType: 'semaine' | 'mois',
  periodRef?: string,
  targetUid?: string
) {
  const { startDate, endDate, periodLabel, periodKey } = resolvePeriodRange(periodType, periodRef);
  const sb = getSupabase();

  let comQuery = sb
    .from('commercial_accounts')
    .select('id, email, display_name, phone, region, monthly_quota, role, status, created_by, created_at, updated_at');
  if (targetUid && targetUid !== 'all') {
    comQuery = comQuery.eq('id', targetUid);
  } else {
    comQuery = comQuery.order('display_name', { ascending: true });
  }

  const [comRes, clientsRes, ordersRes, prospectingsRes, purchasesRes, reportsRes, tasksRes] =
    await Promise.all([
      comQuery,
      sb.from('clients').select('*'),
      sb.from('client_orders').select('*'),
      sb.from('prospectings').select('*'),
      sb.from('direct_purchases').select('*'),
      sb.from('field_reports').select('*'),
      sb.from('tasks').select('*'),
    ]);

  if (comRes.error) throwSupabaseError('buildDataset.commercials', comRes.error);
  if (clientsRes.error) throwSupabaseError('buildDataset.clients', clientsRes.error);
  if (ordersRes.error) throwSupabaseError('buildDataset.orders', ordersRes.error);
  if (prospectingsRes.error) throwSupabaseError('buildDataset.prospectings', prospectingsRes.error);
  if (purchasesRes.error) throwSupabaseError('buildDataset.purchases', purchasesRes.error);
  if (reportsRes.error) throwSupabaseError('buildDataset.reports', reportsRes.error);
  if (tasksRes.error) throwSupabaseError('buildDataset.tasks', tasksRes.error);

  const commercials = (comRes.data || []) as CommercialAccountRow[];
  const clientsAll = (clientsRes.data || []) as Record<string, unknown>[];
  const ordersAll = (ordersRes.data || []) as Record<string, unknown>[];
  const prospectingsAll = (prospectingsRes.data || []) as Record<string, unknown>[];
  const purchasesAll = (purchasesRes.data || []) as Record<string, unknown>[];
  const reportsAll = (reportsRes.data || []) as Record<string, unknown>[];
  const tasksAll = (tasksRes.data || []) as Record<string, unknown>[];

  const inRange = (dateStr: unknown) => {
    if (typeof dateStr !== 'string' || !dateStr) return false;
    const d = dateStr.slice(0, 10);
    return d >= startDate && d <= endDate;
  };

  const reps = commercials.map((c) => {
    const repClients = clientsAll.filter((x) => x.owner_id === c.id);
    const repOrdersPeriod = ordersAll.filter((x) => x.owner_id === c.id && inRange(x.order_date));
    const repOrdersAll = ordersAll.filter((x) => x.owner_id === c.id);
    const repProspectingsPeriod = prospectingsAll.filter(
      (x) => x.owner_id === c.id && inRange(x.prospecting_date)
    );
    const repPurchasesPeriod = purchasesAll.filter(
      (x) => x.owner_id === c.id && inRange(x.order_date)
    );
    const repReportsPeriod = reportsAll.filter(
      (x) => x.owner_id === c.id && inRange(x.created_at)
    );
    const repTasks = tasksAll.filter((x) => x.owner_id === c.id);

    const ordersTotalFCFA = repOrdersPeriod.reduce((s, o) => s + Number(o.total_amount || 0), 0);
    const ordersPaidFCFA = repOrdersPeriod.reduce((s, o) => s + Number(o.paid_amount || 0), 0);
    const ordersRemainingAllFCFA = repOrdersAll.reduce(
      (s, o) => s + Number(o.remaining_amount || 0),
      0
    );
    const purchasesTotalFCFA = repPurchasesPeriod.reduce((s, p) => s + Number(p.amount || 0), 0);
    const prospectingEstimatedFCFA = repProspectingsPeriod
      .filter((p) => p.status !== 'annulee')
      .reduce((s, p) => s + Number(p.estimated_amount || 0), 0);

    const closedRevenue = ordersTotalFCFA + purchasesTotalFCFA;
    const collectedRevenue = ordersPaidFCFA + purchasesTotalFCFA;

    return {
      uid: c.id,
      displayName: c.display_name,
      email: c.email,
      region: c.region || 'Zone Nationale',
      status: c.status,
      monthlyQuota: Number(c.monthly_quota || 0),
      closedRevenue,
      collectedRevenue,
      remainingReceivable: ordersRemainingAllFCFA,
      pipelineRevenue: prospectingEstimatedFCFA,
      clientsCount: repClients.length,
      ordersCount: repOrdersPeriod.length,
      directPurchasesCount: repPurchasesPeriod.length,
      prospectingsCount: repProspectingsPeriod.length,
      opportunitiesCount:
        repOrdersPeriod.length + repPurchasesPeriod.length + repProspectingsPeriod.length,
      reportsCount: repReportsPeriod.length,
      tasksCompleted: repTasks.filter((t) => t.status === 'terminee').length,
      tasksPending: repTasks.filter((t) => t.status !== 'terminee').length,
      ordersDetails: repOrdersPeriod.slice(0, 15).map((o) => ({
        reference: o.order_reference,
        client: o.client_name,
        articles: o.articles_summary,
        totalFCFA: Number(o.total_amount || 0),
        paidFCFA: Number(o.paid_amount || 0),
        remainingFCFA: Number(o.remaining_amount || 0),
        orderDate: o.order_date,
      })),
      prospectingDetails: repProspectingsPeriod.slice(0, 15).map((p) => ({
        company: p.company_name,
        contact: p.contact_name,
        date: p.prospecting_date,
        location: p.prospecting_location,
        requestedItems: p.requested_items,
        estimatedFCFA: Number(p.estimated_amount || 0),
        status: p.status,
      })),
      directPurchaseDetails: repPurchasesPeriod.slice(0, 15).map((p) => ({
        client: p.client_name,
        article: p.article_name,
        amountFCFA: Number(p.amount || 0),
        orderDate: p.order_date,
        deliveryDate: p.delivery_date,
        deliveryStatus: p.delivery_status,
      })),
    };
  });

  const weeklySeries: { label: string; revenue: number; opportunities: number; reports: number }[] =
    [];
  if (periodType === 'semaine') {
    const start = new Date(`${startDate}T12:00:00`);
    const dayNames = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const dayOrders = ordersAll.filter(
        (o) =>
          (targetUid === 'all' || !targetUid || o.owner_id === targetUid) &&
          String(o.order_date).slice(0, 10) === iso
      );
      const dayPurchases = purchasesAll.filter(
        (p) =>
          (targetUid === 'all' || !targetUid || p.owner_id === targetUid) &&
          String(p.order_date).slice(0, 10) === iso
      );
      const dayProsp = prospectingsAll.filter(
        (p) =>
          (targetUid === 'all' || !targetUid || p.owner_id === targetUid) &&
          String(p.prospecting_date).slice(0, 10) === iso
      );
      const dayRep = reportsAll.filter(
        (r) =>
          (targetUid === 'all' || !targetUid || r.owner_id === targetUid) &&
          String(r.created_at).slice(0, 10) === iso
      );
      const rev =
        dayOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0) +
        dayPurchases.reduce((s, p) => s + Number(p.amount || 0), 0);
      weeklySeries.push({
        label: dayNames[i],
        revenue: rev,
        opportunities: dayOrders.length + dayPurchases.length + dayProsp.length,
        reports: dayRep.length,
      });
    }
  } else {
    const end = new Date(`${endDate}T12:00:00`);
    let cursor = 1;
    let wk = 1;
    while (cursor <= end.getDate()) {
      const wkEnd = Math.min(end.getDate(), cursor + 6);
      const sIso = `${startDate.slice(0, 8)}${String(cursor).padStart(2, '0')}`;
      const eIso = `${startDate.slice(0, 8)}${String(wkEnd).padStart(2, '0')}`;
      const inWk = (dt: unknown) => {
        const s = typeof dt === 'string' ? dt.slice(0, 10) : '';
        return s >= sIso && s <= eIso;
      };
      const wOrders = ordersAll.filter(
        (o) => (targetUid === 'all' || !targetUid || o.owner_id === targetUid) && inWk(o.order_date)
      );
      const wPurchases = purchasesAll.filter(
        (p) => (targetUid === 'all' || !targetUid || p.owner_id === targetUid) && inWk(p.order_date)
      );
      const wProsp = prospectingsAll.filter(
        (p) =>
          (targetUid === 'all' || !targetUid || p.owner_id === targetUid) &&
          inWk(p.prospecting_date)
      );
      const wRep = reportsAll.filter(
        (r) => (targetUid === 'all' || !targetUid || r.owner_id === targetUid) && inWk(r.created_at)
      );
      weeklySeries.push({
        label: `Sem. ${wk}`,
        revenue:
          wOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0) +
          wPurchases.reduce((s, p) => s + Number(p.amount || 0), 0),
        opportunities: wOrders.length + wPurchases.length + wProsp.length,
        reports: wRep.length,
      });
      cursor += 7;
      wk += 1;
    }
  }

  const recentFieldNotes = reportsAll
    .filter(
      (r) =>
        inRange(r.created_at) && (targetUid === 'all' || !targetUid || r.owner_id === targetUid)
    )
    .slice(0, 15)
    .map((r) => ({
      rep: String(r.owner_name || ''),
      company: String(r.company_name || ''),
      sentiment: String(r.sentiment || 'neutre'),
      summary: String(r.summary || ''),
    }));

  const stageBreakdown = [
    {
      stage: 'Commandes clients (Payé)',
      count: reps.reduce((s, r) => s + r.ordersCount, 0),
      amount: ordersAll
        .filter(
          (o) =>
            inRange(o.order_date) &&
            (targetUid === 'all' || !targetUid || o.owner_id === targetUid)
        )
        .reduce((s, o) => s + Number(o.paid_amount || 0), 0),
    },
    {
      stage: 'Reste à recouvrer (Global)',
      count: ordersAll.filter((o) => Number(o.remaining_amount || 0) > 0).length,
      amount: reps.reduce((s, r) => s + r.remainingReceivable, 0),
    },
    {
      stage: 'Achats directs',
      count: reps.reduce((s, r) => s + r.directPurchasesCount, 0),
      amount: purchasesAll
        .filter(
          (p) =>
            inRange(p.order_date) &&
            (targetUid === 'all' || !targetUid || p.owner_id === targetUid)
        )
        .reduce((s, p) => s + Number(p.amount || 0), 0),
    },
    {
      stage: 'Prospections estimées',
      count: reps.reduce((s, r) => s + r.prospectingsCount, 0),
      amount: reps.reduce((s, r) => s + r.pipelineRevenue, 0),
    },
  ];

  return {
    periodType,
    periodKey,
    periodLabel,
    startDate,
    endDate,
    reps,
    weeklySeries,
    stageBreakdown,
    recentFieldNotes,
  };
}
