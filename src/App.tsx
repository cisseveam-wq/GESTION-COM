import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearGmailAccessToken } from './lib/firebase';
import { apiFetch, getAuthToken, resolveWsUrl, setAuthToken, setOfflineOwner } from './lib/apiClient';
import {
  applyQueueOverlay,
  clearLastOfflineProfile,
  flushOfflineQueue,
  getPendingMutations,
  isNetworkError,
  loadCachedWorkspace,
  loadLastOfflineProfile,
  removeMutation,
  saveCachedWorkspace,
  saveLastOfflineProfile,
  type QueuedMutation,
  type WorkspacePayload,
} from './lib/offlineStore';
import { PushNotification, SalesTask, UserProfile } from './types';
import { clampText, FIELD_LIMITS } from './lib/validation';
import { triggerBrowserNotification } from './lib/notifications';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthAnd2FAGate } from './components/AuthAnd2FAGate';
import { AppShell, NavTab } from './components/AppShell';
import { CustomizableDashboard } from './components/CustomizableDashboard';
import { ClientOrdersView } from './components/ClientOrdersView';
import { ProspectionView } from './components/ProspectionView';
import { DirectPurchaseView } from './components/DirectPurchaseView';
import { TasksAndRemindersView } from './components/TasksAndRemindersView';
import { AnalyticsView } from './components/AnalyticsView';
import { MessagingView } from './components/MessagingView';
import { AdminCockpitView } from './components/AdminCockpitView';

const AUTO_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

