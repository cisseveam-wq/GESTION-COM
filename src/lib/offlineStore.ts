import { resolveApiUrl } from './apiBase';
import type {
  ChatMessage,
  ClientOrder,
  ClientRecord,
  DashboardWidgetId,
  DirectPurchase,
  FieldReport,
  Opportunity,
  OrderPayment,
  ProspectingEntry,
  PushNotification,
  SalesTask,
  UserProfile,
  WeeklyReportLog,
  WeeklyScheduleConfig,
} from '../types';

export interface WorkspacePayload {
  profile?: UserProfile;
  users?: UserProfile[];
  commercials?: UserProfile[];
  clients?: ClientRecord[];
  clientOrders?: ClientOrder[];
  prospectings?: ProspectingEntry[];
  directPurchases?: DirectPurchase[];
  opportunities?: Opportunity[];
  fieldReports?: FieldReport[];
  tasks?: SalesTask[];
  messages?: ChatMessage[];
  notifications?: PushNotification[];
  weeklyReports?: WeeklyReportLog[];
  scheduleConfig?: WeeklyScheduleConfig | null;
}

export type OfflineEntityType =
  | 'clients'
  | 'clientOrders'
  | 'prospectings'
  | 'directPurchases'
  | 'fieldReports'
  | 'tasks'
  | 'messages'
  | 'notifications';

export interface QueuedMutation {
  id: string;
  ownerUid: string;
  url: string;
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  label: string;
  tempId?: string;
  tempEntity?: OfflineEntityType;
  createdAt: string;
  retryCount: number;
  lastError?: string;
}

const DB_NAME = 'gestcom_offline_db';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshots';
const QUEUE_STORE = 'queue';
const ID_MAP_STORE = 'id_map';

const FALLBACK_SNAPSHOT_PREFIX = 'gestcom_offline_snapshot_';
const FALLBACK_QUEUE_KEY = 'gestcom_offline_queue_v1';
const FALLBACK_ID_MAP_PREFIX = 'gestcom_offline_idmap_';
const LAST_PROFILE_KEY = 'gestcom_last_profile_v1';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
            db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'uid' });
          }
          if (!db.objectStoreNames.contains(QUEUE_STORE)) {
            const store = db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
            store.createIndex('by_owner', 'ownerUid', { unique: false });
          }
          if (!db.objectStoreNames.contains(ID_MAP_STORE)) {
            db.createObjectStore(ID_MAP_STORE, { keyPath: 'ownerUid' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof Error) {
    const m = err.message.toLowerCase();
    return (
      m.includes('failed to fetch') ||
      m.includes('networkerror') ||
      m.includes('network request failed') ||
      m.includes('load failed') ||
      m.includes('offline')
    );
  }
  return false;
}

export function makeTempId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `tmp_${prefix}_${Date.now()}_${rand}`;
}

export function saveLastOfflineProfile(profile: UserProfile): void {
  try {
    // Store only non-sensitive display profile (never passwords or bearer tokens)
    const safeProfile: UserProfile = {
      uid: profile.uid,
      displayName: profile.displayName,
      email: profile.email,
      phone: profile.phone,
      role: profile.role,
      status: profile.status,
      monthlyQuota: profile.monthlyQuota,
      region: profile.region,
      twoFactorEnabled: profile.twoFactorEnabled,
      dashboardLayout: profile.dashboardLayout,
    };
    localStorage.setItem(LAST_PROFILE_KEY, JSON.stringify(safeProfile));
  } catch {
    // ignore storage quota error
  }
}

