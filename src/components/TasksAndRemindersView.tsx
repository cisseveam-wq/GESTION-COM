import React, { useMemo, useState } from 'react';
import { BellRing, Calendar, CheckCircle2, Clock, MapPin, Plus, User as UserIcon } from 'lucide-react';
import { apiFetch } from '../lib/apiClient';
import { SalesTask, TaskPriority, TaskType, UserProfile } from '../types';
import { clampText, FIELD_LIMITS } from '../lib/validation';
import { getPushPermission, requestPushPermission, triggerBrowserNotification } from '../lib/notifications';

interface TasksAndRemindersViewProps {
  profile: UserProfile;
  users?: UserProfile[];
  tasks: SalesTask[];
  storageMode?: 'firestore' | 'backend';
  onRefresh?: () => Promise<void>;
  onSendRealtimePushAlert: (title: string, body: string, category: string) => void;
}

export const TasksAndRemindersView: React.FC<TasksAndRemindersViewProps> = ({
  profile,
  users = [],
  tasks,
  onRefresh,
  onSendRealtimePushAlert,
}) => {
  const isAdmin = profile.role === 'admin';
  const [filter, setFilter] = useState<'active' | 'done'>('active');
  const [commercialFilter, setCommercialFilter] = useState<string>('all');
  const [title, setTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [dueDate, setDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueTime, setDueTime] = useState('09:30');
  const [location, setLocation] = useState('');
  const [type, setType] = useState<TaskType>('rendez_vous');
  const [priority, setPriority] = useState<TaskPriority>('haute');
  const [saving, setSaving] = useState(false);
  const [pushPerm, setPushPerm] = useState(getPushPermission());

  const ownerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    users.forEach((u) => {
      map.set(u.uid, u.displayName || u.email || 'Commercial');
    });
    return map;
  }, [users]);

  const commercialOptions = useMemo(() => {
    const ids = new Set<string>();
    users.filter((u) => u.role === 'commercial').forEach((u) => ids.add(u.uid));
    tasks.forEach((t) => {
      if (t.ownerId) ids.add(t.ownerId);
    });
    return Array.from(ids)
      .map((uid) => ({ uid, name: ownerNameMap.get(uid) || 'Commercial' }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [users, tasks, ownerNameMap]);

  const myTasks = useMemo(() => {
    const base = isAdmin
      ? tasks
      : tasks.filter((t) => t.ownerId === profile.uid);
    return base.filter((t) => {
      if (isAdmin && commercialFilter !== 'all' && t.ownerId !== commercialFilter) return false;
      return filter === 'active' ? t.status !== 'terminee' : t.status === 'terminee';
    });
  }, [tasks, isAdmin, profile.uid, commercialFilter, filter]);

  async function handleEnablePush() {
    const res = await requestPushPermission();
    setPushPerm(res);
    if (res === 'granted') {
      void triggerBrowserNotification(
        'Rappels push activés',
        'Vous recevrez des notifications pour vos rendez-vous, alertes urgentes et messages.'
      );
    }
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      const payload = {
        title: clampText(title, FIELD_LIMITS.taskTitle),
        clientName: clampText(clientName, FIELD_LIMITS.contactName),
        dueDate: clampText(dueDate, FIELD_LIMITS.prospectingDate),
        dueTime: clampText(dueTime, FIELD_LIMITS.prospectingTime),
        location: clampText(location, FIELD_LIMITS.address),
        type,
        priority,
      };
      await apiFetch('/api/tasks', {
        method: 'POST',
        body: JSON.stringify(payload),
        queueOffline: true,
        offlineLabel: `Nouvelle tâche : ${payload.title}`,
        tempEntity: 'tasks',
      });
      await onRefresh?.();
      setTitle('');
      setClientName('');
      setLocation('');
    } catch {
      // ignore non-blocking error
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleDone(task: SalesTask) {
    if (task.status === 'terminee') return;
    try {
      await apiFetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'terminee' }),
        queueOffline: true,
        offlineLabel: `Terminer tâche : ${task.title}`,
      });
      await onRefresh?.();
    } catch {
      // ignore non-blocking error
    }
  }

  async function handleTriggerReminderNow(task: SalesTask) {
    const body = `${task.title}${task.clientName ? ` · ${task.clientName}` : ''} (${task.dueDate} ${task.dueTime || ''})`;
    void triggerBrowserNotification('Rappel de rendez-vous', body, task.id);
    onSendRealtimePushAlert('Rappel de rendez-vous', body, 'rappel_rdv');

    try {
      await apiFetch('/api/notifications', {
        method: 'POST',
        body: JSON.stringify({
          recipientId: profile.uid,
          category: 'rappel_rdv',
          title: 'Rappel de rendez-vous',
          body: clampText(body, FIELD_LIMITS.notifBody),
        }),
        queueOffline: true,
        offlineLabel: 'Rappel de rendez-vous',
        tempEntity: 'notifications',
      });
      if (!task.reminderNotified && task.status !== 'terminee') {
        await apiFetch(`/api/tasks/${encodeURIComponent(task.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ reminderNotified: true }),
          queueOffline: true,
          offlineLabel: 'Rappel tâche notifié',
        });
      }
      await onRefresh?.();
    } catch {
      // ignore non-blocking error
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Tâches & Rappels de Rendez-vous
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Planifiez vos relances commerciales et recevez des notifications push avant chaque rendez-vous.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleEnablePush()}
          className={`min-h-[42px] px-4 py-2 text-xs font-medium rounded-xl inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer ${
            pushPerm === 'granted'
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : 'bg-slate-900 text-white hover:bg-slate-800'
          }`}
        >
          <BellRing className="w-4 h-4" />
          {pushPerm === 'granted'
            ? 'Notifications push actives'
            : 'Activer les rappels push'}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleCreateTask}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
            <Plus className="w-4 h-4 text-blue-600" />
            <h2 className="text-base font-semibold text-slate-900">
              Nouveau rendez-vous ou relance
            </h2>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Objet *
            </label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. Rendez-vous signature contrat"
              className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Client concerné
              </label>
              <input
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Entreprise ou contact"
                className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Lieu
              </label>
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Adresse ou Visio"
                className="w-full min-h-[44px] px-3.5 border border-slate-300 rounded-xl text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Heure</label>
              <input
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as TaskType)}
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm bg-white"
              >
                <option value="rendez_vous">Rendez-vous</option>
                <option value="relance">Relance client</option>
                <option value="proposition">Envoi proposition</option>
                <option value="interne">Tâche interne</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Priorité</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full min-h-[44px] px-3 border border-slate-300 rounded-xl text-sm bg-white"
              >
                <option value="normale">Normale</option>
                <option value="haute">Haute</option>
                <option value="urgente">Urgente</option>
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[46px] px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-xl cursor-pointer"
          >
            {saving ? 'Ajout…' : 'Planifier'}
          </button>
        </form>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <h2 className="text-base font-semibold text-slate-900">Agenda & Suivi</h2>
            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && (
                <select
                  value={commercialFilter}
                  onChange={(e) => setCommercialFilter(e.target.value)}
                  className="min-h-[34px] px-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-medium text-slate-700"
                >
                  <option value="all">Tous les commerciaux</option>
                  {commercialOptions.map((c) => (
                    <option key={c.uid} value={c.uid}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="inline-flex p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setFilter('active')}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    filter === 'active' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  À traiter
                </button>
                <button
                  type="button"
                  onClick={() => setFilter('done')}
                  className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                    filter === 'done' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Terminées
                </button>
              </div>
            </div>
          </div>

          {myTasks.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              {filter === 'active'
                ? 'Aucune tâche en attente.'
                : 'Aucune tâche clôturée pour l’instant.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {myTasks.map((t) => (
                <div key={t.id} className="py-3.5 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      disabled={t.status === 'terminee'}
                      onClick={() => void handleToggleDone(t)}
                      className={`mt-0.5 p-1 rounded-lg transition-colors cursor-pointer ${
                        t.status === 'terminee'
                          ? 'text-emerald-600'
                          : 'text-slate-400 hover:text-emerald-600'
                      }`}
                    >
                      <CheckCircle2 className="w-5 h-5" />
                    </button>
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-medium ${
                          t.status === 'terminee'
                            ? 'line-through text-slate-400'
                            : 'text-slate-900'
                        }`}
                      >
                        {t.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 mt-1 tabular-nums">
                        {isAdmin && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-100 text-[11px] font-medium">
                            <UserIcon className="w-3 h-3" />
                            {ownerNameMap.get(t.ownerId) || 'Commercial'}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          {t.dueDate}
                        </span>
                        {t.dueTime && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {t.dueTime}
                          </span>
                        )}
                        {t.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5" />
                            {t.location}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {t.status !== 'terminee' && (
                    <button
                      type="button"
                      onClick={() => void handleTriggerReminderNow(t)}
                      className="px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Rappel push
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
