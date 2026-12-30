// Validation constants synchronized verbatim with firebase-blueprint.json & firestore.rules
export const FIELD_LIMITS = {
  id: 128,
  displayName: 120,
  region: 100,
  email: 254,
  phone: 40,
  clientCode: 60,
  companyName: 160,
  contactName: 120,
  clientContact: 120,
  articleName: 200,
  orderReference: 80,
  articlesSummary: 500,
  requestedItems: 1000,
  paymentNote: 200,
  sector: 100,
  city: 100,
  address: 240,
  opportunityTitle: 180,
  prospectingDate: 20,
  prospectingTime: 10,
  prospectingLocation: 240,
  notes: 2000,
  summary: 3000,
  nextAction: 400,
  taskTitle: 200,
  chatContent: 2000,
  notifTitle: 160,
  notifBody: 600,
  reportTitle: 180,
  periodLabel: 100,
  summaryMarkdown: 15000,
  maxAmountFCFA: 10000000000,
} as const;

const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, FIELD_LIMITS.id);
  return cleaned && ID_PATTERN.test(cleaned) ? cleaned : `id_${Date.now()}`;
}

export function generateDocId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 14);
  return sanitizeId(`${prefix}_${Date.now()}_${randomPart}`);
}

export function clampText(val: string | undefined | null, maxLen: number): string {
  if (!val) return '';
  return val.trim().slice(0, maxLen);
}

export function clampNumber(
  val: unknown,
  min = 0,
  max: number = FIELD_LIMITS.maxAmountFCFA
): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.round(Math.min(max, Math.max(min, n)));
}

export function toDateFromFirestore(ts: unknown): Date {
  if (!ts) return new Date();
  if (ts instanceof Date) return ts;
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'toDate' in ts &&
    typeof (ts as { toDate: () => Date }).toDate === 'function'
  ) {
    return (ts as { toDate: () => Date }).toDate();
  }
  if (typeof ts === 'string' || typeof ts === 'number') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }
  return new Date();
}

export function formatCurrencyFCFA(amount: number): string {
  const rounded = Math.round(Number(amount) || 0);
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(rounded)} FCFA`;
}