function SalesWorkspace() {
  const [activeProfile, setActiveProfile] = useState<UserProfile | null>(null);
  const [sessionToken, setSessionToken] = useState<string | null>(() => getAuthToken());
  const [restoringSession, setRestoringSession] = useState<boolean>(
    () => Boolean(getAuthToken()) && (typeof navigator === 'undefined' || navigator.onLine)
  );
  const [needsReauthForSync, setNeedsReauthForSync] = useState(false);
  const [showLoginModalForSync, setShowLoginModalForSync] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [baseWorkspace, setBaseWorkspace] = useState<WorkspacePayload | null>(null);
  const [pendingQueue, setPendingQueue] = useState<QueuedMutation[]>([]);
  const [failedItems, setFailedItems] = useState<QueuedMutation[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);

  const syncingRef = useRef(false);
  const lastRefreshedMsRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [liveToast, setLiveToast] = useState<{
    title: string;
    body: string;
    category: string;
  } | null>(null);

  const showSyncNotice = useCallback((msg: string) => {
    setSyncNotice(msg);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setSyncNotice(null);
    }, 5000);
  }, []);

  const reloadPendingQueue = useCallback(async (uid: string) => {
    const queue = await getPendingMutations(uid);
    setPendingQueue(queue);
    setFailedItems(queue.filter((q) => Boolean(q.lastError)));
  }, []);

  const refreshWorkspace = useCallback(
    async (
      explicitProfile?: UserProfile,
      options?: { manual?: boolean; tokenOverride?: string }
    ) => {
      const targetProfile = explicitProfile || activeProfile;
      if (!targetProfile) return;

      const token = options?.tokenOverride ?? getAuthToken() ?? sessionToken;
      await reloadPendingQueue(targetProfile.uid);

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const cached = await loadCachedWorkspace(targetProfile.uid);
        if (cached) {
          setBaseWorkspace(cached);
        }
        if (options?.manual) {
          showSyncNotice('Mode hors ligne — affichage des dernières données en cache.');
        }
        return;
      }

      if (!token) {
        setNeedsReauthForSync(true);
        const cached = await loadCachedWorkspace(targetProfile.uid);
        if (cached) setBaseWorkspace(cached);
        if (options?.manual) {
          setShowLoginModalForSync(true);
        }
        return;
      }

      if (syncingRef.current) return;
      syncingRef.current = true;
      setIsSyncing(true);

      try {
        // First push any queued offline mutations before pulling fresh state
        const flushResult = await flushOfflineQueue(targetProfile.uid, token);
        if (flushResult.authExpired) {
          setNeedsReauthForSync(true);
          showSyncNotice('Session expirée — reconnectez-vous pour synchroniser vos saisies.');
        } else if (flushResult.syncedCount > 0) {
          showSyncNotice(
            `${flushResult.syncedCount} modification${flushResult.syncedCount > 1 ? 's' : ''} hors ligne synchronisée${flushResult.syncedCount > 1 ? 's' : ''}.`
          );
        }
        await reloadPendingQueue(targetProfile.uid);

        const data = await apiFetch<WorkspacePayload>('/api/workspace/sync', {
          headers: { Authorization: `Bearer ${token}` },
        });
        setBaseWorkspace(data);
        setNeedsReauthForSync(false);
        if (data.profile) {
          setActiveProfile(data.profile);
          saveLastOfflineProfile(data.profile);
        }
        await saveCachedWorkspace(targetProfile.uid, data);
        const nowDate = new Date();
        lastRefreshedMsRef.current = nowDate.getTime();
        setLastRefreshedAt(nowDate);
        if (options?.manual && flushResult.syncedCount === 0) {
          showSyncNotice('Données actualisées en direct.');
        }
      } catch (err) {
        if (isNetworkError(err)) {
          const cached = await loadCachedWorkspace(targetProfile.uid);
          if (cached) setBaseWorkspace(cached);
          if (options?.manual) {
            showSyncNotice('Réseau indisponible — mode hors ligne actif.');
          }
        } else if (err instanceof Error && /expir|401|authentification/i.test(err.message)) {
          setNeedsReauthForSync(true);
          showSyncNotice('Session expirée — veuillez vous reconnecter.');
        } else if (options?.manual) {
          showSyncNotice(err instanceof Error ? err.message : 'Erreur de synchronisation.');
        }
      } finally {
        syncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [activeProfile, sessionToken, reloadPendingQueue, showSyncNotice]
  );

  // Restore active session from sessionStorage token when reloading online
  useEffect(() => {
    if (!restoringSession) return;
    const token = getAuthToken();
    if (!token || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setRestoringSession(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const data = await apiFetch<WorkspacePayload>('/api/workspace/sync', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (cancelled) return;
        if (data?.profile) {
          setSessionToken(token);
          setActiveProfile(data.profile);
          setBaseWorkspace(data);
          setNeedsReauthForSync(false);
          saveLastOfflineProfile(data.profile);
          setOfflineOwner(data.profile.uid, () => void reloadPendingQueue(data.profile!.uid));
          setActiveTab(data.profile.role === 'admin' ? 'admin' : 'dashboard');
          await saveCachedWorkspace(data.profile.uid, data);
          await reloadPendingQueue(data.profile.uid);
          const nowDate = new Date();
          lastRefreshedMsRef.current = nowDate.getTime();
          setLastRefreshedAt(nowDate);
        } else {
          setAuthToken(null);
          setSessionToken(null);
        }
      } catch (err) {
        if (cancelled) return;
        if (isNetworkError(err)) {
          const cachedProfile = loadLastOfflineProfile();
          if (cachedProfile) {
            const cached = await loadCachedWorkspace(cachedProfile.uid);
            const queue = await getPendingMutations(cachedProfile.uid);
            setOfflineOwner(cachedProfile.uid, () => void reloadPendingQueue(cachedProfile.uid));
            setActiveProfile(cachedProfile);
            if (cached) setBaseWorkspace(cached);
            setPendingQueue(queue);
            setFailedItems(queue.filter((q) => Boolean(q.lastError)));
            setNeedsReauthForSync(true);
            setActiveTab(cachedProfile.role === 'admin' ? 'admin' : 'dashboard');
          }
        } else {
          setAuthToken(null);
          setSessionToken(null);
          clearLastOfflineProfile();
        }
      } finally {
        if (!cancelled) {
          setRestoringSession(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [restoringSession, reloadPendingQueue]);

  // Restore last offline snapshot ONLY when reopening without internet
  useEffect(() => {
    if (activeProfile || restoringSession) return;
    if (typeof navigator !== 'undefined' && navigator.onLine) return;

    const cachedProfile = loadLastOfflineProfile();
    if (!cachedProfile) return;

    let cancelled = false;
    void (async () => {
      const cached = await loadCachedWorkspace(cachedProfile.uid);
      const queue = await getPendingMutations(cachedProfile.uid);
      if (cancelled) return;
      setOfflineOwner(cachedProfile.uid, () => void reloadPendingQueue(cachedProfile.uid));
      setActiveProfile(cachedProfile);
      if (cached) setBaseWorkspace(cached);
      setPendingQueue(queue);
      setFailedItems(queue.filter((q) => Boolean(q.lastError)));
      setNeedsReauthForSync(true);
      setActiveTab(cachedProfile.role === 'admin' ? 'admin' : 'dashboard');
    })();

    return () => {
      cancelled = true;
    };
  }, [activeProfile, restoringSession, reloadPendingQueue]);

  // WebSocket live updates (presence, chat alerts, auto-refresh signal)
  useEffect(() => {
    if (!activeProfile || !sessionToken) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const ws = new WebSocket(resolveWsUrl('/ws'));
    wsRef.current = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'auth', token: sessionToken }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data || '{}')) as {
          type?: string;
          targetUid?: string;
          onlineUserIds?: string[];
          alert?: {
            category?: string;
            title?: string;
            body?: string;
            senderId?: string;
            recipientId?: string;
          };
        };

        if (msg.type === 'presence' && Array.isArray(msg.onlineUserIds)) {
          setOnlineUserIds(msg.onlineUserIds);
        } else if (msg.type === 'workspace:refresh') {
          if (
            !msg.targetUid ||
            msg.targetUid === 'all' ||
            msg.targetUid === activeProfile.uid ||
            activeProfile.role === 'admin'
          ) {
            void refreshWorkspace(activeProfile);
          }
        } else if (msg.type === 'push:alert' && msg.alert) {
          const isTarget =
            !msg.alert.recipientId ||
            msg.alert.recipientId === 'all' ||
            msg.alert.recipientId === activeProfile.uid;
          if (isTarget && msg.alert.senderId !== activeProfile.uid) {
            setLiveToast({
              title: msg.alert.title || 'Alerte',
              body: msg.alert.body || '',
              category: msg.alert.category || 'alerte_urgente',
            });
            void triggerBrowserNotification(
              msg.alert.title || 'Alerte',
              msg.alert.body || '',
              `${Date.now()}`
            );
          }
        }
      } catch {
        // ignore malformed WS frames
      }
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
    };

    return () => {
      ws.close();
      if (wsRef.current === ws) wsRef.current = null;
    };
  }, [activeProfile, sessionToken, refreshWorkspace]);

  // Live auto-refresh every 5 minutes, on reconnect, and on tab focus
  useEffect(() => {
    if (!activeProfile) return;

    const onOnline = () => {
      void refreshWorkspace(activeProfile);
    };

    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        Date.now() - lastRefreshedMsRef.current >= AUTO_REFRESH_INTERVAL_MS
      ) {
        void refreshWorkspace(activeProfile);
      }
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    const autoRefreshInterval = window.setInterval(() => {
      if (
        typeof navigator !== 'undefined' &&
        navigator.onLine &&
        document.visibilityState === 'visible'
      ) {
        void refreshWorkspace(activeProfile);
      }
    }, AUTO_REFRESH_INTERVAL_MS);

    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(autoRefreshInterval);
    };
  }, [activeProfile, refreshWorkspace]);

  const effectiveWorkspace = useMemo(() => {
    if (!activeProfile) return null;
    return applyQueueOverlay(baseWorkspace, pendingQueue, activeProfile);
  }, [baseWorkspace, pendingQueue, activeProfile]);

  const effectiveProfile = effectiveWorkspace?.profile || activeProfile;
  const users = useMemo(() => effectiveWorkspace?.users || [], [effectiveWorkspace?.users]);
  const clients = useMemo(() => effectiveWorkspace?.clients || [], [effectiveWorkspace?.clients]);
  const clientOrders = useMemo(
    () => effectiveWorkspace?.clientOrders || [],
    [effectiveWorkspace?.clientOrders]
  );
  const prospectings = useMemo(
    () => effectiveWorkspace?.prospectings || [],
    [effectiveWorkspace?.prospectings]
  );
  const directPurchases = useMemo(
    () => effectiveWorkspace?.directPurchases || [],
    [effectiveWorkspace?.directPurchases]
  );
  const opportunities = useMemo(
    () => effectiveWorkspace?.opportunities || [],
    [effectiveWorkspace?.opportunities]
  );
  const fieldReports = useMemo(
    () => effectiveWorkspace?.fieldReports || [],
    [effectiveWorkspace?.fieldReports]
  );
  const tasks = useMemo(() => effectiveWorkspace?.tasks || [], [effectiveWorkspace?.tasks]);
  const messages = useMemo(
    () => effectiveWorkspace?.messages || [],
    [effectiveWorkspace?.messages]
  );
  const notifications = useMemo(
    () => effectiveWorkspace?.notifications || [],
    [effectiveWorkspace?.notifications]
  );
  const weeklyReports = useMemo(
    () => effectiveWorkspace?.weeklyReports || [],
    [effectiveWorkspace?.weeklyReports]
  );
  const scheduleConfig = useMemo(
    () => effectiveWorkspace?.scheduleConfig ?? null,
    [effectiveWorkspace?.scheduleConfig]
  );

  // Appointment reminder checker
  useEffect(() => {
    if (!effectiveProfile || !sessionToken) return;

    const checkAppointments = async () => {
      const todayStr = new Date().toISOString().slice(0, 10);
      const dueNow = tasks.filter(
        (t) =>
          t.ownerId === effectiveProfile.uid &&
          t.status !== 'terminee' &&
          t.type === 'rendez_vous' &&
          !t.reminderNotified &&
          t.dueDate === todayStr
      );

      for (const task of dueNow) {
        const body = `${task.title}${task.dueTime ? ` à ${task.dueTime}` : ''}${task.location ? ` · ${task.location}` : ''}`;
        void triggerBrowserNotification('Rappel de rendez-vous aujourd’hui', body, task.id);
        setLiveToast({
          title: 'Rappel de rendez-vous',
          body,
          category: 'rappel_rdv',
        });

        try {
          await apiFetch('/api/notifications', {
            method: 'POST',
            body: JSON.stringify({
              recipientId: effectiveProfile.uid,
              category: 'rappel_rdv',
              title: 'Rappel de rendez-vous',
              body: clampText(body, FIELD_LIMITS.notifBody),
            }),
            queueOffline: true,
            offlineLabel: 'Rappel rendez-vous',
            tempEntity: 'notifications',
          });
          await apiFetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ reminderNotified: true }),
            queueOffline: true,
            offlineLabel: 'Marquer rappel envoyé',
          });
          await refreshWorkspace(effectiveProfile);
        } catch {
          // ignore non-blocking reminder error
        }
      }
    };

    void checkAppointments();
    const interval = window.setInterval(() => void checkAppointments(), 60000);
    return () => window.clearInterval(interval);
  }, [effectiveProfile, sessionToken, tasks, refreshWorkspace]);

  const handleAuthenticated = useCallback(
    (token: string, profile: UserProfile, portal: 'admin' | 'commercial') => {
      setAuthToken(token);
      setSessionToken(token);
      setNeedsReauthForSync(false);
      setShowLoginModalForSync(false);
      setActiveProfile(profile);
      saveLastOfflineProfile(profile);
      setOfflineOwner(profile.uid, () => void reloadPendingQueue(profile.uid));
      setActiveTab(profile.role === 'admin' && portal === 'admin' ? 'admin' : 'dashboard');
      void refreshWorkspace(profile, { tokenOverride: token });
    },
    [refreshWorkspace, reloadPendingQueue]
  );

  const handleCompleteTask = async (task: SalesTask) => {
    if (task.status === 'terminee') return;
    try {
      await apiFetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'terminee' }),
        queueOffline: true,
        offlineLabel: `Terminer tâche : ${task.title}`,
      });
      await refreshWorkspace();
    } catch {
      // ignore non-blocking error
    }
  };

  const handleMarkNotifRead = async (notif: PushNotification) => {
    try {
      await apiFetch(`/api/notifications/${encodeURIComponent(notif.id)}/read`, {
        method: 'PATCH',
        queueOffline: true,
        offlineLabel: 'Marquer alerte lue',
      });
      await refreshWorkspace();
    } catch {
      // ignore non-blocking error
    }
  };

  const handleClearFailedItem = async (id: string) => {
    if (!activeProfile) return;
    await removeMutation(id);
    await reloadPendingQueue(activeProfile.uid);
  };

  const handleSignOut = useCallback(() => {
    clearGmailAccessToken();
    clearLastOfflineProfile();
    setAuthToken(null);
    setSessionToken(null);
    setOfflineOwner(null);
    setActiveProfile(null);
    setBaseWorkspace(null);
    setPendingQueue([]);
    setFailedItems([]);
    setNeedsReauthForSync(false);
    setShowLoginModalForSync(false);
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
  }, []);

  const unreadNotifs = useMemo(
    () => notifications.filter((n) => !n.isRead),
    [notifications]
  );

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  if (restoringSession) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-slate-300 border-t-slate-900 rounded-full animate-spin mx-auto" />
          <p className="text-xs font-medium text-slate-600">
            Restauration de la session en cours…
          </p>
        </div>
      </div>
    );
  }

  if (!activeProfile || !effectiveProfile || showLoginModalForSync) {
    return <AuthAnd2FAGate onAuthenticated={handleAuthenticated} />;
  }

  if (effectiveProfile.status === 'suspended') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center">
          <h1 className="text-xl font-bold text-slate-900">Accès suspendu</h1>
          <p className="mt-2 text-sm text-slate-600">
            Votre compte commercial est actuellement désactivé par l&apos;administrateur.
          </p>
          <button
            type="button"
            onClick={handleSignOut}
            className="mt-6 px-4 py-2.5 bg-slate-900 text-white text-sm font-medium rounded-xl cursor-pointer"
          >
            Se déconnecter
          </button>
        </div>
      </div>
    );
  }

  return (
    <AppShell
      profile={effectiveProfile}
      activeTab={activeTab}
      onSelectTab={(t) => setActiveTab(t)}
      unreadNotifs={unreadNotifs}
      onMarkNotifRead={handleMarkNotifRead}
      liveToast={liveToast}
      onDismissToast={() => setLiveToast(null)}
      onSignOut={handleSignOut}
      pendingCount={pendingQueue.length}
      failedItems={failedItems}
      isSyncing={isSyncing}
      syncNotice={syncNotice}
      onDismissSyncNotice={() => setSyncNotice(null)}
      onSyncNow={() => void refreshWorkspace(undefined, { manual: true })}
      lastRefreshedAt={lastRefreshedAt}
      onClearFailedItem={(id) => void handleClearFailedItem(id)}
      needsReauthForSync={needsReauthForSync}
      onReconnectForSync={() => setShowLoginModalForSync(true)}
    >
      {activeTab === 'dashboard' && (
        <CustomizableDashboard
          profile={effectiveProfile}
          users={users}
          clients={clients}
          opportunities={opportunities}
          clientOrders={clientOrders}
          directPurchases={directPurchases}
          prospectings={prospectings}
          fieldReports={fieldReports}
          tasks={tasks}
          notifications={notifications}
          storageMode="backend"
          onRefresh={() => refreshWorkspace()}
          onNavigate={(tab) => setActiveTab(tab as NavTab)}
          onCompleteTask={handleCompleteTask}
          onMarkNotifRead={handleMarkNotifRead}
        />
      )}

      {activeTab === 'clients' && (
        <ClientOrdersView
          profile={effectiveProfile}
          users={users}
          clients={clients}
          clientOrders={clientOrders}
          storageMode="backend"
          onRefresh={() => refreshWorkspace()}
        />
      )}

      {activeTab === 'prospection' && (
        <ProspectionView
          profile={effectiveProfile}
          users={users}
          prospectings={prospectings}
          fieldReports={fieldReports}
          storageMode="backend"
          onRefresh={() => refreshWorkspace()}
        />
      )}

      {activeTab === 'achat_direct' && (
        <DirectPurchaseView
          profile={effectiveProfile}
          users={users}
          directPurchases={directPurchases}
          storageMode="backend"
          onRefresh={() => refreshWorkspace()}
        />
      )}

      {activeTab === 'taches' && (
        <TasksAndRemindersView
          profile={effectiveProfile}
          users={users}
          tasks={tasks}
          storageMode="backend"
          onRefresh={() => refreshWorkspace()}
          onSendRealtimePushAlert={(title, body, category) => {
            setLiveToast({ title, body, category });
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(
                JSON.stringify({
                  type: 'alert:send',
                  recipientId: effectiveProfile.uid,
                  title,
                  body,
                  category,
                })
              );
            }
          }}
        />
      )}

      {activeTab === 'analytics' && (
        <AnalyticsView
          profile={effectiveProfile}
          users={users}
          clients={clients}
          opportunities={opportunities}
          clientOrders={clientOrders}
          directPurchases={directPurchases}
          prospectings={prospectings}
          fieldReports={fieldReports}
          tasks={tasks}
        />
      )}

      {activeTab === 'messages' && (
        <MessagingView
          profile={effectiveProfile}
          users={users}
          messages={messages}
          onlineUserIds={
            onlineUserIds.length > 0 ? onlineUserIds : [effectiveProfile.uid]
          }
          storageMode="backend"
          onRefresh={() => refreshWorkspace()}
          onSendWsMessage={(payload) => {
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ type: 'chat:send', ...payload }));
            }
          }}
        />
      )}

      {activeTab === 'admin' && effectiveProfile.role === 'admin' && (
        <AdminCockpitView
          profile={effectiveProfile}
          users={users}
          clients={clients}
          invites={[]}
          opportunities={opportunities}
          clientOrders={clientOrders}
          directPurchases={directPurchases}
          prospectings={prospectings}
          fieldReports={fieldReports}
          tasks={tasks}
          weeklyReports={weeklyReports}
          scheduleConfig={scheduleConfig}
          storageMode="backend"
          onRefresh={() => refreshWorkspace()}
          onBroadcastUrgentAlert={(recipientId, title, body) => {
            if (recipientId === 'all' || recipientId === effectiveProfile.uid) {
              setLiveToast({ title, body, category: 'alerte_urgente' });
            }
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(
                JSON.stringify({
                  type: 'alert:send',
                  recipientId,
                  title,
                  body,
                  category: 'alerte_urgente',
                })
              );
            }
          }}
        />
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SalesWorkspace />
    </ErrorBoundary>
  );
}
