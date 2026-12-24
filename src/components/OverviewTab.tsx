import { useEffect, useState } from 'react';
import { Activity, Check, Clock, Copy, Hash, Server, SlidersHorizontal } from 'lucide-react';
import type { ActivityTypeName, BotRuntimeStatus, PresenceConfig, PresenceStatus } from '../types';

interface OverviewTabProps {
  status: BotRuntimeStatus;
  presence: PresenceConfig;
  onSavePresence: (presence: PresenceConfig) => Promise<void>;
  onOpenTokenModal: () => void;
}

function formatUptime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}j ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

function formatCreationDate(iso: string | null): string {
  if (!iso) return 'Non connecté';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

const STATUS_DOT_COLOR: Record<PresenceStatus, string> = {
  online: 'bg-[#23A55A]',
  idle: 'bg-[#F0B232]',
  dnd: 'bg-[#DA373C]',
  invisible: 'bg-[#80848E]',
};

const ACTIVITY_PREFIX: Record<ActivityTypeName, string> = {
  Playing: 'Joue à',
  Watching: 'Regarde',
  Listening: 'Écoute',
  Streaming: 'Streame',
  Competing: 'Participe à',
};

export function OverviewTab({
  status,
  presence,
  onSavePresence,
  onOpenTokenModal,
}: OverviewTabProps) {
  const [draft, setDraft] = useState<PresenceConfig>(presence);
  const [saving, setSaving] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [liveUptime, setLiveUptime] = useState(status.uptimeMs);

  useEffect(() => {
    setDraft(presence);
  }, [presence]);

  useEffect(() => {
    setLiveUptime(status.uptimeMs);
    if (!status.connected) return;
    const timer = setInterval(() => {
      setLiveUptime((prev) => prev + 1000);
    }, 1000);
    return () => clearInterval(timer);
  }, [status.connected, status.uptimeMs]);

  const handleCopyId = () => {
    if (!status.botId) return;
    void navigator.clipboard.writeText(status.botId);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1800);
  };

  const handleApplyPresence = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSavePresence(draft);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 4 KPI Stat Cards (exact layout from reference image) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase">
              SERVEURS
            </p>
            <p className="mt-1.5 text-2xl font-bold font-mono-tabular text-white">
              {status.guildCount}
            </p>
            <p className="mt-1 text-xs text-[#23A55A]">Serveurs connectés</p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#5865F2]/15 border border-[#5865F2]/25 flex items-center justify-center text-[#7983F5] shrink-0">
            <Server className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase">
              SALONS ACCESSIBLES
            </p>
            <p className="mt-1.5 text-2xl font-bold font-mono-tabular text-white">
              {status.channelCount}
            </p>
            <p className="mt-1 text-xs text-[#949BA4]">Salons textuels &amp; annonces</p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#23A55A]/15 border border-[#23A55A]/25 flex items-center justify-center text-[#23A55A] shrink-0">
            <Hash className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase">
              LATENCE GATEWAY
            </p>
            <p className="mt-1.5 text-2xl font-bold font-mono-tabular text-white">
              {status.connected ? `${status.ping} ms` : '—'}
            </p>
            <p className="mt-1 text-xs text-[#23A55A]">
              {status.connected ? 'WebSocket Discord actif' : 'En attente de connexion'}
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#F0B232]/15 border border-[#F0B232]/25 flex items-center justify-center text-[#F0B232] shrink-0">
            <Activity className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 flex items-center justify-between">
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase">
              TEMPS EN LIGNE
            </p>
            <p className="mt-1.5 text-2xl font-bold font-mono-tabular text-white">
              {status.connected ? formatUptime(liveUptime) : '0m 0s'}
            </p>
            <p className="mt-1 text-xs text-[#949BA4]">Session 24h/24 · 7j/7</p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-[#5865F2]/15 border border-[#5865F2]/25 flex items-center justify-center text-[#8B95F9] shrink-0">
            <Clock className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Bottom 2-column grid matching screenshot */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Bot Profile Card */}
        <div className="lg:col-span-5 bg-[#1E1F24] border border-white/[0.07] rounded-xl overflow-hidden flex flex-col">
          <div className="h-24 bg-[#5865F2]" />
          <div className="px-6 pb-6 flex-1 flex flex-col">
            <div className="-mt-11 mb-4 flex items-end justify-between">
              <div className="relative w-20 h-20 rounded-full border-[5px] border-[#1E1F24] bg-[#2B2D31] overflow-hidden shrink-0">
                {status.avatarUrl ? (
                  <img
                    src={status.avatarUrl}
                    alt={status.username ?? 'Bot Avatar'}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xl font-bold text-[#949BA4]">
                    HB
                  </div>
                )}
              </div>
              {!status.connected && (
                <button
                  onClick={onOpenTokenModal}
                  className="px-3.5 py-1.5 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
                >
                  Connecter le bot
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold text-white truncate">
                {status.username || 'Bot non connecté'}
              </h2>
              <span className="text-xs font-semibold text-[#5865F2]">BOT</span>
            </div>
            <p className="text-xs text-[#949BA4] mt-0.5 font-mono-tabular">
              {status.tag || 'En attente du token Discord'}
            </p>

            <div className="mt-5 pt-5 border-t border-white/[0.06] space-y-4">
              <div>
                <p className="text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase mb-1.5">
                  IDENTIFIANT CLIENT (BOT ID)
                </p>
                <div className="flex items-center justify-between gap-2 bg-[#141518] border border-white/[0.06] rounded-lg px-3.5 py-2.5">
                  <span className="text-xs font-mono-tabular text-[#DBDEE1] truncate">
                    {status.botId || '—'}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyId}
                    disabled={!status.botId}
                    className="text-[#949BA4] hover:text-white disabled:opacity-30 transition-colors shrink-0"
                    title="Copier l'ID"
                  >
                    {copiedId ? (
                      <Check className="w-4 h-4 text-[#23A55A]" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase">
                    DATE DE CRÉATION
                  </p>
                  <p className="mt-1 text-sm font-medium text-[#DBDEE1]">
                    {formatCreationDate(status.createdAt)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase">
                    CONTINUITÉ 24/7
                  </p>
                  <p className="mt-1 text-sm font-medium text-[#23A55A]">
                    {status.connected ? 'Auto-Reconnect actif' : 'Veille'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Gestion de la Présence Discord */}
        <div className="lg:col-span-7 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-6 flex flex-col justify-between">
          <form onSubmit={handleApplyPresence} className="space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-[#5865F2]/15 border border-[#5865F2]/25 flex items-center justify-center text-[#7983F5] shrink-0">
                  <SlidersHorizontal className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    Gestion de la Présence Discord
                  </h3>
                  <p className="text-xs text-[#949BA4] mt-0.5">
                    Modifiez en direct le statut et l&apos;activité visible par les utilisateurs
                  </p>
                </div>
              </div>

              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-50 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
              >
                {saving ? 'Application...' : 'Appliquer'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase mb-2">
                  STATUT EN LIGNE
                </label>
                <select
                  value={draft.status}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, status: e.target.value as PresenceStatus }))
                  }
                  className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#5865F2]"
                >
                  <option value="online">🟢 En ligne (Online)</option>
                  <option value="idle">🌙 Inactif (Idle)</option>
                  <option value="dnd">⛔ Ne pas déranger (DND)</option>
                  <option value="invisible">⚫ Invisible</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase mb-2">
                  TYPE D&apos;ACTIVITÉ
                </label>
                <select
                  value={draft.activityType}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      activityType: e.target.value as ActivityTypeName,
                    }))
                  }
                  className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#5865F2]"
                >
                  <option value="Playing">Joue à (Playing)</option>
                  <option value="Watching">Regarde (Watching)</option>
                  <option value="Listening">Écoute (Listening)</option>
                  <option value="Streaming">Streame (Streaming)</option>
                  <option value="Competing">Participe à (Competing)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold tracking-wider text-[#949BA4] uppercase mb-2">
                TEXTE DE L&apos;ACTIVITÉ
              </label>
              <input
                type="text"
                value={draft.activityText}
                onChange={(e) => setDraft((d) => ({ ...d, activityText: e.target.value }))}
                placeholder="Ex: CheapVent Shop · .help"
                maxLength={128}
                className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3.5 py-2.5 text-sm text-white placeholder-[#5C626E] focus:outline-none focus:border-[#5865F2]"
              />
            </div>

            {/* Live Discord Preview Bar */}
            <div className="bg-[#141518] border border-white/[0.07] rounded-lg px-4 py-3 flex items-center gap-3 text-sm">
              <span className="text-[#949BA4] whitespace-nowrap">Aperçu Discord :</span>
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${STATUS_DOT_COLOR[draft.status]}`}
                aria-hidden="true"
              />
              <span className="font-medium text-white truncate">
                {draft.activityText.trim()
                  ? `${ACTIVITY_PREFIX[draft.activityType]} ${draft.activityText}`
                  : 'Aucune activité affichée'}
              </span>
            </div>
          </form>
        </div>
      </div>

      {/* 24/7 Always-Online Watchdog & Keep-Alive Bar */}
      <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-white">
            Maintien en ligne 24h/24 · 7j/7 (Watchdog &amp; Keep-Alive)
          </h3>
          <p className="text-xs text-[#949BA4]">
            {status.envTokenConfigured ? (
              <span className="text-[#23A55A] font-medium">
                DISCORD_BOT_TOKEN configuré · Reconnexion automatique active
              </span>
            ) : (
              <span className="text-[#F0B232]">
                Ajoutez DISCORD_BOT_TOKEN dans Secrets pour le démarrage automatique
              </span>
            )}
            {' · '}
            Pour rester en ligne sans jamais couper, publiez l&apos;app et pingez l&apos;URL publique <code className="text-[#DBDEE1]">/api/health</code> toutes les 5 min (pas l&apos;URL d&apos;aperçu <code className="text-[#DBDEE1]">ais-dev</code>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="bg-[#141518] border border-white/[0.07] rounded-lg px-3 py-2 text-xs font-mono-tabular text-[#DBDEE1] max-w-xs truncate">
            {typeof window !== 'undefined' ? `${window.location.origin}/api/health` : '/api/health'}
          </div>
          <button
            type="button"
            onClick={() => {
              const url =
                typeof window !== 'undefined'
                  ? `${window.location.origin}/api/health`
                  : '/api/health';
              void navigator.clipboard.writeText(url);
            }}
            className="px-3.5 py-2 rounded-lg bg-[#2B2D31] hover:bg-[#35373C] text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            Copier URL Keep-Alive
          </button>
        </div>
      </div>
    </div>
  );
}
