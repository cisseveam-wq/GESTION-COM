import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Shield,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import {
  BACKEND_UNREACHABLE_MESSAGE,
  isHtmlContentType,
  resolveApiUrl,
} from '../lib/apiBase';
import { UserProfile } from '../types';

interface AuthAnd2FAGateProps {
  onAuthenticated: (token: string, profile: UserProfile, portal: 'admin' | 'commercial') => void;
  onPortalSelected?: (portal: 'admin' | 'commercial') => void;
}

interface AdminStatusResponse {
  envConfigured: boolean;
  initialized: boolean;
  schemaReady?: boolean;
  supabaseHost?: string | null;
  expectedLogin: string;
}

export const AuthAnd2FAGate: React.FC<AuthAnd2FAGateProps> = ({
  onAuthenticated,
  onPortalSelected,
}) => {
  const [selectedMenu, setSelectedMenu] = useState<'admin' | 'commercial'>('admin');
  const [adminStatus, setAdminStatus] = useState<AdminStatusResponse | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [apiUnavailable, setApiUnavailable] = useState(false);

  // Admin login / first-run setup fields
  const [adminLogin, setAdminLogin] = useState('Admin');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirm, setAdminConfirm] = useState('');
  const [showAdminPass, setShowAdminPass] = useState(false);

  // Commercial login fields (name + password created by admin)
  const [commercialName, setCommercialName] = useState('');
  const [commercialPassword, setCommercialPassword] = useState('');
  const [showComPass, setShowComPass] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/auth/admin-status'));
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('application/json')) {
          throw new Error(BACKEND_UNREACHABLE_MESSAGE);
        }
        const data = (await res.json()) as AdminStatusResponse;
        if (!cancelled) {
          setApiUnavailable(false);
          setAdminStatus(data);
          if (data.expectedLogin) {
            setAdminLogin(data.expectedLogin);
          }
        }
      } catch {
        if (!cancelled) {
          setApiUnavailable(true);
          setAdminStatus({
            envConfigured: false,
            initialized: true,
            expectedLogin: 'Admin',
          });
        }
      } finally {
        if (!cancelled) setCheckingStatus(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleAdminSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    const loginClean = adminLogin.trim();
    if (!loginClean || !adminPassword) {
      setErrorMsg('Veuillez saisir votre identifiant et votre mot de passe.');
      return;
    }

    const isBootstrap = adminStatus !== null && !adminStatus.initialized;
    if (isBootstrap) {
      if (adminPassword.length < 6) {
        setErrorMsg('Le mot de passe administrateur doit contenir au moins 6 caractères.');
        return;
      }
      if (adminPassword !== adminConfirm) {
        setErrorMsg('Les deux mots de passe ne correspondent pas.');
        return;
      }
    }

    setSubmitting(true);
    onPortalSelected?.('admin');
    try {
      const endpoint = isBootstrap ? '/api/auth/admin-bootstrap' : '/api/auth/admin-login';
      const res = await fetch(resolveApiUrl(endpoint), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: loginClean, password: adminPassword }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (isHtmlContentType(contentType) || !contentType.includes('application/json')) {
        setApiUnavailable(true);
        throw new Error(BACKEND_UNREACHABLE_MESSAGE);
      }
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        profile?: UserProfile;
        error?: string;
      };
      if (!res.ok || !data.token || !data.profile) {
        throw new Error(data.error || 'Identifiant ou mot de passe administrateur invalide.');
      }
      setApiUnavailable(false);
      onAuthenticated(data.token, data.profile, 'admin');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur de connexion administrateur.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCommercialSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    const nameClean = commercialName.trim();
    if (!nameClean || !commercialPassword) {
      setErrorMsg('Veuillez saisir votre nom de commercial et votre mot de passe.');
      return;
    }

    setSubmitting(true);
    onPortalSelected?.('commercial');
    try {
      const res = await fetch(resolveApiUrl('/api/auth/commercial-login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: nameClean, password: commercialPassword }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (isHtmlContentType(contentType) || !contentType.includes('application/json')) {
        setApiUnavailable(true);
        throw new Error(BACKEND_UNREACHABLE_MESSAGE);
      }
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        profile?: UserProfile;
        error?: string;
      };
      if (!res.ok || !data.token || !data.profile) {
        throw new Error(data.error || 'Nom ou mot de passe commercial invalide.');
      }
      setApiUnavailable(false);
      onAuthenticated(data.token, data.profile, 'commercial');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur de connexion commercial.');
    } finally {
      setSubmitting(false);
    }
  }

  const isBootstrap = adminStatus !== null && !adminStatus.initialized;

  return (
    <div className="min-h-screen bg-slate-50 grid grid-cols-1 lg:grid-cols-12 items-stretch">
      {/* Left Architectural Editorial Column */}
      <div className="hidden lg:block lg:col-span-6 relative overflow-hidden bg-slate-900">
        <img
          src="/src/assets/images/login_workspace_architecture_1795866868141.jpg"
          alt="Espace de direction — Gestion et suivi des commerciaux"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/20" />
        <div className="absolute inset-x-0 bottom-0 p-12 text-white">
          <p className="text-xs font-medium tracking-wide text-blue-300 mb-3">
            Gestion et suivi des commerciaux · TajPlast
          </p>
          <h1 className="text-3xl font-bold leading-tight text-white max-w-xl">
            Pilotage direction, comptes commerciaux et suivi terrain en temps réel.
          </h1>
          <p className="mt-4 text-sm text-slate-300 max-w-lg leading-relaxed">
            Accès par identifiant et mot de passe sécurisé, gestion des clients (code client &amp; import Excel), commandes et soldes en FCFA, prospections terrain, mode hors ligne avec synchronisation automatique et rapports IA.
          </p>
          <div className="mt-8 grid grid-cols-3 gap-6 pt-6 border-t border-white/15 max-w-lg">
            <div>
              <p className="text-lg font-semibold tabular-nums text-white">2 Portails</p>
              <p className="text-xs text-slate-300 mt-0.5">Admin &amp; Commercial</p>
            </div>
            <div>
              <p className="text-lg font-semibold tabular-nums text-white">Hors ligne</p>
              <p className="text-xs text-slate-300 mt-0.5">Synchro automatique</p>
            </div>
            <div>
              <p className="text-lg font-semibold tabular-nums text-white">Suivi FCFA</p>
              <p className="text-xs text-slate-300 mt-0.5">Paiements &amp; soldes</p>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication Portal Column */}
      <div className="lg:col-span-6 flex items-center justify-center p-5 sm:p-10 lg:p-16">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-7 sm:p-8 space-y-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold tracking-tight text-slate-900">
                Gestion et suivi des commerciaux
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {selectedMenu === 'admin'
                  ? 'Connexion direction avec identifiant et mot de passe'
                  : 'Connexion avec votre nom et mot de passe commercial'}
              </p>
            </div>
            <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0" />
          </div>

          <div
            role="tablist"
            aria-label="Portails d'accès"
            className="grid grid-cols-2 p-1 bg-slate-100 rounded-xl gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedMenu === 'admin'}
              onClick={() => {
                setSelectedMenu('admin');
                setErrorMsg(null);
              }}
              className={`min-h-[44px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                selectedMenu === 'admin'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Shield className="w-4 h-4 shrink-0" />
              Administrateur
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={selectedMenu === 'commercial'}
              onClick={() => {
                setSelectedMenu('commercial');
                setErrorMsg(null);
              }}
              className={`min-h-[44px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                selectedMenu === 'commercial'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Briefcase className="w-4 h-4 shrink-0" />
              Commercial
            </button>
          </div>

          {apiUnavailable && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed space-y-1">
              <p className="font-semibold">Serveur backend Node.js non détecté</p>
              <p>
                {BACKEND_UNREACHABLE_MESSAGE}
              </p>
            </div>
          )}

          {!apiUnavailable && adminStatus?.schemaReady === false && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed space-y-1">
              <p className="font-semibold">Initialisation des tables Supabase requise</p>
              <p>
                Connexion établie avec{' '}
                <span className="font-mono font-medium">
                  {adminStatus.supabaseHost || 'Supabase Taj-Gestion'}
                </span>
                , mais les tables ne sont pas encore créées. Exécutez une seule fois le script{' '}
                <span className="font-mono">supabase/schema.sql</span> dans{' '}
                <strong>Supabase → SQL Editor</strong>, puis rechargez la page.
              </p>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
              {errorMsg}
            </div>
          )}

          {selectedMenu === 'admin' ? (
            <form onSubmit={(e) => void handleAdminSubmit(e)} className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {isBootstrap ? 'Initialiser le compte Administrateur' : 'Portail Administrateur'}
                </h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  {isBootstrap
                    ? "Première ouverture : définissez le mot de passe administrateur (haché et protégé côté serveur)."
                    : "Saisissez votre login administrateur et votre mot de passe pour piloter l'équipe commerciale."}
                </p>
              </div>

              <div>
                <label
                  htmlFor="admin-login-input"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Login administrateur
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="admin-login-input"
                    type="text"
                    autoComplete="username"
                    required
                    value={adminLogin}
                    onChange={(e) => setAdminLogin(e.target.value)}
                    placeholder="Admin"
                    className="w-full min-h-[44px] pl-10 pr-3 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="admin-password-input"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Mot de passe
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="admin-password-input"
                    type={showAdminPass ? 'text' : 'password'}
                    autoComplete={isBootstrap ? 'new-password' : 'current-password'}
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Mot de passe administrateur"
                    className="w-full min-h-[44px] pl-10 pr-11 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showAdminPass ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  >
                    {showAdminPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {isBootstrap && (
                <div>
                  <label
                    htmlFor="admin-confirm-input"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Confirmer le mot de passe
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="admin-confirm-input"
                      type={showAdminPass ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={adminConfirm}
                      onChange={(e) => setAdminConfirm(e.target.value)}
                      placeholder="Répéter le mot de passe"
                      className="w-full min-h-[44px] pl-10 pr-3 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || checkingStatus}
                className="w-full min-h-[46px] px-4 py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-medium rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Shield className="w-4 h-4" />
                {submitting
                  ? 'Vérification…'
                  : isBootstrap
                    ? 'Enregistrer et ouvrir Admin'
                    : 'Se connecter (Administrateur)'}
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleCommercialSubmit(e)} className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">Portail Commercial</h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  Connectez-vous avec votre nom complet et le mot de passe créé par votre administrateur.
                </p>
              </div>

              <div>
                <label
                  htmlFor="commercial-name-input"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Nom du commercial
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="commercial-name-input"
                    type="text"
                    autoComplete="username"
                    required
                    value={commercialName}
                    onChange={(e) => setCommercialName(e.target.value)}
                    placeholder="Ex. Kouadio Jean"
                    className="w-full min-h-[44px] pl-10 pr-3 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="commercial-password-input"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Mot de passe
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="commercial-password-input"
                    type={showComPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={commercialPassword}
                    onChange={(e) => setCommercialPassword(e.target.value)}
                    placeholder="Mot de passe fourni par l'administrateur"
                    className="w-full min-h-[44px] pl-10 pr-11 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowComPass((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showComPass ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  >
                    {showComPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[46px] px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium rounded-xl inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Briefcase className="w-4 h-4" />
                {submitting ? 'Connexion en cours…' : 'Se connecter (Commercial)'}
              </button>
            </form>
          )}

          <p className="text-[11px] text-slate-500 text-center leading-relaxed">
            Mots de passe chiffrés côté serveur (scrypt) et sessions sécurisées par jeton signé.
          </p>
        </div>
      </div>
    </div>
  );
};
