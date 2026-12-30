export type UserRole = 'admin' | 'commercial';
export type UserStatus = 'active' | 'pending' | 'suspended';
export type InviteStatus = 'pending_activation' | 'activated' | 'suspended';

export type OpportunityStage =
  | 'prospection'
  | 'qualification'
  | 'proposition'
  | 'negociation'
  | 'gagne'
  | 'perdu';

export type ProspectingStatus = 'planifiee' | 'effectuee' | 'convertie' | 'annulee';
export type DeliveryStatus = 'en_preparation' | 'en_cours' | 'livree';
export type VisitType = 'visite_terrain' | 'appel' | 'visioconference' | 'salon';
export type SentimentType = 'positif' | 'neutre' | 'risque';
export type TaskType = 'rendez_vous' | 'relance' | 'proposition' | 'interne';
export type TaskPriority = 'normale' | 'haute' | 'urgente';
export type TaskStatus = 'a_faire' | 'en_cours' | 'terminee';
export type NotificationCategory = 'alerte_urgente' | 'rappel_rdv' | 'nouveau_message' | 'objectif';

export type DashboardWidgetId =
  | 'quota_mensuel'
  | 'performance_hebdo'
  | 'opportunites_actives'
  | 'taches_rdv'
  | 'comptes_rendus'
  | 'alertes_recentes';

export const DEFAULT_USER_WIDGETS: DashboardWidgetId[] = [
  'quota_mensuel',
  'performance_hebdo',
  'opportunites_actives',
  'taches_rdv',
  'comptes_rendus',
  'alertes_recentes',
];

export const WIDGET_LABELS: Record<DashboardWidgetId, string> = {
  quota_mensuel: 'Objectifs mensuels & Encaissements (FCFA)',
  performance_hebdo: 'Performance hebdomadaire (Graphique FCFA)',
  opportunites_actives: 'Commandes clients & Achats directs récents',
  taches_rdv: 'Tâches & Prospections planifiées',
  comptes_rendus: 'Derniers comptes-rendus terrain',
  alertes_recentes: 'Alertes & Rappels push',
};

