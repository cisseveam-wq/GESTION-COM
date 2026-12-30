-- ============================================================================
-- Taj-Gestion — Schéma complet Supabase (PostgreSQL)
-- Exécutez ce script une seule fois dans : Supabase → SQL Editor → New query
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.admin_auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  login TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  claimed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.admin_accounts (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.commercial_accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  phone TEXT DEFAULT '',
  region TEXT DEFAULT 'Zone Nationale',
  monthly_quota BIGINT NOT NULL DEFAULT 5000000,
  role TEXT NOT NULL DEFAULT 'commercial',
  status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.clients (
  id TEXT PRIMARY KEY,
  client_code TEXT DEFAULT '',
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_email TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  sector TEXT DEFAULT '',
  city TEXT DEFAULT '',
  address TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  owner_id TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.client_orders (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  client_name TEXT NOT NULL,
  order_reference TEXT NOT NULL,
  articles_summary TEXT NOT NULL,
  total_amount BIGINT NOT NULL,
  order_date TEXT NOT NULL,
  payments_json TEXT NOT NULL DEFAULT '[]',
  paid_amount BIGINT NOT NULL DEFAULT 0,
  remaining_amount BIGINT NOT NULL DEFAULT 0,
  owner_id TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.prospectings (
  id TEXT PRIMARY KEY,
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  contact_email TEXT DEFAULT '',
  prospecting_date TEXT NOT NULL,
  prospecting_time TEXT NOT NULL,
  prospecting_location TEXT NOT NULL,
  requested_items TEXT NOT NULL,
  estimated_amount BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'planifiee',
  notes TEXT DEFAULT '',
  owner_id TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.direct_purchases (
  id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  client_contact TEXT NOT NULL,
  article_name TEXT NOT NULL,
  amount BIGINT NOT NULL,
  order_date TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'en_preparation',
  owner_id TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.field_reports (
  id TEXT PRIMARY KEY,
  opportunity_id TEXT DEFAULT '',
  client_name TEXT NOT NULL,
  company_name TEXT NOT NULL,
  visit_type TEXT NOT NULL,
  location TEXT DEFAULT '',
  summary TEXT NOT NULL,
  next_action TEXT DEFAULT '',
  sentiment TEXT NOT NULL DEFAULT 'positif',
  owner_id TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  client_name TEXT DEFAULT '',
  due_date TEXT NOT NULL,
  due_time TEXT DEFAULT '',
  location TEXT DEFAULT '',
  type TEXT NOT NULL DEFAULT 'rendez_vous',
  priority TEXT NOT NULL DEFAULT 'haute',
  status TEXT NOT NULL DEFAULT 'a_faire',
  reminder_notified INTEGER NOT NULL DEFAULT 0,
  owner_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.chat_messages (
  id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id TEXT PRIMARY KEY,
  recipient_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.weekly_reports (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  period_type TEXT NOT NULL DEFAULT 'semaine',
  period_label TEXT NOT NULL,
  summary_markdown TEXT NOT NULL,
  total_revenue BIGINT NOT NULL DEFAULT 0,
  total_opportunities INTEGER NOT NULL DEFAULT 0,
  active_reps_count INTEGER NOT NULL DEFAULT 0,
  dispatch_status TEXT NOT NULL DEFAULT 'genere',
  recipient_emails_json TEXT NOT NULL DEFAULT '[]',
  generated_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Index de performance
CREATE INDEX IF NOT EXISTS idx_clients_owner ON public.clients(owner_id);
CREATE INDEX IF NOT EXISTS idx_orders_owner ON public.client_orders(owner_id);
CREATE INDEX IF NOT EXISTS idx_prospectings_owner ON public.prospectings(owner_id);
CREATE INDEX IF NOT EXISTS idx_purchases_owner ON public.direct_purchases(owner_id);
CREATE INDEX IF NOT EXISTS idx_reports_owner ON public.field_reports(owner_id);
CREATE INDEX IF NOT EXISTS idx_tasks_owner ON public.tasks(owner_id);
CREATE INDEX IF NOT EXISTS idx_messages_channel ON public.chat_messages(channel_id);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON public.notifications(recipient_id);
CREATE INDEX IF NOT EXISTS idx_admin_accounts_status ON public.admin_accounts(status);

-- Sécurité : activer RLS sur toutes les tables (accès réservé à la clé secrète serveur)
ALTER TABLE public.admin_auth ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prospectings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.direct_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.weekly_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- Recharger le cache PostgREST immédiatement
NOTIFY pgrst, 'reload schema';
