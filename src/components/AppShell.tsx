import React, { useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CheckCircle2,
  CheckSquare,
  Compass,
  Download,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  RefreshCw,
  Shield,
  ShoppingBag,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { PushNotification, UserProfile } from '../types';
import { useOnlineStatus, usePWAInstall } from '../lib/usePWAInstall';
import { toDateFromFirestore } from '../lib/validation';
import type { QueuedMutation } from '../lib/offlineStore';

export type NavTab =
  | 'dashboard'
  | 'clients'
  | 'prospection'
  | 'achat_direct'
  | 'taches'
  | 'analytics'
  | 'messages'
  | 'admin';

interface AppShellProps {
  profile: UserProfile;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  unreadNotifs: PushNotification[];
  onMarkNotifRead: (n: PushNotification) => Promise<void>;
  liveToast: { title: string; body: string; category: string } | null;
  onDismissToast: () => void;
  onSignOut: () => void;
  pendingCount?: number;
  failedItems?: QueuedMutation[];
  isSyncing?: boolean;
  syncNotice?: string | null;
  onDismissSyncNotice?: () => void;
  onSyncNow?: () => void;
  lastRefreshedAt?: Date | null;
  onClearFailedItem?: (id: string) => void;
  needsReauthForSync?: boolean;
  onReconnectForSync?: () => void;
  children: React.ReactNode;
}

const TAB_LABELS: Record<NavTab, string> = {
  dashboard: 'Tableau de bord',
  clients: 'Saisie client',
  prospection: 'Prospection',
  achat_direct: 'Achat direct',
  taches: 'Tâches & Rappels',
  analytics: 'Analytique',
  messages: 'Messagerie',
  admin: 'Administration',
};

export const AppShell: React.FC<AppShellProps> = ({
  profile,
  activeTab,
  onSelectTab,
  unreadNotifs,
  onMarkNotifRead,
  liveToast,
  onDismissToast,
  onSignOut,
  pendingCount = 0,
  failedItems = [],
  isSyncing = false,
  syncNotice = null,
  onDismissSyncNotice,
  onSyncNow,
  lastRefreshedAt = null,
  onClearFailedItem,
  needsReauthForSync = false,
  onReconnectForSync,
  children,
}) => {
  const [showNotifs, setShowNotifs] = useState(false);
  const [showSyncPopover, setShowSyncPopover] = useState(false);
  const [showMobileSheet, setShowMobileSheet] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const showSyncChip =
    !isOnline || isSyncing || pendingCount > 0 || failedItems.length > 0 || needsReauthForSync;

  const navItems: { id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'dashboard', label: 'Tableau de bord', icon: LayoutDashboard },
    { id: 'clients', label: 'Saisie client', icon: Users },
    { id: 'prospection', label: 'Prospection', icon: Compass },
    { id: 'achat_direct', label: 'Achat direct', icon: ShoppingBag },
    { id: 'taches', label: 'Tâches & Rappels', icon: CheckSquare },
    { id: 'analytics', label: 'Analytique', icon: BarChart3 },
    { id: 'messages', label: 'Messagerie', icon: MessageSquare },
  ];
  if (profile.role === 'admin') {
    navItems.push({ id: 'admin', label: 'Administration', icon: Shield });
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 z-30">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <span className="text-sm font-bold tracking-tight text-slate-900 truncate">
            Gestion et suivi des commerciaux
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full min-h-[42px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          {!isInstalled && (isInstallable || isIOS) && (
            <button
              type="button"
              onClick={() => (isInstallable ? void install() : setShowIOSGuide(true))}
              className="w-full min-h-[40px] px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-medium rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Installer l&apos;application
            </button>
          )}

          <div className="flex items-center justify-between gap-2 px-1">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">
                {profile.displayName}
              </p>
              <p className="text-[11px] text-slate-500">
                {profile.role === 'admin' ? 'Administrateur' : 'Commercial'}
              </p>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              title="Déconnexion"
              className="p-2 text-slate-500 hover:text-red-600 rounded-lg transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen">
        {/* Top Bar (Desktop & Mobile <= 56px) */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <span className="lg:hidden text-sm font-bold text-slate-900 truncate max-w-[200px] sm:max-w-none">
              Gestion et suivi des commerciaux
            </span>
            <span className="lg:hidden text-slate-300">/</span>
            <span className="text-xs sm:text-sm font-medium text-slate-600 truncate">
              {TAB_LABELS[activeTab]}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {showSyncChip && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowSyncPopover((v) => !v)}
                  className={`min-h-[38px] px-2.5 sm:px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    failedItems.length > 0
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : !isOnline
                        ? 'bg-amber-50 border-amber-200 text-amber-800'
                        : 'bg-blue-50 border-blue-200 text-blue-700'
                  }`}
                >
                  {isSyncing ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : failedItems.length > 0 ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  ) : !isOnline ? (
                    <WifiOff className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="hidden sm:inline">
                    {isSyncing
                      ? 'Synchronisation…'
                      : failedItems.length > 0
                        ? `${failedItems.length} échec${failedItems.length > 1 ? 's' : ''}`
                        : !isOnline
                          ? pendingCount > 0
                            ? `Hors ligne (${pendingCount})`
                            : 'Hors ligne'
                          : needsReauthForSync
                            ? `À synchroniser (${pendingCount})`
                            : `${pendingCount} en attente`}
                  </span>
                </button>

                {showSyncPopover && (
                  <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded-2xl shadow-lg p-4 z-50 space-y-3">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <span className="text-xs font-semibold text-slate-900">
                        Synchronisation hors ligne
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowSyncPopover(false)}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      {!isOnline
                        ? `Connexion interrompue. ${pendingCount > 0 ? `${pendingCount} modification(s) enregistrée(s) localement.` : 'Vos modifications seront enregistrées sur cet appareil et envoyées automatiquement dès le retour d’internet.'}`
                        : isSyncing
                          ? 'Envoi des modifications en attente vers le serveur…'
                          : needsReauthForSync
                            ? `Connexion rétablie. Reconnectez-vous pour synchroniser ${pendingCount} modification(s).`
                            : pendingCount > 0
                              ? `${pendingCount} modification(s) en attente d’envoi.`
                              : 'Toutes vos données sont synchronisées.'}
                    </p>

                    {failedItems.length > 0 && (
                      <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 border border-red-100 bg-red-50/40 rounded-xl px-2.5">
                        {failedItems.map((item) => (
                          <div
                            key={item.id}
                            className="py-2 flex items-start justify-between gap-2 text-[11px]"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate">{item.label}</p>
                              <p className="text-red-700 mt-0.5">{item.lastError}</p>
                            </div>
                            {onClearFailedItem && (
                              <button
                                type="button"
                                onClick={() => onClearFailedItem(item.id)}
                                className="text-slate-500 hover:text-red-700 font-medium shrink-0 cursor-pointer"
                              >
                                Ignorer
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      {needsReauthForSync && onReconnectForSync ? (
                        <button
                          type="button"
                          onClick={() => {
                            setShowSyncPopover(false);
                            onReconnectForSync();
                          }}
                          className="w-full min-h-[38px] px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium rounded-xl cursor-pointer"
                        >
                          Se reconnecter pour synchroniser
                        </button>
                      ) : (
                        isOnline &&
                        onSyncNow && (
                          <button
                            type="button"
                            disabled={isSyncing}
                            onClick={() => {
                              setShowSyncPopover(false);
                              onSyncNow();
                            }}
                            className="w-full min-h-[38px] px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-medium rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                            />
                            {isSyncing ? 'Synchronisation…' : 'Synchroniser maintenant'}
                          </button>
                        )
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {onSyncNow && (
              <button
                type="button"
                disabled={isSyncing}
                onClick={onSyncNow}
                aria-label="Actualiser les données"
                title={
                  lastRefreshedAt
                    ? `Actualiser en direct (auto toutes les 5 min) · Dernière : ${lastRefreshedAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
                    : 'Actualiser les données en direct (auto toutes les 5 min)'
                }
                className="min-h-[40px] min-w-[40px] px-2.5 sm:px-3 rounded-xl border border-slate-200 hover:bg-slate-50 disabled:opacity-60 text-slate-700 inline-flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 shrink-0 ${isSyncing ? 'animate-spin text-blue-600' : ''}`} />
                <span className="hidden sm:inline">
                  {isSyncing ? 'Actualisation…' : 'Actualiser'}
                </span>
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowNotifs((v) => !v)}
                aria-label="Notifications"
                className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifs.length > 0 && (
                  <span className="text-xs font-bold text-red-600 tabular-nums">
                    {unreadNotifs.length}
                  </span>
                )}
              </button>

              {showNotifs && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-2xl shadow-lg p-4 z-50">
                  <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100">
                    <span className="text-xs font-semibold text-slate-900">
                      Notifications & Alertes ({unreadNotifs.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowNotifs(false)}
                      className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  {unreadNotifs.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      Aucune nouvelle notification.
                    </p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                      {unreadNotifs.map((n) => (
                        <div key={n.id} className="py-2.5 flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                            <p className="text-xs text-slate-600 mt-0.5">{n.body}</p>
                            <p className="text-[10px] text-slate-400 mt-1 tabular-nums">
                              {toDateFromFirestore(n.createdAt).toLocaleTimeString('fr-FR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void onMarkNotifRead(n)}
                            className="text-[11px] font-medium text-blue-600 hover:text-blue-700 shrink-0 cursor-pointer"
                          >
                            Lu
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onSelectTab('prospection')}
              className="hidden sm:inline-flex min-h-[40px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-xl items-center whitespace-nowrap shrink-0 cursor-pointer"
            >
              Nouvelle prospection
            </button>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-10 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar (64px height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 items-center">
        {[
          { id: 'dashboard' as NavTab, label: 'Accueil', icon: LayoutDashboard },
          { id: 'clients' as NavTab, label: 'Clients', icon: Users },
          { id: 'prospection' as NavTab, label: 'Prospects', icon: Compass },
          { id: 'achat_direct' as NavTab, label: 'Achats', icon: ShoppingBag },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setShowMobileSheet(false);
              }}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                active ? 'text-blue-600' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium tracking-tight">{item.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setShowMobileSheet((v) => !v)}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
            showMobileSheet || ['taches', 'analytics', 'messages', 'admin'].includes(activeTab)
              ? 'text-blue-600'
              : 'text-slate-500'
          }`}
        >
          <Menu className="w-5 h-5" />
          <span className="text-[10px] font-medium tracking-tight">Plus</span>
        </button>
      </nav>

      {/* Mobile Bottom Sheet for secondary navigation */}
      {showMobileSheet && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end"
          onClick={() => setShowMobileSheet(false)}
        >
          <div
            className="w-full bg-white rounded-t-3xl p-5 pb-8 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-slate-300 rounded-full mx-auto mb-4" />
            {[
              { id: 'taches' as NavTab, label: 'Tâches & Rappels de RDV', icon: CheckSquare },
              { id: 'analytics' as NavTab, label: 'Analytique Hebdomadaire', icon: BarChart3 },
              { id: 'messages' as NavTab, label: 'Messagerie Interne', icon: MessageSquare },
              ...(profile.role === 'admin'
                ? [{ id: 'admin' as NavTab, label: 'Administration & Comptes', icon: Shield }]
                : []),
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectTab(item.id);
                    setShowMobileSheet(false);
                  }}
                  className="w-full min-h-[48px] px-4 rounded-xl flex items-center gap-3 text-sm font-medium text-slate-800 hover:bg-slate-100 cursor-pointer"
                >
                  <Icon className="w-5 h-5 text-slate-600" />
                  {item.label}
                </button>
              );
            })}

            {!isInstalled && (isInstallable || isIOS) && (
              <button
                type="button"
                onClick={() => {
                  setShowMobileSheet(false);
                  if (isInstallable) void install();
                  else setShowIOSGuide(true);
                }}
                className="w-full min-h-[48px] px-4 rounded-xl flex items-center gap-3 text-sm font-medium text-blue-600 hover:bg-blue-50 cursor-pointer"
              >
                <Download className="w-5 h-5" />
                Installer sur l&apos;écran d&apos;accueil
              </button>
            )}

            <button
              type="button"
              onClick={onSignOut}
              className="w-full min-h-[48px] px-4 rounded-xl flex items-center gap-3 text-sm font-medium text-red-600 hover:bg-red-50 cursor-pointer"
            >
              <LogOut className="w-5 h-5" />
              Se déconnecter
            </button>
          </div>
        </div>
      )}

      {/* iOS PWA install instructions */}
      {showIOSGuide && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl p-6">
            <h3 className="text-base font-bold text-slate-900">Installer sur iPhone / iPad</h3>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              1. Touchez le bouton <strong>Partager</strong> dans Safari.
              <br />
              2. Sélectionnez <strong>Sur l&apos;écran d&apos;accueil</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 w-full min-h-[44px] bg-slate-900 text-white text-sm font-medium rounded-xl cursor-pointer"
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {/* Offline / Reconnect / Syncing / Success Banner */}
      {!isOnline ? (
        <div className="fixed bottom-20 lg:bottom-4 left-4 z-50 px-3.5 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-medium shadow-md inline-flex items-center gap-2 max-w-[calc(100%-2rem)]">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            Mode hors ligne
            {pendingCount > 0
              ? ` — ${pendingCount} modification${pendingCount > 1 ? 's' : ''} en attente`
              : ' — Synchronisation automatique à la reconnexion'}
          </span>
        </div>
      ) : needsReauthForSync && pendingCount > 0 && onReconnectForSync ? (
        <div className="fixed bottom-20 lg:bottom-4 left-4 z-50 px-3.5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-medium shadow-md flex items-center gap-3 max-w-[calc(100%-2rem)]">
          <span>
            Connexion rétablie — {pendingCount} modification{pendingCount > 1 ? 's' : ''} prête
            {pendingCount > 1 ? 's' : ''} à synchroniser.
          </span>
          <button
            type="button"
            onClick={onReconnectForSync}
            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            Se reconnecter
          </button>
        </div>
      ) : isSyncing ? (
        <div className="fixed bottom-20 lg:bottom-4 left-4 z-50 px-3.5 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-medium shadow-md inline-flex items-center gap-2 max-w-[calc(100%-2rem)]">
          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>Synchronisation des modifications hors ligne…</span>
        </div>
      ) : syncNotice ? (
        <div className="fixed bottom-20 lg:bottom-4 left-4 z-50 px-3.5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-medium shadow-md inline-flex items-center gap-2 max-w-[calc(100%-2rem)]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{syncNotice}</span>
          {onDismissSyncNotice && (
            <button
              type="button"
              onClick={onDismissSyncNotice}
              className="p-0.5 text-emerald-100 hover:text-white shrink-0 cursor-pointer"
              aria-label="Fermer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      ) : null}

      {/* Live Push Alert Toast */}
      {liveToast && (
        <div className="fixed top-16 right-4 z-50 max-w-sm w-[calc(100%-2rem)] bg-slate-900 text-white rounded-2xl p-4 shadow-xl border border-slate-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-blue-300">
              {liveToast.category === 'alerte_urgente'
                ? 'Alerte urgente'
                : liveToast.category === 'rappel_rdv'
                  ? 'Rappel rendez-vous'
                  : 'Nouveau message'}
            </p>
            <p className="text-sm font-semibold mt-0.5 truncate">{liveToast.title}</p>
            <p className="text-xs text-slate-300 mt-0.5 line-clamp-2">{liveToast.body}</p>
          </div>
          <button
            type="button"
            onClick={onDismissToast}
            className="p-1 text-slate-400 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