export interface UserProfile {
  uid: string;
  displayName: string;
  email?: string;
  phone?: string;
  role: UserRole;
  status: UserStatus;
  monthlyQuota: number;
  region?: string;
  inviteId?: string;
  twoFactorEnabled: boolean;
  dashboardLayout?: DashboardWidgetId[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  phone?: string;
  managerEmail?: string;
  updatedAt?: unknown;
}

export interface CommercialInvite {
  id: string;
  email: string;
  displayName: string;
  phone?: string;
  region?: string;
  role: UserRole;
  monthlyQuota: number;
  status: InviteStatus;
  createdBy: string;
  activatedUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClientRecord {
  id: string;
  clientCode?: string;
  companyName: string;
  contactName: string;
  contactEmail?: string;
  contactPhone?: string;
  sector?: string;
  city?: string;
  address?: string;
  status: 'prospect' | 'active' | 'inactive';
  ownerId: string;
  ownerName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderPayment {
  amount: number;
  date: string;
  note?: string;
}

export interface ClientOrder {
  id: string;
  clientId: string;
  clientName: string;
  orderReference: string;
  articlesSummary: string;
  totalAmount: number;
  orderDate: string;
  payments: OrderPayment[];
  paidAmount: number;
  remainingAmount: number;
  ownerId: string;
  ownerName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProspectingEntry {
  id: string;
  companyName: string;
  contactName: string;
  contactPhone: string;
  contactEmail?: string;
  prospectingDate: string;
  prospectingTime: string;
  prospectingLocation: string;
  requestedItems: string;
  estimatedAmount?: number;
  status: ProspectingStatus;
  notes?: string;
  ownerId: string;
  ownerName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DirectPurchase {
  id: string;
  clientName: string;
  clientContact: string;
  articleName: string;
  amount: number;
  orderDate: string;
  deliveryDate: string;
  deliveryStatus: DeliveryStatus;
  ownerId: string;
  ownerName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Opportunity {
  id: string;
  title: string;
  clientName: string;
  companyName: string;
  contactEmail?: string;
  contactPhone?: string;
  amount: number;
  stage: OpportunityStage;
  probability: number;
  prospectingDate: string;
  prospectingTime: string;
  prospectingLocation: string;
  notes?: string;
  ownerId: string;
  ownerName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FieldReport {
  id: string;
  opportunityId?: string;
  clientName: string;
  companyName: string;
  visitType: VisitType;
  location?: string;
  summary: string;
  nextAction?: string;
  sentiment: SentimentType;
  ownerId: string;
  ownerName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalesTask {
  id: string;
  title: string;
  clientName?: string;
  dueDate: string;
  dueTime?: string;
  location?: string;
  type: TaskType;
  priority: TaskPriority;
  status: TaskStatus;
  reminderNotified: boolean;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatMessage {
  id: string;
  channelId: string;
  recipientId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  content: string;
  createdAt?: unknown;
}

export interface PushNotification {
  id: string;
  recipientId: string;
  senderId: string;
  senderName: string;
  category: NotificationCategory;
  title: string;
  body: string;
  isRead: boolean;
  createdAt?: unknown;
}

export interface WeeklyReportLog {
  id: string;
  title: string;
  periodType?: 'semaine' | 'mois';
  periodLabel: string;
  summaryMarkdown: string;
  totalRevenue: number;
  totalOpportunities: number;
  activeRepsCount: number;
  dispatchStatus: 'genere' | 'envoye_email' | 'telecharge';
  recipientEmails?: string[];
  generatedBy: string;
  createdAt?: unknown;
}

export interface WeeklyScheduleConfig {
  enabled: boolean;
  dayOfWeek: 'vendredi' | 'samedi' | 'dimanche' | 'lundi';
  hour: string;
  recipientEmails: string[];
  updatedBy: string;
  updatedAt?: unknown;
}

export const STAGE_CONFIG: Record<
  OpportunityStage,
  { label: string; probability: number; tone: string }
> = {
  prospection: { label: 'Prospection', probability: 20, tone: 'text-slate-600' },
  qualification: { label: 'Qualification', probability: 40, tone: 'text-blue-600' },
  proposition: { label: 'Proposition', probability: 65, tone: 'text-indigo-600' },
  negociation: { label: 'Négociation', probability: 85, tone: 'text-amber-600' },
  gagne: { label: 'Gagné', probability: 100, tone: 'text-emerald-600' },
  perdu: { label: 'Perdu', probability: 0, tone: 'text-red-600' },
};

export const PROSPECTING_STATUS_LABELS: Record<
  ProspectingStatus,
  { label: string; tone: string }
> = {
  planifiee: { label: 'Planifiée', tone: 'text-blue-600' },
  effectuee: { label: 'Effectuée', tone: 'text-slate-700' },
  convertie: { label: 'Convertie', tone: 'text-emerald-600' },
  annulee: { label: 'Annulée', tone: 'text-red-600' },
};

export const DELIVERY_STATUS_LABELS: Record<
  DeliveryStatus,
  { label: string; tone: string }
> = {
  en_preparation: { label: 'En préparation', tone: 'text-amber-600' },
  en_cours: { label: 'En livraison', tone: 'text-blue-600' },
  livree: { label: 'Livrée', tone: 'text-emerald-600' },
};

export const VISIT_TYPE_LABELS: Record<VisitType, string> = {
  visite_terrain: 'Visite terrain',
  appel: 'Appel téléphonique',
  visioconference: 'Visioconférence',
  salon: 'Salon / Événement',
};

export const SENTIMENT_LABELS: Record<SentimentType, { label: string; color: string }> = {
  positif: { label: 'Favorable', color: 'text-emerald-600' },
  neutre: { label: 'Neutre', color: 'text-slate-600' },
  risque: { label: 'À surveiller', color: 'text-red-600' },
};
