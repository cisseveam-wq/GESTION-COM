import React, { useMemo, useState } from 'react';
import {
  Bot,
  CalendarClock,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Send,
  Shield,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  clearGmailAccessToken,
  connectGmailAccount,
  getConnectedGmailEmail,
  getGmailAccessToken,
} from '../lib/firebase';
import { apiFetch, getAuthToken, resolveApiUrl } from '../lib/apiClient';
import {
  ClientOrder,
  ClientRecord,
  CommercialInvite,
  DirectPurchase,
  FieldReport,
  Opportunity,
  ProspectingEntry,
  SalesTask,
  UserProfile,
  UserRole,
  UserStatus,
  WeeklyReportLog,
  WeeklyScheduleConfig,
} from '../types';
import {
  buildMonthlySalesSeries,
  buildWeeklySeries,
  computeRegionalSalesBreakdown,
  computeRepSummaries,
} from '../lib/analytics';
import {
  GeoDistributionRechartsCard,
  MonthlySalesRechartsCard,
  RepComparisonRechartsCard,
} from './SalesCharts';
import { AdminClientsActivitiesByRep } from './AdminClientsActivitiesByRep';
import { AdminAccountsPanel } from './AdminAccountsPanel';
import {
  clampNumber,
  clampText,
  FIELD_LIMITS,
  formatCurrencyFCFA,
  generateDocId,
  toDateFromFirestore,
} from '../lib/validation';



interface AdminCockpitViewProps {
  profile: UserProfile;
  users: UserProfile[];
  clients?: ClientRecord[];
  invites?: CommercialInvite[];
  opportunities: Opportunity[];
  clientOrders: ClientOrder[];
  directPurchases: DirectPurchase[];
  prospectings: ProspectingEntry[];
  fieldReports: FieldReport[];
  tasks: SalesTask[];
  weeklyReports: WeeklyReportLog[];
  scheduleConfig: WeeklyScheduleConfig | null;
  storageMode?: 'firestore' | 'backend';
  onRefresh?: () => Promise<void>;
  onBroadcastUrgentAlert: (recipientId: string, title: string, body: string) => void;
}

type AdminWidgetKey =
  | 'comptes_admins'
  | 'creation_commerciaux'
  | 'equipe_kpi'
  | 'clients_activites'
  | 'agent_ia'
  | 'auto_email'
  | 'alertes_urgentes'
  | 'gestion_acces';

const ADMIN_WIDGET_LABELS: Record<AdminWidgetKey, string> = {
  comptes_admins: 'Comptes Administrateurs (validation mail)',
  creation_commerciaux: 'Création des comptes commerciaux',
  equipe_kpi: 'Performance consolidée par commercial (FCFA)',
  clients_activites: 'Clients & Activités par commercial',
  agent_ia: 'Agent IA (Rapports semaine / mois & PDF)',
  auto_email: 'Rapports automatisés fin de semaine',
  alertes_urgentes: 'Diffusion d’alertes push urgentes',
  gestion_acces: 'Gestion des accès & quotas FCFA',
};

function getPeriodRange(periodType: 'semaine' | 'mois', ref?: string) {
  if (periodType === 'mois') {
    const base = ref && /^\d{4}-\d{2}/.test(ref) ? ref.slice(0, 7) : new Date().toISOString().slice(0, 7);
    const [yr, mo] = base.split('-').map(Number);
    const start = new Date(yr, mo - 1, 1);
    const end = new Date(yr, mo, 0);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    const monthNames = [
      'Janvier',
      'Février',
      'Mars',
      'Avril',
      'Mai',
      'Juin',
      'Juillet',
      'Août',
      'Septembre',
      'Octobre',
      'Novembre',
      'Décembre',
    ];
    return {
      startDate: fmt(start),
      endDate: fmt(end),
      periodLabel: `${monthNames[mo - 1] || base} ${yr}`,
    };
  }

  const d = ref ? new Date(`${ref.slice(0, 10)}T12:00:00`) : new Date();
  const safeD = Number.isNaN(d.getTime()) ? new Date() : d;
  const day = safeD.getDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  const monday = new Date(safeD.getFullYear(), safeD.getMonth(), safeD.getDate() + diffToMon);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  const fmt = (dt: Date) => dt.toISOString().slice(0, 10);
  const short = (dt: Date) =>
    dt.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
  return {
    startDate: fmt(monday),
    endDate: fmt(sunday),
    periodLabel: `Semaine du ${short(monday)} au ${short(sunday)}`,
  };
}