export function loadLastOfflineProfile(): UserProfile | null {
  try {
    const raw = localStorage.getItem(LAST_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed?.uid ? parsed : null;
  } catch {
    return null;
  }
}

export function clearLastOfflineProfile(): void {
  try {
    localStorage.removeItem(LAST_PROFILE_KEY);
  } catch {
    // ignore
  }
}

export async function saveCachedWorkspace(uid: string, data: WorkspacePayload): Promise<void> {
  const record = { uid, data, savedAt: new Date().toISOString() };
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
        tx.objectStore(SNAPSHOT_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  try {
    localStorage.setItem(`${FALLBACK_SNAPSHOT_PREFIX}${uid}`, JSON.stringify(record));
  } catch {
    // ignore quota error
  }
}

export async function loadCachedWorkspace(uid: string): Promise<WorkspacePayload | null> {
  const db = await openDb();
  if (db) {
    const res = await new Promise<WorkspacePayload | null>((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
        const req = tx.objectStore(SNAPSHOT_STORE).get(uid);
        req.onsuccess = () => {
          const val = req.result as { data?: WorkspacePayload } | undefined;
          resolve(val?.data ?? null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (res) return res;
  }
  try {
    const raw = localStorage.getItem(`${FALLBACK_SNAPSHOT_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: WorkspacePayload };
    return parsed?.data ?? null;
  } catch {
    return null;
  }
}

async function readAllFallbackQueue(): Promise<QueuedMutation[]> {
  try {
    const raw = localStorage.getItem(FALLBACK_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedMutation[]) : [];
  } catch {
    return [];
  }
}

function writeAllFallbackQueue(items: QueuedMutation[]): void {
  try {
    localStorage.setItem(FALLBACK_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

export async function enqueueMutation(item: QueuedMutation): Promise<void> {
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(QUEUE_STORE, 'readwrite');
        tx.objectStore(QUEUE_STORE).put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  const all = await readAllFallbackQueue();
  all.push(item);
  writeAllFallbackQueue(all);
}

export async function getPendingMutations(ownerUid: string): Promise<QueuedMutation[]> {
  const db = await openDb();
  if (db) {
    return new Promise<QueuedMutation[]>((resolve) => {
      try {
        const tx = db.transaction(QUEUE_STORE, 'readonly');
        const idx = tx.objectStore(QUEUE_STORE).index('by_owner');
        const req = idx.getAll(ownerUid);
        req.onsuccess = () => {
          const list = Array.isArray(req.result) ? (req.result as QueuedMutation[]) : [];
          list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          resolve(list);
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }
  const all = await readAllFallbackQueue();
  return all
    .filter((i) => i.ownerUid === ownerUid)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function removeMutation(id: string): Promise<void> {
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(QUEUE_STORE, 'readwrite');
        tx.objectStore(QUEUE_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  const all = await readAllFallbackQueue();
  writeAllFallbackQueue(all.filter((i) => i.id !== id));
}

export async function updateMutation(item: QueuedMutation): Promise<void> {
  await enqueueMutation(item);
}

async function loadIdMap(ownerUid: string): Promise<Record<string, string>> {
  const db = await openDb();
  if (db) {
    return new Promise<Record<string, string>>((resolve) => {
      try {
        const tx = db.transaction(ID_MAP_STORE, 'readonly');
        const req = tx.objectStore(ID_MAP_STORE).get(ownerUid);
        req.onsuccess = () => {
          const val = req.result as { map?: Record<string, string> } | undefined;
          resolve(val?.map ?? {});
        };
        req.onerror = () => resolve({});
      } catch {
        resolve({});
      }
    });
  }
  try {
    const raw = localStorage.getItem(`${FALLBACK_ID_MAP_PREFIX}${ownerUid}`);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

async function saveIdMap(ownerUid: string, map: Record<string, string>): Promise<void> {
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(ID_MAP_STORE, 'readwrite');
        tx.objectStore(ID_MAP_STORE).put({ ownerUid, map });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  try {
    localStorage.setItem(`${FALLBACK_ID_MAP_PREFIX}${ownerUid}`, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function replaceTempIdsInValue(value: unknown, map: Record<string, string>): unknown {
  if (typeof value === 'string') {
    return map[value] ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => replaceTempIdsInValue(v, map));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = replaceTempIdsInValue(v, map);
    }
    return out;
  }
  return value;
}

function replaceTempIdsInUrl(url: string, map: Record<string, string>): string {
  let next = url;
  for (const [tempId, realId] of Object.entries(map)) {
    if (next.includes(encodeURIComponent(tempId))) {
      next = next.split(encodeURIComponent(tempId)).join(encodeURIComponent(realId));
    }
    if (next.includes(tempId)) {
      next = next.split(tempId).join(realId);
    }
  }
  return next;
}

export interface FlushResult {
  syncedCount: number;
  remainingCount: number;
  failedItems: QueuedMutation[];
  authExpired: boolean;
  offline: boolean;
}

export async function flushOfflineQueue(
  ownerUid: string,
  token: string,
  onProgress?: (syncedSoFar: number, total: number) => void
): Promise<FlushResult> {
  const queue = await getPendingMutations(ownerUid);
  if (queue.length === 0) {
    return {
      syncedCount: 0,
      remainingCount: 0,
      failedItems: [],
      authExpired: false,
      offline: false,
    };
  }

  const idMap = await loadIdMap(ownerUid);
  const failedTempIds = new Set<string>();
  const failedItems: QueuedMutation[] = [];
  let syncedCount = 0;

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    const resolvedUrl = replaceTempIdsInUrl(item.url, idMap);
    const resolvedBody = item.body !== undefined ? replaceTempIdsInValue(item.body, idMap) : undefined;

    // Skip dependent operations referencing a tempId whose creation already failed
    const dependsOnFailedTemp = Array.from(failedTempIds).some(
      (tid) =>
        resolvedUrl.includes(tid) ||
        resolvedUrl.includes(encodeURIComponent(tid)) ||
        (resolvedBody !== undefined && JSON.stringify(resolvedBody).includes(tid))
    );
    if (dependsOnFailedTemp) {
      failedItems.push(item);
      continue;
    }

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };
      if (resolvedBody !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const res = await fetch(resolveApiUrl(resolvedUrl), {
        method: item.method,
        headers,
        body: resolvedBody !== undefined ? JSON.stringify(resolvedBody) : undefined,
      });

      if (res.status === 401) {
        return {
          syncedCount,
          remainingCount: queue.length - syncedCount,
          failedItems,
          authExpired: true,
          offline: false,
        };
      }

      if (res.ok) {
        if (item.tempId) {
          try {
            const json = (await res.json()) as { id?: string };
            if (json?.id && json.id !== item.tempId) {
              idMap[item.tempId] = json.id;
              await saveIdMap(ownerUid, idMap);
            }
          } catch {
            // response might be empty
          }
        }
        await removeMutation(item.id);
        syncedCount += 1;
        onProgress?.(syncedCount, queue.length);
      } else if (res.status >= 500) {
        // Server temporary error: stop and retry later
        return {
          syncedCount,
          remainingCount: queue.length - syncedCount,
          failedItems,
          authExpired: false,
          offline: true,
        };
      } else {
        let errorMsg = `Erreur serveur (${res.status})`;
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson?.error) errorMsg = errJson.error;
        } catch {
          // ignore
        }
        const updated: QueuedMutation = {
          ...item,
          retryCount: item.retryCount + 1,
          lastError: errorMsg,
        };
        await updateMutation(updated);
        failedItems.push(updated);
        if (item.tempId) {
          failedTempIds.add(item.tempId);
        }
      }
    } catch (err) {
      if (isNetworkError(err)) {
        return {
          syncedCount,
          remainingCount: queue.length - syncedCount,
          failedItems,
          authExpired: false,
          offline: true,
        };
      }
      const updated: QueuedMutation = {
        ...item,
        retryCount: item.retryCount + 1,
        lastError: err instanceof Error ? err.message : 'Erreur de synchronisation',
      };
      await updateMutation(updated);
      failedItems.push(updated);
    }
  }

  const remaining = await getPendingMutations(ownerUid);
  if (remaining.length === 0) {
    // Clean up temporary ID map once queue is fully flushed
    await saveIdMap(ownerUid, {});
  }

  return {
    syncedCount,
    remainingCount: remaining.length,
    failedItems,
    authExpired: false,
    offline: false,
  };
}

/**
 * Applies pending offline mutations optimistically on top of the latest cached
 * workspace payload so users immediately see their edits while offline and across reloads.
 */
export function applyQueueOverlay(
  base: WorkspacePayload | null,
  queue: QueuedMutation[],
  profile: UserProfile
): WorkspacePayload {
  const next: WorkspacePayload = {
    profile: base?.profile ? { ...base.profile } : { ...profile },
    users: base?.users ? [...base.users] : [profile],
    commercials: base?.commercials ? [...base.commercials] : [],
    clients: base?.clients ? [...base.clients] : [],
    clientOrders: base?.clientOrders ? [...base.clientOrders] : [],
    prospectings: base?.prospectings ? [...base.prospectings] : [],
    directPurchases: base?.directPurchases ? [...base.directPurchases] : [],
    opportunities: base?.opportunities ? [...base.opportunities] : [],
    fieldReports: base?.fieldReports ? [...base.fieldReports] : [],
    tasks: base?.tasks ? [...base.tasks] : [],
    messages: base?.messages ? [...base.messages] : [],
    notifications: base?.notifications ? [...base.notifications] : [],
    weeklyReports: base?.weeklyReports ? [...base.weeklyReports] : [],
    scheduleConfig: base?.scheduleConfig ?? null,
  };

  for (const item of queue) {
    const body = (item.body && typeof item.body === 'object' ? item.body : {}) as Record<
      string,
      unknown
    >;
    const now = item.createdAt;

    if (item.method === 'POST' && item.url === '/api/clients') {
      const id = item.tempId || `tmp_cli_${item.id}`;
      if (!next.clients!.some((c) => c.id === id)) {
        next.clients!.unshift({
          id,
          clientCode: String(body.clientCode || ''),
          companyName: String(body.companyName || ''),
          contactName: String(body.contactName || ''),
          contactEmail: String(body.contactEmail || ''),
          contactPhone: String(body.contactPhone || ''),
          sector: String(body.sector || ''),
          city: String(body.city || ''),
          address: String(body.address || ''),
          status: 'active',
          ownerId: profile.uid,
          ownerName: profile.displayName,
          createdAt: now,
          updatedAt: now,
        });
      }
      continue;
    }

    if (item.method === 'POST' && item.url === '/api/client-orders') {
      const id = item.tempId || `tmp_cmd_${item.id}`;
      if (!next.clientOrders!.some((o) => o.id === id)) {
        const clientId = String(body.clientId || '');
        const client = next.clients!.find((c) => c.id === clientId);
        const totalAmount = Math.max(0, Number(body.totalAmount || 0));
        const firstPay = Math.min(totalAmount, Math.max(0, Number(body.initialPayment || 0)));
        const orderDate = String(body.orderDate || now.slice(0, 10));
        const payDate = String(body.initialPaymentDate || orderDate);
        const note = typeof body.initialPaymentNote === 'string' ? body.initialPaymentNote : '';
        const payments: OrderPayment[] =
          firstPay > 0
            ? [{ amount: firstPay, date: payDate, ...(note ? { note } : {}) }]
            : [];
        next.clientOrders!.unshift({
          id,
          clientId,
          clientName: client?.companyName || 'Client',
          orderReference: String(body.orderReference || `CMD-${Date.now()}`),
          articlesSummary: String(body.articlesSummary || ''),
          totalAmount,
          orderDate,
          payments,
          paidAmount: firstPay,
          remainingAmount: Math.max(0, totalAmount - firstPay),
          ownerId: profile.uid,
          ownerName: profile.displayName,
          createdAt: now,
          updatedAt: now,
        });
      }
      continue;
    }

    const paymentMatch = item.url.match(/^\/api\/client-orders\/([^/]+)\/payments$/);
    if (item.method === 'POST' && paymentMatch) {
      const orderId = decodeURIComponent(paymentMatch[1]);
      next.clientOrders = next.clientOrders!.map((order) => {
        if (order.id !== orderId) return order;
        const added = Math.max(0, Math.min(order.remainingAmount, Number(body.amount || 0)));
        const date = String(body.date || now.slice(0, 10));
        const note = typeof body.note === 'string' ? body.note : '';
        const nextPaid = Math.min(order.totalAmount, order.paidAmount + added);
        return {
          ...order,
          payments: [
            ...order.payments,
            { amount: added, date, ...(note ? { note } : {}) },
          ],
          paidAmount: nextPaid,
          remainingAmount: Math.max(0, order.totalAmount - nextPaid),
          updatedAt: now,
        };
      });
      continue;
    }

    const delOrderMatch = item.url.match(/^\/api\/client-orders\/([^/]+)$/);
    if (item.method === 'DELETE' && delOrderMatch) {
      const orderId = decodeURIComponent(delOrderMatch[1]);
      next.clientOrders = next.clientOrders!.filter((o) => o.id !== orderId);
      continue;
    }

    if (item.method === 'POST' && item.url === '/api/prospectings') {
      const id = item.tempId || `tmp_prsp_${item.id}`;
      if (!next.prospectings!.some((p) => p.id === id)) {
        next.prospectings!.unshift({
          id,
          companyName: String(body.companyName || ''),
          contactName: String(body.contactName || ''),
          contactPhone: String(body.contactPhone || ''),
          contactEmail: String(body.contactEmail || ''),
          prospectingDate: String(body.prospectingDate || now.slice(0, 10)),
          prospectingTime: String(body.prospectingTime || '09:00'),
          prospectingLocation: String(body.prospectingLocation || ''),
          requestedItems: String(body.requestedItems || ''),
          estimatedAmount: Number(body.estimatedAmount || 0),
          status: 'planifiee',
          notes: String(body.notes || ''),
          ownerId: profile.uid,
          ownerName: profile.displayName,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (body.createReminder && body.prospectingDate) {
        const taskId = `tmp_tsk_rem_${id}`;
        if (!next.tasks!.some((t) => t.id === taskId)) {
          next.tasks!.push({
            id: taskId,
            title: `Prospection : ${String(body.companyName || '')} (${String(body.contactName || '')})`,
            clientName: String(body.contactName || ''),
            dueDate: String(body.prospectingDate),
            dueTime: String(body.prospectingTime || ''),
            location: String(body.prospectingLocation || ''),
            type: 'rendez_vous',
            priority: 'haute',
            status: 'a_faire',
            reminderNotified: false,
            ownerId: profile.uid,
            createdAt: now,
            updatedAt: now,
          });
        }
      }
      continue;
    }

    const prospMatch = item.url.match(/^\/api\/prospectings\/([^/]+)$/);
    if (prospMatch) {
      const id = decodeURIComponent(prospMatch[1]);
      if (item.method === 'PATCH') {
        next.prospectings = next.prospectings!.map((p) =>
          p.id === id
            ? {
                ...p,
                status: (body.status as ProspectingEntry['status']) || p.status,
                updatedAt: now,
              }
            : p
        );
      } else if (item.method === 'DELETE') {
        next.prospectings = next.prospectings!.filter((p) => p.id !== id);
      }
      continue;
    }

    if (item.method === 'POST' && item.url === '/api/direct-purchases') {
      const id = item.tempId || `tmp_ach_${item.id}`;
      if (!next.directPurchases!.some((p) => p.id === id)) {
        next.directPurchases!.unshift({
          id,
          clientName: String(body.clientName || ''),
          clientContact: String(body.clientContact || ''),
          articleName: String(body.articleName || ''),
          amount: Number(body.amount || 0),
          orderDate: String(body.orderDate || now.slice(0, 10)),
          deliveryDate: String(body.deliveryDate || now.slice(0, 10)),
          deliveryStatus:
            (body.deliveryStatus as DirectPurchase['deliveryStatus']) || 'en_preparation',
          ownerId: profile.uid,
          ownerName: profile.displayName,
          createdAt: now,
          updatedAt: now,
        });
      }
      continue;
    }

    const purchaseMatch = item.url.match(/^\/api\/direct-purchases\/([^/]+)$/);
    if (purchaseMatch) {
      const id = decodeURIComponent(purchaseMatch[1]);
      if (item.method === 'PATCH') {
        next.directPurchases = next.directPurchases!.map((p) =>
          p.id === id
            ? {
                ...p,
                deliveryStatus:
                  (body.deliveryStatus as DirectPurchase['deliveryStatus']) || p.deliveryStatus,
                updatedAt: now,
              }
            : p
        );
      } else if (item.method === 'DELETE') {
        next.directPurchases = next.directPurchases!.filter((p) => p.id !== id);
      }
      continue;
    }

    if (item.method === 'POST' && item.url === '/api/field-reports') {
      const id = item.tempId || `tmp_rep_${item.id}`;
      if (!next.fieldReports!.some((r) => r.id === id)) {
        next.fieldReports!.unshift({
          id,
          clientName: String(body.clientName || ''),
          companyName: String(body.companyName || ''),
          visitType: (body.visitType as FieldReport['visitType']) || 'visite_terrain',
          location: String(body.location || 'Sur site'),
          summary: String(body.summary || ''),
          nextAction: String(body.nextAction || ''),
          sentiment: (body.sentiment as FieldReport['sentiment']) || 'positif',
          ownerId: profile.uid,
          ownerName: profile.displayName,
          createdAt: now,
          updatedAt: now,
        });
      }
      continue;
    }

    if (item.method === 'POST' && item.url === '/api/tasks') {
      const id = item.tempId || `tmp_tsk_${item.id}`;
      if (!next.tasks!.some((t) => t.id === id)) {
        next.tasks!.push({
          id,
          title: String(body.title || ''),
          clientName: String(body.clientName || ''),
          dueDate: String(body.dueDate || now.slice(0, 10)),
          dueTime: String(body.dueTime || ''),
          location: String(body.location || ''),
          type: (body.type as SalesTask['type']) || 'rendez_vous',
          priority: (body.priority as SalesTask['priority']) || 'haute',
          status: 'a_faire',
          reminderNotified: false,
          ownerId: profile.uid,
          createdAt: now,
          updatedAt: now,
        });
        next.tasks!.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      }
      continue;
    }

    const taskMatch = item.url.match(/^\/api\/tasks\/([^/]+)$/);
    if (item.method === 'PATCH' && taskMatch) {
      const id = decodeURIComponent(taskMatch[1]);
      next.tasks = next.tasks!.map((t) =>
        t.id === id
          ? {
              ...t,
              status: (body.status as SalesTask['status']) || t.status,
              reminderNotified:
                typeof body.reminderNotified === 'boolean'
                  ? body.reminderNotified
                  : t.reminderNotified,
              updatedAt: now,
            }
          : t
      );
      continue;
    }

    if (item.method === 'POST' && item.url === '/api/messages') {
      const id = String(body.id || item.tempId || `tmp_msg_${item.id}`);
      if (!next.messages!.some((m) => m.id === id)) {
        next.messages!.push({
          id,
          channelId: String(body.channelId || 'general'),
          recipientId: String(body.recipientId || 'all'),
          senderId: profile.uid,
          senderName: profile.displayName,
          senderRole: profile.role,
          content: String(body.content || ''),
          createdAt: now,
        });
      }
      continue;
    }

    if (item.method === 'POST' && item.url === '/api/notifications') {
      const id = item.tempId || `tmp_ntf_${item.id}`;
      if (!next.notifications!.some((n) => n.id === id)) {
        next.notifications!.unshift({
          id,
          recipientId: String(body.recipientId || profile.uid),
          senderId: profile.uid,
          senderName: profile.displayName,
          category: (body.category as PushNotification['category']) || 'alerte_urgente',
          title: String(body.title || ''),
          body: String(body.body || ''),
          isRead: false,
          createdAt: now,
        });
      }
      continue;
    }

    const notifReadMatch = item.url.match(/^\/api\/notifications\/([^/]+)\/read$/);
    if (item.method === 'PATCH' && notifReadMatch) {
      const id = decodeURIComponent(notifReadMatch[1]);
      next.notifications = next.notifications!.map((n) =>
        n.id === id ? { ...n, isRead: true } : n
      );
      continue;
    }

    if (item.method === 'PATCH' && item.url === '/api/profile/layout') {
      if (Array.isArray(body.dashboardLayout) && next.profile) {
        next.profile = {
          ...next.profile,
          dashboardLayout: body.dashboardLayout as DashboardWidgetId[],
        };
      }
      continue;
    }

    if (item.method === 'PUT' && item.url === '/api/admin/schedule') {
      next.scheduleConfig = {
        enabled: Boolean(body.enabled),
        dayOfWeek:
          (body.dayOfWeek as WeeklyScheduleConfig['dayOfWeek']) || 'vendredi',
        hour: String(body.hour || '18:00'),
        recipientEmails: Array.isArray(body.recipientEmails)
          ? (body.recipientEmails as string[])
          : [],
        updatedBy: profile.uid,
        updatedAt: now,
      };
    }
  }

  return next;
}
