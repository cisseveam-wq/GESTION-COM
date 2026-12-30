import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/apiClient';

export interface AdminAccountItem {
  id: string;
  login: string;
  displayName: string;
  status: 'active' | 'suspended';
  isRoot?: boolean;
  createdBy: string;
  createdAt?: string | null;
}

interface AdminAccountsPanelProps {
  currentAdminUid: string;
  onRefreshWorkspace?: () => Promise<void>;
}

const STATUS_BADGE: Record<
  AdminAccountItem['status'],
  { label: string; cls: string }
> = {
  active: {
    label: 'Actif',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  suspended: {
    label: 'Suspendu',
    cls: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

export const AdminAccountsPanel: React.FC<AdminAccountsPanelProps> = ({
  currentAdminUid,
  onRefreshWorkspace,
}) => {
  const [admins, setAdmins] = useState<AdminAccountItem[]>([]);
  const [tableReady, setTableReady] = useState(true);
  const [loading, setLoading] = useState(true);

  const [login, setLogin] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [resetTarget, setResetTarget] = useState<AdminAccountItem | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [showNewPass, setShowNewPass] = useState(false);
  const [savingPass, setSavingPass] = useState(false);

  const loadAdmins = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        admins: AdminAccountItem[];
        tableReady: boolean;
      }>('/api/admin/admins');
      setAdmins(res.admins || []);
      setTableReady(res.tableReady !== false);
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Impossible de charger les comptes administrateurs.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAdmins();
  }, [loadAdmins]);

  async function handleCreateAdmin(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    if (!login.trim() || !displayName.trim() || password.length < 6) {
      setFeedback({
        type: 'error',
        text: 'Renseignez le login, le nom et un mot de passe de 6 caractères minimum.',
      });
      return;
    }

    setCreating(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/admins', {
        method: 'POST',
        body: JSON.stringify({
          login: login.trim(),
          displayName: displayName.trim(),
          password,
        }),
      });
      setLogin('');
      setDisplayName('');
      setPassword('');
      setFeedback({
        type: 'success',
        text: res.message,
      });
      await loadAdmins();
      await onRefreshWorkspace?.();
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Erreur lors de la création du compte administrateur.',
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleSuspend(item: AdminAccountItem) {
    if (item.isRoot) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      const nextStatus = item.status === 'active' ? 'suspended' : 'active';
      await apiFetch(`/api/admin/admins/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setFeedback({
        type: 'success',
        text:
          nextStatus === 'suspended'
            ? `Compte administrateur "${item.displayName}" suspendu.`
            : `Compte administrateur "${item.displayName}" réactivé.`,
      });
      await loadAdmins();
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Erreur de mise à jour du statut.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: AdminAccountItem) {
    if (item.isRoot) return;
    setBusyId(item.id);
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/admins/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
      });
      setFeedback({
        type: 'success',
        text: `Compte administrateur "${item.displayName}" supprimé.`,
      });
      await loadAdmins();
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Impossible de supprimer ce compte.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveNewPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget || newPassword.length < 6) {
      setFeedback({
        type: 'error',
        text: 'Le nouveau mot de passe doit contenir au moins 6 caractères.',
      });
      return;
    }
    setSavingPass(true);
    setFeedback(null);
    try {
      await apiFetch(`/api/admin/admins/${encodeURIComponent(resetTarget.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ newPassword }),
      });
      setFeedback({
        type: 'success',
        text: `Mot de passe mis à jour pour l'administrateur "${resetTarget.displayName}".`,
      });
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Erreur lors du changement de mot de passe.',
      });
    } finally {
      setSavingPass(false);
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-slate-900" />
            <h2 className="text-base font-semibold text-slate-900">
              Comptes Administrateurs
            </h2>
          </div>
          <p className="text-xs text-slate-600 mt-0.5">
            Créez plusieurs comptes administrateurs avec login, nom et mot de passe. Chaque compte créé est actif immédiatement.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAdmins()}
          disabled={loading}
          className="min-h-[38px] px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg inline-flex items-center gap-1 cursor-pointer shrink-0 self-start sm:self-auto"
          title="Actualiser la liste"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="p-6 space-y-5">
        {!tableReady && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed space-y-1">
            <p className="font-semibold flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              Table Supabase à ajouter pour activer les comptes administrateurs multiples
            </p>
            <p>
              Exécutez une seule fois le bloc{' '}
              <span className="font-mono">admin_accounts</span> de{' '}
              <span className="font-mono">supabase/schema.sql</span> dans{' '}
              <strong>Supabase → SQL Editor</strong>, puis cliquez sur Actualiser.
            </p>
          </div>
        )}

        {feedback && (
          <div
            className={`p-3.5 rounded-xl border text-xs leading-relaxed flex items-start gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <form
          onSubmit={(e) => void handleCreateAdmin(e)}
          className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-slate-50/70 border border-slate-200 rounded-xl p-4"
        >
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Login administrateur *
            </label>
            <input
              required
              disabled={!tableReady}
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              placeholder="Ex. Admin.Nord"
              className="w-full min-h-[42px] px-3 bg-white border border-slate-300 rounded-xl text-sm disabled:bg-slate-100"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nom complet *
            </label>
            <input
              required
              disabled={!tableReady}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Ex. Kouamé Laurent"
              className="w-full min-h-[42px] px-3 bg-white border border-slate-300 rounded-xl text-sm disabled:bg-slate-100"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Mot de passe * (6+ car.)
            </label>
            <div className="relative">
              <input
                type={showPass ? 'text' : 'password'}
                required
                minLength={6}
                disabled={!tableReady}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mot de passe initial"
                className="w-full min-h-[42px] pl-3 pr-10 bg-white border border-slate-300 rounded-xl text-sm disabled:bg-slate-100"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label={showPass ? 'Masquer' : 'Afficher'}
              >
                {showPass ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={creating || !tableReady}
              className="w-full min-h-[42px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs sm:text-sm font-medium rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              {creating ? 'Création…' : 'Créer le compte'}
            </button>
          </div>
        </form>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Administrateur</th>
                <th className="py-3 px-4">Login</th>
                <th className="py-3 px-4">Statut</th>
                <th className="py-3 px-4">Créé le</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-8 text-center text-xs text-slate-500"
                  >
                    Chargement des comptes administrateurs…
                  </td>
                </tr>
              ) : admins.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-8 text-center text-xs text-slate-500"
                  >
                    Aucun compte administrateur trouvé.
                  </td>
                </tr>
              ) : (
                admins.map((adm) => {
                  const badge = STATUS_BADGE[adm.status] || STATUS_BADGE.active;
                  const isSelf = adm.id === currentAdminUid;
                  return (
                    <tr key={adm.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <Shield
                            className={`w-4 h-4 shrink-0 ${
                              adm.isRoot ? 'text-slate-900' : 'text-blue-600'
                            }`}
                          />
                          <div>
                            <p className="font-medium text-slate-900">
                              {adm.displayName}
                              {isSelf ? (
                                <span className="ml-1.5 text-[10px] font-medium text-slate-500">
                                  (vous)
                                </span>
                              ) : null}
                            </p>
                            {adm.isRoot && (
                              <p className="text-[11px] text-slate-500">
                                Administrateur principal
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-800">
                        {adm.login}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${badge.cls}`}
                        >
                          {adm.isRoot ? 'Actif (Principal)' : badge.label}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {adm.createdAt
                          ? new Date(adm.createdAt).toLocaleDateString('fr-FR')
                          : '—'}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {!adm.isRoot && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === adm.id}
                                onClick={() => {
                                  setResetTarget(adm);
                                  setNewPassword('');
                                }}
                                className="px-2.5 py-1.5 text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                                title="Modifier le mot de passe"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                Mot de passe
                              </button>
                              {!isSelf && (
                                <button
                                  type="button"
                                  disabled={busyId === adm.id}
                                  onClick={() => void handleToggleSuspend(adm)}
                                  className="px-2.5 py-1.5 text-xs font-medium bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-lg cursor-pointer"
                                >
                                  {adm.status === 'active'
                                    ? 'Suspendre'
                                    : 'Réactiver'}
                                </button>
                              )}
                              {!isSelf && (
                                <button
                                  type="button"
                                  disabled={busyId === adm.id}
                                  onClick={() => void handleDelete(adm)}
                                  className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                                  title="Supprimer ce compte administrateur"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {resetTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSaveNewPassword(e)}
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Modifier le mot de passe administrateur
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Compte :{' '}
                  <strong className="text-slate-800">
                    {resetTarget.displayName}
                  </strong>{' '}
                  ({resetTarget.login})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Fermer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nouveau mot de passe (6 caractères minimum)
              </label>
              <div className="relative">
                <input
                  type={showNewPass ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Nouveau mot de passe"
                  className="w-full min-h-[44px] pl-3.5 pr-10 border border-slate-300 rounded-xl text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPass((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showNewPass ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="min-h-[40px] px-4 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-xl cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={savingPass}
                className="min-h-[40px] px-4 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-xl cursor-pointer"
              >
                {savingPass ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};