export const AdminCockpitView: React.FC<AdminCockpitViewProps> = ({
  profile,
  users,
  clients = [],
  invites = [],
  opportunities,
  clientOrders,
  directPurchases,
  prospectings,
  fieldReports,
  tasks,
  weeklyReports,
  scheduleConfig,
  onRefresh,
  onBroadcastUrgentAlert,
}) => {
  const [visibleWidgets, setVisibleWidgets] = useState<AdminWidgetKey[]>([
    'comptes_admins',
    'creation_commerciaux',
    'equipe_kpi',
    'clients_activites',
    'agent_ia',
    'auto_email',
    'alertes_urgentes',
    'gestion_acces',
  ]);
  const [showCustomize, setShowCustomize] = useState(false);
  const [selectedRepDetailId, setSelectedRepDetailId] = useState<string>('all');

  const commercialAccounts = useMemo(
    () => users.filter((u) => u.uid !== profile.uid || u.role === 'commercial'),
    [users, profile.uid]
  );

  // Create commercial account form (login by unique name + admin-created password)
  const [cDisplayName, setCDisplayName] = useState('');
  const [cPassword, setCPassword] = useState('');
  const [showCPassword, setShowCPassword] = useState(false);
  const [cEmail, setCEmail] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cRegion, setCRegion] = useState('');
  const [cQuota, setCQuota] = useState('5000000');
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [accountMessage, setAccountMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Admin password reset modal for commercial accounts (online-only for security)
  const [passwordModalUser, setPasswordModalUser] = useState<UserProfile | null>(null);
  const [newPassValue, setNewPassValue] = useState('');
  const [confirmPassValue, setConfirmPassValue] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Urgent alert form
  const [alertTarget, setAlertTarget] = useState<'all' | string>('all');
  const [alertTitle, setAlertTitle] = useState('');
  const [alertBody, setAlertBody] = useState('');
  const [sendingAlert, setSendingAlert] = useState(false);
  const [alertFeedback, setAlertFeedback] = useState<string | null>(null);

  // AI Agent (Weekly / Monthly across all commercial accounts)
  const [reportPeriodType, setReportPeriodType] = useState<'semaine' | 'mois'>('semaine');
  const [reportWeekDate, setReportWeekDate] = useState(new Date().toISOString().slice(0, 10));
  const [reportMonthRef, setReportMonthRef] = useState(new Date().toISOString().slice(0, 7));
  const [reportCommercialUid, setReportCommercialUid] = useState<string>('all');
  const [aiMarkdown, setAiMarkdown] = useState('');
  const [aiPeriodLabel, setAiPeriodLabel] = useState('');
  const [lastSnapshot, setLastSnapshot] = useState<Record<string, unknown> | null>(null);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [agentMessage, setAgentMessage] = useState<string | null>(null);

  // Weekly email schedule settings
  const [schedEnabled, setSchedEnabled] = useState(scheduleConfig?.enabled ?? true);
  const [schedDay, setSchedDay] = useState<'vendredi' | 'samedi' | 'dimanche' | 'lundi'>(
    scheduleConfig?.dayOfWeek ?? 'vendredi'
  );
  const [schedHour, setSchedHour] = useState(scheduleConfig?.hour ?? '18:00');
  const [schedEmailsText, setSchedEmailsText] = useState(
    (scheduleConfig?.recipientEmails || []).join(', ')
  );
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Gmail OAuth connection & send confirmation modal state
  const [gmailConnectedEmail, setGmailConnectedEmail] = useState<string | null>(() =>
    getConnectedGmailEmail()
  );
  const [connectingGmail, setConnectingGmail] = useState(false);
  const [pendingEmailConfirm, setPendingEmailConfirm] = useState<{
    recipients: string[];
    periodLabel: string;
  } | null>(null);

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
    [
      users,
      opportunities,
      fieldReports,
      tasks,
      clientOrders,
      directPurchases,
      prospectings,
    ]
  );

  const monthlySales6 = useMemo(
    () => buildMonthlySalesSeries(clientOrders, directPurchases, opportunities, 6),
    [clientOrders, directPurchases, opportunities]
  );

  const monthlySales12 = useMemo(
    () => buildMonthlySalesSeries(clientOrders, directPurchases, opportunities, 12),
    [clientOrders, directPurchases, opportunities]
  );

  const geoZones = useMemo(
    () =>
      computeRegionalSalesBreakdown(
        users,
        clientOrders,
        directPurchases,
        opportunities,
        clients
      ),
    [users, clientOrders, directPurchases, opportunities, clients]
  );

  const activePeriodRef = reportPeriodType === 'mois' ? reportMonthRef : reportWeekDate;

  async function getApiAuthToken(): Promise<string> {
    const token = getAuthToken();
    if (!token) {
      throw new Error('Session administrateur requise pour cette action.');
    }
    return token;
  }

  function buildFirestorePeriodSnapshot(customSummary?: string) {
    const { startDate, endDate, periodLabel } = getPeriodRange(
      reportPeriodType,
      activePeriodRef
    );
    const inPeriod = (dateStr?: string, createdAt?: unknown) => {
      const candidate =
        dateStr && dateStr.length >= 10
          ? dateStr.slice(0, 10)
          : toDateFromFirestore(createdAt).toISOString().slice(0, 10);
      return candidate >= startDate && candidate <= endDate;
    };

    const allEligibleUsers = users.filter((u) => u.status === 'active' || u.role === 'commercial');
    const targetUsers =
      reportCommercialUid === 'all'
        ? allEligibleUsers
        : users.filter((u) => u.uid === reportCommercialUid);

    const scopedOrders = clientOrders.filter((o) => inPeriod(o.orderDate, o.createdAt));
    const scopedPurchases = directPurchases.filter((p) => inPeriod(p.orderDate, p.createdAt));
    const scopedProspectings = prospectings.filter((p) =>
      inPeriod(p.prospectingDate, p.createdAt)
    );
    const scopedReports = fieldReports.filter((r) => inPeriod(undefined, r.createdAt));
    const scopedTasks = tasks.filter((t) => inPeriod(t.dueDate, t.createdAt));

    const reps = targetUsers.map((u) => {
      const uOrders = scopedOrders.filter((o) => o.ownerId === u.uid);
      const uPurchases = scopedPurchases.filter((p) => p.ownerId === u.uid);
      const uProspectings = scopedProspectings.filter((p) => p.ownerId === u.uid);
      const uReports = scopedReports.filter((r) => r.ownerId === u.uid);
      const uTasks = scopedTasks.filter((t) => t.ownerId === u.uid);

      const ordersTotal = uOrders.reduce((s, o) => s + o.totalAmount, 0);
      const ordersPaid = uOrders.reduce((s, o) => s + o.paidAmount, 0);
      const ordersRemaining = uOrders.reduce((s, o) => s + o.remainingAmount, 0);
      const purchasesTotal = uPurchases.reduce((s, p) => s + p.amount, 0);
      const prospectingEst = uProspectings.reduce((s, p) => s + (p.estimatedAmount || 0), 0);

      return {
        uid: u.uid,
        displayName: u.displayName,
        email: u.email || '',
        region: u.region || 'Zone Nationale',
        monthlyQuota: u.monthlyQuota || 5000000,
        closedRevenue: ordersTotal + purchasesTotal,
        collectedRevenue: ordersPaid + purchasesTotal,
        remainingReceivable: ordersRemaining,
        pipelineRevenue: prospectingEst,
        opportunitiesCount: uOrders.length + uPurchases.length + uProspectings.length,
        ordersCount: uOrders.length,
        directPurchasesCount: uPurchases.length,
        prospectingsCount: uProspectings.length,
        reportsCount: uReports.length,
        tasksCompleted: uTasks.filter((t) => t.status === 'terminee').length,
        tasksPending: uTasks.filter((t) => t.status !== 'terminee').length,
        prospectingsDetails: uProspectings.slice(0, 12).map((p) => ({
          company: p.companyName,
          contact: p.contactName,
          date: p.prospectingDate,
          location: p.prospectingLocation,
          requestedItems: p.requestedItems,
          status: p.status,
        })),
        ordersDetails: uOrders.slice(0, 12).map((o) => ({
          ref: o.orderReference,
          client: o.clientName,
          total: o.totalAmount,
          paid: o.paidAmount,
          remaining: o.remainingAmount,
          date: o.orderDate,
        })),
      };
    });

    const filteredOrders =
      reportCommercialUid === 'all'
        ? scopedOrders
        : scopedOrders.filter((o) => o.ownerId === reportCommercialUid);
    const filteredPurchases =
      reportCommercialUid === 'all'
        ? scopedPurchases
        : scopedPurchases.filter((p) => p.ownerId === reportCommercialUid);
    const filteredProspectings =
      reportCommercialUid === 'all'
        ? scopedProspectings
        : scopedProspectings.filter((p) => p.ownerId === reportCommercialUid);
    const filteredReports =
      reportCommercialUid === 'all'
        ? scopedReports
        : scopedReports.filter((r) => r.ownerId === reportCommercialUid);

    const weeklySeries = buildWeeklySeries(
      opportunities,
      filteredReports,
      reportPeriodType === 'mois' ? 6 : 4,
      filteredOrders,
      filteredPurchases,
      filteredProspectings
    ).map((pt) => ({
      label: pt.label,
      revenue: pt.revenue,
      opportunities: pt.opportunities,
      reports: pt.reports,
    }));

    const stageBreakdown = [
      {
        stage: 'Commandes clients encaissées',
        count: filteredOrders.length,
        amount: filteredOrders.reduce((s, o) => s + o.paidAmount, 0),
      },
      {
        stage: 'Soldes restants à recouvrer',
        count: filteredOrders.filter((o) => o.remainingAmount > 0).length,
        amount: filteredOrders.reduce((s, o) => s + o.remainingAmount, 0),
      },
      {
        stage: 'Achats directs',
        count: filteredPurchases.length,
        amount: filteredPurchases.reduce((s, p) => s + p.amount, 0),
      },
      {
        stage: 'Prospections estimées',
        count: filteredProspectings.length,
        amount: filteredProspectings.reduce((s, p) => s + (p.estimatedAmount || 0), 0),
      },
    ];

    const recentFieldNotes = filteredReports.slice(0, 10).map((r) => ({
      rep: r.ownerName,
      company: r.companyName,
      sentiment: r.sentiment,
      summary: r.summary,
    }));

    return {
      periodType: reportPeriodType,
      periodLabel,
      startDate,
      endDate,
      generatedByName: profile.displayName,
      reps,
      weeklySeries,
      stageBreakdown,
      recentFieldNotes,
      ...(customSummary ? { aiSummary: customSummary } : {}),
    };
  }

  async function handleCreateCommercialAccount(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = clampText(cDisplayName, FIELD_LIMITS.displayName);
    const normalizedEmail = clampText(cEmail, FIELD_LIMITS.email).toLowerCase();

    if (!cleanName) {
      setAccountMessage({
        type: 'error',
        text: 'Veuillez saisir le nom complet du commercial (identifiant de connexion).',
      });
      return;
    }
    if (normalizedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setAccountMessage({
        type: 'error',
        text: 'Veuillez saisir une adresse email valide ou laisser le champ vide.',
      });
      return;
    }
    if (cPassword.length < 6 || cPassword.length > 128) {
      setAccountMessage({
        type: 'error',
        text: 'Le mot de passe du commercial doit contenir au moins 6 caractères.',
      });
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setAccountMessage({
        type: 'error',
        text: 'Connexion internet requise pour créer un compte commercial.',
      });
      return;
    }

    setCreatingAccount(true);
    setAccountMessage(null);
    const quotaNum = clampNumber(cQuota, 0, FIELD_LIMITS.maxAmountFCFA);
    const cleanPhone = clampText(cPhone, FIELD_LIMITS.phone);
    const cleanRegion = clampText(cRegion, FIELD_LIMITS.region) || 'Zone Nationale';

    try {
      await apiFetch('/api/admin/commercials', {
        method: 'POST',
        body: JSON.stringify({
          displayName: cleanName,
          password: cPassword,
          email: normalizedEmail,
          phone: cleanPhone,
          region: cleanRegion,
          monthlyQuota: quotaNum,
        }),
      });
      await onRefresh?.();
      setCDisplayName('');
      setCPassword('');
      setCEmail('');
      setCPhone('');
      setCRegion('');
      setCQuota('5000000');
      setAccountMessage({
        type: 'success',
        text: `Compte commercial créé pour « ${cleanName} ». Il peut se connecter avec son nom et le mot de passe défini.`,
      });
    } catch (err) {
      setAccountMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la création du compte.',
      });
    } finally {
      setCreatingAccount(false);
    }
  }

  async function handleUpdateUser(
    targetUser: UserProfile,
    updates: {
      role?: UserRole;
      status?: UserStatus;
      monthlyQuota?: number;
    }
  ) {
    try {
      await apiFetch(`/api/admin/commercials/${encodeURIComponent(targetUser.uid)}`, {
        method: 'PATCH',
        body: JSON.stringify(updates),
      });
      await onRefresh?.();
      setAccountMessage({
        type: 'success',
        text: `Profil mis à jour pour ${targetUser.displayName}.`,
      });
    } catch (err) {
      setAccountMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la mise à jour.',
      });
    }
  }

  async function handleDeleteBackendCommercial(targetUser: UserProfile) {
    try {
      await apiFetch(`/api/admin/commercials/${encodeURIComponent(targetUser.uid)}`, {
        method: 'DELETE',
      });
      await onRefresh?.();
      setAccountMessage({
        type: 'success',
        text: `Compte commercial ${targetUser.displayName} supprimé.`,
      });
    } catch (err) {
      setAccountMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Erreur lors de la suppression.',
      });
    }
  }

  function handleOpenPasswordModal(targetUser: UserProfile) {
    setPasswordModalUser(targetUser);
    setNewPassValue('');
    setConfirmPassValue('');
    setShowNewPass(false);
    setPasswordError(null);
  }

  async function handleSubmitPasswordChange(e: React.FormEvent) {
    e.preventDefault();
    if (!passwordModalUser) return;
    setPasswordError(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setPasswordError('Connexion internet requise pour modifier un mot de passe.');
      return;
    }
    if (newPassValue.length < 6 || newPassValue.length > 128) {
      setPasswordError('Le mot de passe doit contenir entre 6 et 128 caractères.');
      return;
    }
    if (newPassValue !== confirmPassValue) {
      setPasswordError('Les deux mots de passe ne correspondent pas.');
      return;
    }

    setSavingPassword(true);
    try {
      await apiFetch(`/api/admin/commercials/${encodeURIComponent(passwordModalUser.uid)}`, {
        method: 'PATCH',
        body: JSON.stringify({ newPassword: newPassValue }),
      });
      const updatedName = passwordModalUser.displayName;
      setPasswordModalUser(null);
      setNewPassValue('');
      setConfirmPassValue('');
      setAccountMessage({
        type: 'success',
        text: `Mot de passe modifié avec succès pour ${updatedName}.`,
      });
    } catch (err) {
      setPasswordError(
        err instanceof Error ? err.message : 'Erreur lors de la modification du mot de passe.'
      );
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleSendUrgentAlert(e: React.FormEvent) {
    e.preventDefault();
    if (!alertTitle.trim() || !alertBody.trim()) return;
    setSendingAlert(true);
    setAlertFeedback(null);
    const title = clampText(alertTitle, FIELD_LIMITS.notifTitle);
    const body = clampText(alertBody, FIELD_LIMITS.notifBody);

    try {
      await apiFetch('/api/notifications', {
        method: 'POST',
        body: JSON.stringify({
          recipientId: alertTarget,
          category: 'alerte_urgente',
          title,
          body,
        }),
        queueOffline: true,
        offlineLabel: `Alerte urgente : ${title}`,
        tempEntity: 'notifications',
      });
      await onRefresh?.();
      onBroadcastUrgentAlert(alertTarget, title, body);
      setAlertTitle('');
      setAlertBody('');
      setAlertFeedback('Alerte urgente enregistrée et diffusée.');
    } catch (err) {
      setAlertFeedback(err instanceof Error ? err.message : 'Erreur lors de la diffusion.');
    } finally {
      setSendingAlert(false);
    }
  }

  async function handleRunAiAgent() {
    setGeneratingAi(true);
    setAgentMessage(null);
    try {
      const token = await getApiAuthToken();
      const snapshotPayload = buildFirestorePeriodSnapshot();
      const res = await fetch(resolveApiUrl('/api/gemini/report'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          periodType: reportPeriodType,
          periodRef: activePeriodRef,
          commercialUid: reportCommercialUid,
          snapshot: snapshotPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erreur lors de la génération IA.');
      }

      await onRefresh?.();
      setAiMarkdown(data.reportMarkdown);
      setAiPeriodLabel(snapshotPayload.periodLabel);
      setLastSnapshot(data.snapshot || { ...snapshotPayload, aiSummary: data.reportMarkdown });
      setAgentMessage(
        `Rapport ${reportPeriodType === 'mois' ? 'mensuel' : 'hebdomadaire'} (${snapshotPayload.periodLabel}) généré avec succès.`
      );
    } catch (err) {
      setAgentMessage(err instanceof Error ? err.message : 'Erreur Agent IA.');
    } finally {
      setGeneratingAi(false);
    }
  }

  async function handleDownloadPdf(customSummary?: string) {
    setDownloadingPdf(true);
    setAgentMessage(null);
    try {
      const token = await getApiAuthToken();
      const payload =
        lastSnapshot && !customSummary
          ? lastSnapshot
          : buildFirestorePeriodSnapshot(
              customSummary || aiMarkdown || weeklyReports[0]?.summaryMarkdown || ''
            );

      const res = await fetch(resolveApiUrl('/api/reports/weekly-pdf'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Échec export PDF.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Suivi-Commerciaux-${reportPeriodType === 'mois' ? 'Mensuel' : 'Hebdo'}-${activePeriodRef}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setAgentMessage('Export PDF avec graphiques FCFA téléchargé.');
    } catch (err) {
      setAgentMessage(err instanceof Error ? err.message : 'Erreur export PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  }

  async function handleSaveScheduleAndSync(e: React.FormEvent) {
    e.preventDefault();
    setSavingSchedule(true);
    setAgentMessage(null);
    const recipients = schedEmailsText
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
      .slice(0, 20);

    try {
      await apiFetch('/api/admin/schedule', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: schedEnabled,
          dayOfWeek: schedDay,
          hour: clampText(schedHour, 10) || '18:00',
          recipientEmails: recipients,
        }),
      });
      const token = await getApiAuthToken();
      await fetch(resolveApiUrl('/api/reports/schedule-sync'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          enabled: schedEnabled,
          recipientEmails: recipients,
          snapshot: lastSnapshot || buildFirestorePeriodSnapshot(aiMarkdown),
        }),
      });
      await onRefresh?.();
      setAgentMessage('Planification hebdomadaire enregistrée.');
    } catch (err) {
      setAgentMessage(
        err instanceof Error ? err.message : 'Erreur lors de la sauvegarde de la planification.'
      );
    } finally {
      setSavingSchedule(false);
    }
  }

  async function handleConnectGmail() {
    setConnectingGmail(true);
    setAgentMessage(null);
    try {
      const res = await connectGmailAccount();
      setGmailConnectedEmail(res.email);
      setAgentMessage(`Compte Gmail connecté : ${res.email}. Vous pouvez maintenant envoyer les rapports PDF via Gmail.`);
    } catch (err) {
      setAgentMessage(
        err instanceof Error
          ? err.message
          : 'Impossible de connecter le compte Gmail.'
      );
    } finally {
      setConnectingGmail(false);
    }
  }

  function handleRequestSendEmail() {
    setAgentMessage(null);
    const recipients = schedEmailsText
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
      .slice(0, 20);

    if (recipients.length === 0) {
      setAgentMessage('Veuillez saisir au moins une adresse email destinataire valide.');
      return;
    }

    const periodInfo = getPeriodRange(reportPeriodType, activePeriodRef);
    const label =
      (lastSnapshot && typeof lastSnapshot.periodLabel === 'string' && lastSnapshot.periodLabel) ||
      periodInfo.periodLabel;
    setPendingEmailConfirm({ recipients, periodLabel: label });
  }

  async function executeSendEmailNow(recipients: string[]) {
    setPendingEmailConfirm(null);
    setSendingEmail(true);
    setAgentMessage(null);

    try {
      const token = await getApiAuthToken();
      const gmailToken = getGmailAccessToken();
      const snapshotPayload =
        lastSnapshot ||
        buildFirestorePeriodSnapshot(aiMarkdown || weeklyReports[0]?.summaryMarkdown || '');
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };
      if (gmailToken) {
        headers['X-Gmail-Access-Token'] = gmailToken;
      }

      const res = await fetch(resolveApiUrl('/api/reports/send-email'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          snapshot: snapshotPayload,
          recipientEmails: recipients,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401 && data?.gmailAuthExpired) {
          clearGmailAccessToken();
          setGmailConnectedEmail(null);
        }
        throw new Error(data.error || 'Erreur dispatch Gmail.');
      }
      setAgentMessage(data.message);
    } catch (err) {
      setAgentMessage(err instanceof Error ? err.message : 'Erreur dispatch Gmail.');
    } finally {
      setSendingEmail(false);
    }
  }

  function toggleAdminWidget(key: AdminWidgetKey) {
    setVisibleWidgets((prev) =>
      prev.includes(key)
        ? prev.length > 1
          ? prev.filter((k) => k !== key)
          : prev
        : [...prev, key]
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Administration & Pilotage Direction
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Gestion des comptes commerciaux (nom &amp; mot de passe), agent IA multi-comptes (semaine &amp; mois) et suivi FCFA.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCustomize((v) => !v)}
          className="min-h-[42px] px-4 py-2 bg-white border border-slate-200 hover:border-slate-300 text-slate-700 text-sm font-medium rounded-xl inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="w-4 h-4" />
          Personnaliser la vue admin
        </button>
      </div>

      {showCustomize && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {(Object.keys(ADMIN_WIDGET_LABELS) as AdminWidgetKey[]).map((key) => (
            <label
              key={key}
              className="flex items-center gap-2.5 p-3 border border-slate-200 rounded-lg bg-slate-50/70 text-xs font-medium text-slate-800 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={visibleWidgets.includes(key)}
                onChange={() => toggleAdminWidget(key)}
                className="w-4 h-4 rounded border-slate-300 text-blue-600"
              />
              {ADMIN_WIDGET_LABELS[key]}
            </label>
          ))}
        </div>
      )}

      {visibleWidgets.includes('comptes_admins') && (
        <AdminAccountsPanel
          currentAdminUid={profile.uid}
          onRefreshWorkspace={onRefresh}
        />
      )}

      {visibleWidgets.includes('creation_commerciaux') && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <UserPlus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Créer un compte commercial
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Définissez le nom complet et le mot de passe du commercial. Il utilisera ces deux informations pour se connecter.
              </p>
            </div>
          </div>

          {accountMessage && (
            <div
              className={`flex items-start gap-2.5 p-3.5 rounded-xl text-xs border ${
                accountMessage.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{accountMessage.text}</span>
            </div>
          )}

          <form
            onSubmit={handleCreateCommercialAccount}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nom du commercial *
              </label>
              <input
                required
                value={cDisplayName}
                onChange={(e) => setCDisplayName(e.target.value)}
                placeholder="Ex. Kouadio Jean"
                className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mot de passe *
              </label>
              <div className="relative">
                <input
                  type={showCPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  maxLength={128}
                  value={cPassword}
                  onChange={(e) => setCPassword(e.target.value)}
                  placeholder="Min. 6 caractères"
                  className="w-full min-h-[42px] pl-3 pr-9 border border-slate-300 rounded-xl text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowCPassword((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showCPassword ? 'Masquer' : 'Afficher'}
                >
                  {showCPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email (optionnel)
              </label>
              <input
                type="email"
                value={cEmail}
                onChange={(e) => setCEmail(e.target.value)}
                placeholder="commercial@tajplast.com"
                className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Téléphone
              </label>
              <input
                type="tel"
                value={cPhone}
                onChange={(e) => setCPhone(e.target.value)}
                placeholder="+225 07 00 00 00"
                className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Zone & Objectif (FCFA)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={cRegion}
                  onChange={(e) => setCRegion(e.target.value)}
                  placeholder="Zone"
                  className="w-full min-h-[42px] px-2.5 border border-slate-300 rounded-xl text-sm"
                />
                <input
                  type="number"
                  min="0"
                  step="50000"
                  required
                  value={cQuota}
                  onChange={(e) => setCQuota(e.target.value)}
                  className="w-full min-h-[42px] px-2.5 border border-slate-300 rounded-xl text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creatingAccount}
              className="min-h-[42px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs sm:text-sm font-medium rounded-xl whitespace-nowrap cursor-pointer"
            >
              {creatingAccount ? 'Création…' : 'Créer le compte'}
            </button>
          </form>

        </section>
      )}

      {visibleWidgets.includes('equipe_kpi') && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="min-w-0">
              <MonthlySalesRechartsCard
                data6={monthlySales6}
                data12={monthlySales12}
                subtitle="Ventes totales mensuelles consolidées de toute l’équipe (FCFA)"
              />
            </div>
            <div className="min-w-0">
              <GeoDistributionRechartsCard
                zones={geoZones}
                subtitle="Répartition du chiffre d’affaires par zone géographique"
              />
            </div>
          </div>

          <RepComparisonRechartsCard reps={repSummaries} />

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              <h2 className="text-base font-semibold text-slate-900">
                Performance consolidée de l&apos;équipe (FCFA)
              </h2>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {repSummaries.length} compte(s) actif(s)
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Commercial</th>
                  <th className="py-3 px-4 text-right">Objectif</th>
                  <th className="py-3 px-4 text-right">CA Réalisé</th>
                  <th className="py-3 px-4 text-right">Encaissé</th>
                  <th className="py-3 px-4 text-right">Reste dû</th>
                  <th className="py-3 px-4 text-right">Taux</th>
                  <th className="py-3 px-4 text-right">Prospections</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {repSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-slate-500">
                      Aucun compte actif pour le moment.
                    </td>
                  </tr>
                ) : (
                  repSummaries.map((r) => {
                    const pct =
                      r.monthlyQuota > 0
                        ? Math.round((r.closedRevenue / r.monthlyQuota) * 100)
                        : 0;
                    return (
                      <tr key={r.uid} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedRepDetailId(r.uid);
                              document
                                .getElementById('admin-clients-activites-rep')
                                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }}
                            className="text-left group cursor-pointer"
                            title={`Voir les clients et activités de ${r.displayName}`}
                          >
                            <p className="font-medium text-slate-900 group-hover:text-blue-600 transition-colors">
                              {r.displayName}
                            </p>
                            <p className="text-xs text-slate-500">{r.region}</p>
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-slate-600 whitespace-nowrap">
                          {formatCurrencyFCFA(r.monthlyQuota)}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          {formatCurrencyFCFA(r.closedRevenue)}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-emerald-600 whitespace-nowrap">
                          {formatCurrencyFCFA(r.collectedRevenue)}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-amber-600 whitespace-nowrap">
                          {formatCurrencyFCFA(r.remainingReceivable)}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums font-semibold text-blue-600">
                          {pct} %
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                          {r.prospectingsCount}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
        </div>
      )}

      {visibleWidgets.includes('clients_activites') && (
        <AdminClientsActivitiesByRep
          users={users}
          clients={clients}
          clientOrders={clientOrders}
          prospectings={prospectings}
          directPurchases={directPurchases}
          fieldReports={fieldReports}
          tasks={tasks}
          selectedCommercialId={selectedRepDetailId}
          onSelectCommercialId={setSelectedRepDetailId}
        />
      )}

      {visibleWidgets.includes('agent_ia') && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Agent IA Direction — Rapports par Semaine & par Mois
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Analyse complète des données de tous les comptes ({users.length} compte(s) : commandes, paiements, prospections, achats directs, comptes-rendus).
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleRunAiAgent()}
                disabled={generatingAi}
                className="min-h-[42px] px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-medium rounded-xl inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Bot className="w-4 h-4" />
                {generatingAi
                  ? 'Analyse IA en cours…'
                  : reportPeriodType === 'mois'
                    ? 'Générer rapport du mois'
                    : 'Générer rapport de la semaine'}
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadPdf()}
                disabled={downloadingPdf}
                className="min-h-[42px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs sm:text-sm font-medium rounded-xl inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-4 h-4" />
                {downloadingPdf ? 'Création PDF…' : 'Exporter PDF'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 p-4 bg-slate-50 border border-slate-200 rounded-xl">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Fréquence d&apos;analyse
              </label>
              <div className="grid grid-cols-2 p-1 bg-white border border-slate-200 rounded-lg gap-1">
                <button
                  type="button"
                  onClick={() => setReportPeriodType('semaine')}
                  className={`min-h-[36px] text-xs font-semibold rounded-md cursor-pointer ${
                    reportPeriodType === 'semaine'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Par semaine
                </button>
                <button
                  type="button"
                  onClick={() => setReportPeriodType('mois')}
                  className={`min-h-[36px] text-xs font-semibold rounded-md cursor-pointer ${
                    reportPeriodType === 'mois'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Par mois
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                {reportPeriodType === 'mois' ? 'Mois ciblé' : 'Semaine contenant la date'}
              </label>
              {reportPeriodType === 'mois' ? (
                <input
                  type="month"
                  value={reportMonthRef}
                  onChange={(e) => setReportMonthRef(e.target.value)}
                  className="w-full min-h-[42px] px-3 bg-white border border-slate-300 rounded-lg text-sm tabular-nums"
                />
              ) : (
                <input
                  type="date"
                  value={reportWeekDate}
                  onChange={(e) => setReportWeekDate(e.target.value)}
                  className="w-full min-h-[42px] px-3 bg-white border border-slate-300 rounded-lg text-sm tabular-nums"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Comptes commerciaux analysés
              </label>
              <select
                value={reportCommercialUid}
                onChange={(e) => setReportCommercialUid(e.target.value)}
                className="w-full min-h-[42px] px-3 bg-white border border-slate-300 rounded-lg text-sm"
              >
                <option value="all">
                  Tous les comptes actifs ({users.filter((u) => u.status === 'active').length})
                </option>
                {users
                  .filter((u) => u.status === 'active')
                  .map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.displayName} ({u.region || 'National'})
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {agentMessage && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700">
              {agentMessage}
            </div>
          )}

          {(aiMarkdown || weeklyReports[0]?.summaryMarkdown) && (
            <div className="p-5 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2 border-b border-slate-200">
                <span className="text-xs font-semibold text-slate-900">
                  {aiPeriodLabel
                    ? `Synthèse IA — ${aiPeriodLabel}`
                    : weeklyReports[0]?.title || 'Synthèse générée pour la direction'}
                </span>
                {weeklyReports[0] && !aiMarkdown && (
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    Archivé le {toDateFromFirestore(weeklyReports[0].createdAt).toLocaleDateString('fr-FR')}
                  </span>
                )}
              </div>
              <div className="text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                {aiMarkdown || weeklyReports[0]?.summaryMarkdown}
              </div>
            </div>
          )}

          {weeklyReports.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <p className="text-xs font-semibold text-slate-700 mb-2">
                Historique des rapports enregistrés ({weeklyReports.length})
              </p>
              <div className="divide-y divide-slate-100">
                {weeklyReports.slice(0, 6).map((rep) => (
                  <div
                    key={rep.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 truncate">{rep.title}</p>
                      <p className="text-slate-500 tabular-nums">
                        {rep.periodType === 'mois' ? 'Mensuel' : 'Hebdomadaire'} · {rep.activeRepsCount} compte(s) · CA :{' '}
                        {formatCurrencyFCFA(rep.totalRevenue)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setAiMarkdown(rep.summaryMarkdown);
                          setAiPeriodLabel(rep.periodLabel);
                          setLastSnapshot(null);
                        }}
                        className="px-2.5 py-1 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg cursor-pointer"
                      >
                        Afficher
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadPdf(rep.summaryMarkdown)}
                        className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg cursor-pointer"
                      >
                        PDF
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {visibleWidgets.includes('auto_email') && (
          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <CalendarClock className="w-5 h-5 text-blue-600" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Envoi des rapports PDF via Gmail
                </h2>
                <p className="text-xs text-slate-500">
                  Expédiez vos rapports PDF aux responsables directement depuis votre compte Gmail ou planifiez l&apos;envoi hebdomadaire.
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800">
                  {gmailConnectedEmail
                    ? `Gmail connecté : ${gmailConnectedEmail}`
                    : 'Connexion Gmail requise pour l’envoi direct'}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {gmailConnectedEmail
                    ? 'Autorisation d’envoi Gmail active pour cette session.'
                    : 'Connectez votre compte Google pour envoyer les PDF par Gmail.'}
                </p>
              </div>
              <button
                type="button"
                disabled={connectingGmail}
                onClick={() => void handleConnectGmail()}
                className="inline-flex items-center gap-2.5 px-3.5 py-2 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl text-xs font-medium text-slate-800 shadow-2xs shrink-0 cursor-pointer"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>
                  {connectingGmail
                    ? 'Connexion…'
                    : gmailConnectedEmail
                      ? 'Changer de compte Gmail'
                      : 'Sign in with Google'}
                </span>
              </button>
            </div>

            <form onSubmit={handleSaveScheduleAndSync} className="space-y-3.5">
              <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={schedEnabled}
                  onChange={(e) => setSchedEnabled(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                Activer l&apos;envoi hebdomadaire automatique
              </label>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Jour d&apos;envoi
                  </label>
                  <select
                    value={schedDay}
                    onChange={(e) =>
                      setSchedDay(
                        e.target.value as 'vendredi' | 'samedi' | 'dimanche' | 'lundi'
                      )
                    }
                    className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm bg-white"
                  >
                    <option value="vendredi">Vendredi (fin de semaine)</option>
                    <option value="samedi">Samedi</option>
                    <option value="dimanche">Dimanche</option>
                    <option value="lundi">Lundi matin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Heure
                  </label>
                  <input
                    type="time"
                    value={schedHour}
                    onChange={(e) => setSchedHour(e.target.value)}
                    className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Emails des responsables (séparés par une virgule)
                </label>
                <input
                  type="text"
                  value={schedEmailsText}
                  onChange={(e) => setSchedEmailsText(e.target.value)}
                  placeholder="direction@gmail.com, manager@entreprise.com"
                  className="w-full min-h-[42px] px-3.5 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={savingSchedule}
                  className="min-h-[42px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-xl cursor-pointer"
                >
                  {savingSchedule ? 'Enregistrement…' : 'Enregistrer la planification'}
                </button>
                <button
                  type="button"
                  onClick={handleRequestSendEmail}
                  disabled={sendingEmail}
                  className="min-h-[42px] px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-800 text-xs font-medium rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  {sendingEmail ? 'Expédition Gmail…' : 'Envoyer le PDF via Gmail'}
                </button>
              </div>
            </form>
          </section>
        )}

        {visibleWidgets.includes('alertes_urgentes') && (
          <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Send className="w-5 h-5 text-red-600" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Diffusion d&apos;alertes push urgentes
                </h2>
                <p className="text-xs text-slate-500">
                  Envoyez une alerte immédiate sur les postes et mobiles de l&apos;équipe.
                </p>
              </div>
            </div>

            {alertFeedback && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800">
                {alertFeedback}
              </div>
            )}

            <form onSubmit={handleSendUrgentAlert} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Destinataire
                </label>
                <select
                  value={alertTarget}
                  onChange={(e) => setAlertTarget(e.target.value)}
                  className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm bg-white"
                >
                  <option value="all">Toute l&apos;équipe commerciale</option>
                  {commercialAccounts.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Titre de l&apos;alerte *
                </label>
                <input
                  required
                  value={alertTitle}
                  onChange={(e) => setAlertTitle(e.target.value)}
                  placeholder="Ex. Clôture mensuelle — Relance dossiers prioritaires"
                  className="w-full min-h-[42px] px-3.5 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Message détaillé *
                </label>
                <textarea
                  rows={2}
                  required
                  value={alertBody}
                  onChange={(e) => setAlertBody(e.target.value)}
                  placeholder="Précisez l’action attendue et l’échéance…"
                  className="w-full p-3 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={sendingAlert}
                className="min-h-[42px] px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-medium rounded-xl cursor-pointer"
              >
                {sendingAlert ? 'Diffusion…' : 'Diffuser l’alerte push urgente'}
              </button>
            </form>
          </section>
        )}
      </div>

      {visibleWidgets.includes('gestion_acces') && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center gap-2">
            <Shield className="w-4 h-4 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Comptes actifs, rôles & objectifs mensuels (FCFA)
            </h2>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Collaborateur</th>
                  <th className="py-3 px-4">Rôle</th>
                  <th className="py-3 px-4">Statut</th>
                  <th className="py-3 px-4">Objectif mensuel (FCFA)</th>
                  <th className="py-3 px-4">Email / Identifiant</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                      Aucun profil actif pour le moment.
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.uid}>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{u.displayName}</p>
                        <p className="text-xs text-slate-500">{u.region || 'National'}</p>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={u.role}
                          disabled={u.uid === profile.uid || u.uid === 'admin_root'}
                          onChange={(e) =>
                            void handleUpdateUser(u, {
                              role: e.target.value as UserRole,
                            })
                          }
                          className="text-xs font-medium bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 disabled:opacity-60"
                        >
                          <option value="commercial">Commercial</option>
                          <option value="admin">Administrateur</option>
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={u.status}
                          disabled={u.uid === profile.uid || u.uid === 'admin_root'}
                          onChange={(e) =>
                            void handleUpdateUser(u, {
                              status: e.target.value as UserStatus,
                            })
                          }
                          className="text-xs font-medium bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 disabled:opacity-60"
                        >
                          <option value="active">Actif</option>
                          <option value="suspended">Suspendu</option>
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        <input
                          type="number"
                          min="0"
                          step="50000"
                          defaultValue={u.monthlyQuota}
                          onBlur={(e) => {
                            const nextVal = clampNumber(
                              e.target.value,
                              0,
                              FIELD_LIMITS.maxAmountFCFA
                            );
                            if (nextVal !== u.monthlyQuota) {
                              void handleUpdateUser(u, { monthlyQuota: nextVal });
                            }
                          }}
                          className="w-36 px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs font-mono tabular-nums"
                        />
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 font-mono">
                        {u.email || u.uid.slice(0, 12)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {u.uid !== 'admin_root' && u.uid !== profile.uid ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenPasswordModal(u)}
                              title="Modifier le mot de passe"
                              className="px-2.5 py-1.5 border border-slate-200 bg-white hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 text-slate-700 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              Mot de passe
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteBackendCommercial(u)}
                              title="Supprimer ce compte commercial"
                              className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {pendingEmailConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-gmail-title"
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                <Mail className="w-5 h-5" />
              </div>
              <div>
                <h3 id="confirm-gmail-title" className="text-base font-semibold text-slate-900">
                  Confirmer l&apos;envoi via Gmail
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Vous êtes sur le point d&apos;envoyer le rapport PDF ({pendingEmailConfirm.periodLabel}) par email.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs text-slate-700">
              <p>
                <span className="font-semibold text-slate-900">Expéditeur :</span>{' '}
                {gmailConnectedEmail ? `Gmail (${gmailConnectedEmail})` : 'Serveur Gmail configuré'}
              </p>
              <p>
                <span className="font-semibold text-slate-900">
                  Destinataires ({pendingEmailConfirm.recipients.length}) :
                </span>{' '}
                {pendingEmailConfirm.recipients.join(', ')}
              </p>
              <p>
                <span className="font-semibold text-slate-900">Pièce jointe :</span>{' '}
                Rapport PDF consolidé en FCFA
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingEmailConfirm(null)}
                className="min-h-[40px] px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-xl cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void executeSendEmailNow(pendingEmailConfirm.recipients)}
                className="min-h-[40px] px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Mail className="w-3.5 h-3.5" />
                Confirmer l&apos;envoi Gmail
              </button>
            </div>
          </div>
        </div>
      )}

      {passwordModalUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-pass-title"
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 id="reset-pass-title" className="text-base font-semibold text-slate-900">
                    Modifier le mot de passe
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5 truncate">
                    {passwordModalUser.displayName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPasswordModalUser(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {passwordError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                {passwordError}
              </div>
            )}

            <form onSubmit={(e) => void handleSubmitPasswordChange(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nouveau mot de passe *
                </label>
                <div className="relative">
                  <input
                    type={showNewPass ? 'text' : 'password'}
                    required
                    minLength={6}
                    maxLength={128}
                    value={newPassValue}
                    onChange={(e) => setNewPassValue(e.target.value)}
                    placeholder="Minimum 6 caractères"
                    autoFocus
                    className="w-full min-h-[42px] pl-3 pr-10 border border-slate-300 rounded-xl text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showNewPass ? 'Masquer' : 'Afficher'}
                  >
                    {showNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Confirmer le nouveau mot de passe *
                </label>
                <input
                  type={showNewPass ? 'text' : 'password'}
                  required
                  minLength={6}
                  maxLength={128}
                  value={confirmPassValue}
                  onChange={(e) => setConfirmPassValue(e.target.value)}
                  placeholder="Répéter le mot de passe"
                  className="w-full min-h-[42px] px-3 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              <p className="text-[11px] text-slate-500">
                Action sécurisée : nécessite une connexion internet active. Le mot de passe est chiffré côté serveur (scrypt).
              </p>

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setPasswordModalUser(null)}
                  className="min-h-[40px] px-4 py-2 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium rounded-xl cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingPassword}
                  className="min-h-[40px] px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {savingPassword ? 'Enregistrement…' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
