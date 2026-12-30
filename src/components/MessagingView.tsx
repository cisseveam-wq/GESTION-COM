import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Hash, Lock, Send, User } from 'lucide-react';
import { apiFetch } from '../lib/apiClient';
import { ChatMessage, UserProfile } from '../types';
import { clampText, FIELD_LIMITS, generateDocId, toDateFromFirestore } from '../lib/validation';

interface MessagingViewProps {
  profile: UserProfile;
  users: UserProfile[];
  messages: ChatMessage[];
  onlineUserIds: string[];
  storageMode?: 'firestore' | 'backend';
  onRefresh?: () => Promise<void>;
  onSendWsMessage: (payload: {
    id: string;
    channelId: string;
    recipientId: string;
    content: string;
  }) => void;
}

export const MessagingView: React.FC<MessagingViewProps> = ({
  profile,
  users,
  messages,
  onlineUserIds,
  onRefresh,
  onSendWsMessage,
}) => {
  const [activeTarget, setActiveTarget] = useState<'all' | string>('all');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  const colleagues = useMemo(
    () => users.filter((u) => u.uid !== profile.uid && u.status === 'active'),
    [users, profile.uid]
  );

  const activeRecipient = colleagues.find((c) => c.uid === activeTarget) || null;

  const channelId = useMemo(() => {
    if (activeTarget === 'all') return 'general';
    const pair = [profile.uid, activeTarget].sort();
    return `dm_${pair[0]}_${pair[1]}`.slice(0, FIELD_LIMITS.id);
  }, [activeTarget, profile.uid]);

  const threadMessages = useMemo(() => {
    return messages
      .filter((m) => m.channelId === channelId)
      .sort(
        (a, b) =>
          toDateFromFirestore(a.createdAt).getTime() -
          toDateFromFirestore(b.createdAt).getTime()
      );
  }, [messages, channelId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [threadMessages.length, channelId]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const content = clampText(draft, FIELD_LIMITS.chatContent);
    if (!content) return;

    setSending(true);
    const id = generateDocId('msg');
    setDraft('');

    try {
      await apiFetch('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          id,
          channelId,
          recipientId: activeTarget,
          content,
        }),
        queueOffline: true,
        offlineLabel: 'Envoi de message',
        tempId: id,
        tempEntity: 'messages',
      });
      await onRefresh?.();
      onSendWsMessage({
        id,
        channelId,
        recipientId: activeTarget,
        content,
      });
    } catch {
      // ignore non-blocking send error
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Messagerie Instantanée Sécurisée
        </h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Échanges chiffrés en temps réel avec notifications push à chaque nouveau message.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[540px] max-h-[72vh]">
        {/* Channels & Direct Messages sidebar */}
        <aside className="md:col-span-4 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/50 p-4 overflow-y-auto">
          <p className="text-xs font-semibold text-slate-500 px-2 mb-2">
            Canaux d&apos;équipe
          </p>
          <button
            type="button"
            onClick={() => setActiveTarget('all')}
            className={`w-full min-h-[44px] px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-sm font-medium transition-colors cursor-pointer ${
              activeTarget === 'all'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Hash className="w-4 h-4 shrink-0" />
            <span className="truncate">Canal Général Équipe</span>
          </button>

          <p className="text-xs font-semibold text-slate-500 px-2 mt-6 mb-2">
            Messages directs ({colleagues.length})
          </p>
          <div className="space-y-1">
            {colleagues.length === 0 ? (
              <p className="text-xs text-slate-400 px-2 py-2">
                Aucun autre collaborateur actif pour le moment.
              </p>
            ) : (
              colleagues.map((col) => {
                const isOnline = onlineUserIds.includes(col.uid);
                return (
                  <button
                    key={col.uid}
                    type="button"
                    onClick={() => setActiveTarget(col.uid)}
                    className={`w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-sm transition-colors cursor-pointer ${
                      activeTarget === col.uid
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <User className="w-4 h-4 shrink-0 opacity-75" />
                      <span className="truncate font-medium">{col.displayName}</span>
                    </span>
                    <span
                      className={`text-[11px] shrink-0 ${
                        activeTarget === col.uid
                          ? 'text-blue-200'
                          : isOnline
                            ? 'text-emerald-600 font-medium'
                            : 'text-slate-400'
                      }`}
                    >
                      {isOnline ? 'En ligne' : 'Hors ligne'}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Active Chat Thread */}
        <div className="md:col-span-8 flex flex-col h-[540px] md:h-auto">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {activeTarget === 'all'
                  ? 'Canal Général Équipe'
                  : activeRecipient?.displayName || 'Conversation directe'}
              </h2>
              <p className="text-xs text-slate-500">
                {activeTarget === 'all'
                  ? 'Visible par toute l’équipe commerciale et direction'
                  : activeRecipient?.role === 'admin'
                    ? 'Directeur / Administrateur'
                    : 'Commercial terrain'}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-xs text-slate-500">
              <Lock className="w-3.5 h-3.5" />
              Messagerie chiffrée temps réel
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-slate-50/40">
            {threadMessages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                Démarrez la discussion sécurisée dans ce canal.
              </div>
            ) : (
              threadMessages.map((msg) => {
                const isOwn = msg.senderId === profile.uid;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-2 mb-1 px-1">
                      <span className="text-[11px] font-medium text-slate-700">
                        {isOwn ? 'Vous' : msg.senderName}
                      </span>
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {toDateFromFirestore(msg.createdAt).toLocaleTimeString('fr-FR', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <div
                      className={`max-w-[82%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed ${
                        isOwn
                          ? 'bg-blue-600 text-white rounded-br-sm'
                          : 'bg-white border border-slate-200 text-slate-800 rounded-bl-sm'
                      }`}
                    >
                      {msg.content}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          <form
            onSubmit={handleSend}
            className="p-3.5 border-t border-slate-200 bg-white flex items-center gap-2.5"
          >
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Écrire un message sécurisé…"
              className="flex-1 min-h-[44px] px-4 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="min-h-[44px] px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-medium rounded-xl inline-flex items-center gap-2 shrink-0 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Envoyer</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
