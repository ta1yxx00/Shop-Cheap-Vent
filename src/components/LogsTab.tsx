import { useEffect, useState } from 'react';
import { FolderCheck, Save, Search, ScrollText, Trash2 } from 'lucide-react';
import type {
  BotRuntimeStatus,
  GuildSummary,
  LogCategory,
  LogChannelsConfig,
  LogEntry,
} from '../types';

interface LogsTabProps {
  status: BotRuntimeStatus;
  logs: LogEntry[];
  logChannelsMap: Record<string, LogChannelsConfig>;
  selectedGuild: GuildSummary | null;
  onSetupLogs: () => Promise<void>;
  onSaveLogChannels: (channels: LogChannelsConfig) => Promise<void>;
  onClearLogs: () => Promise<void>;
}

const CATEGORY_LABELS: Record<LogCategory | 'all', string> = {
  all: 'Tous',
  shop: 'Shop',
  tickets: 'Tickets',
  moderation: 'Modération',
  giveaways: 'Giveaways',
  commands: 'Commandes',
  system: 'Système',
};

const EMPTY_LOG_CFG: LogChannelsConfig = {
  global: '',
  shop: '',
  tickets: '',
  moderation: '',
  giveaways: '',
  commands: '',
};

export function LogsTab({
  status,
  logs,
  logChannelsMap,
  selectedGuild,
  onSetupLogs,
  onSaveLogChannels,
  onClearLogs,
}: LogsTabProps) {
  const [filter, setFilter] = useState<LogCategory | 'all'>('all');
  const [search, setSearch] = useState('');
  const [channelsDraft, setChannelsDraft] = useState<LogChannelsConfig>(EMPTY_LOG_CFG);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (selectedGuild) {
      setChannelsDraft(logChannelsMap[selectedGuild.id] ?? EMPTY_LOG_CFG);
    }
  }, [selectedGuild, logChannelsMap]);

  const filtered = logs.filter((entry) => {
    if (filter !== 'all' && entry.category !== filter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      entry.action.toLowerCase().includes(q) ||
      entry.details.toLowerCase().includes(q) ||
      entry.actorTag.toLowerCase().includes(q) ||
      entry.guildName.toLowerCase().includes(q)
    );
  });

  const handleAutoSetup = async () => {
    setBusy(true);
    try {
      await onSetupLogs();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveChannels = async () => {
    setBusy(true);
    try {
      await onSaveLogChannels(channelsDraft);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Discord Log Channels Setup */}
      <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#5865F2]/15 border border-[#5865F2]/25 flex items-center justify-center text-[#7983F5]">
              <ScrollText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                Système de Logs Complets (Discord + Temps Réel)
              </h2>
              <p className="text-xs text-[#949BA4]">
                Toutes les actions (Shop, Tickets, Modération, Giveaways, Commandes .say/.embed) sont enregistrées ici et envoyées sur Discord.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={!status.connected || !selectedGuild || busy}
              onClick={handleAutoSetup}
              className="px-3.5 py-2 rounded-lg bg-[#23A55A] hover:bg-[#1E8E4C] disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <FolderCheck className="w-3.5 h-3.5" />
              Créer les salons de logs sur Discord
            </button>
            <button
              type="button"
              disabled={!selectedGuild || busy}
              onClick={handleSaveChannels}
              className="px-4 py-2 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              Enregistrer les salons
            </button>
          </div>
        </div>

        {selectedGuild ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
            {(
              [
                ['global', 'Logs Global (secours)'],
                ['shop', 'Logs Shop (.mshop, .vouch)'],
                ['tickets', 'Logs Tickets & Transcripts'],
                ['moderation', 'Logs Modération (.ban, .kick, .warn...)'],
                ['giveaways', 'Logs Giveaways (.gvstart, .gvend...)'],
                ['commands', 'Logs Commandes (.say, .embed...)'],
              ] as [keyof LogChannelsConfig, string][]
            ).map(([key, label]) => (
              <div key={key}>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1">
                  {label}
                </label>
                <select
                  value={channelsDraft[key]}
                  onChange={(e) =>
                    setChannelsDraft((d) => ({ ...d, [key]: e.target.value }))
                  }
                  className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white"
                >
                  <option value="">Désactivé</option>
                  {selectedGuild.textChannels.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.name}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        ) : (
          <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-3 text-xs text-[#949BA4]">
            Connectez le bot pour associer des salons Discord aux différentes catégories de logs (ou tapez <code className="text-white">.setup-logs</code> sur Discord).
          </div>
        )}
      </div>

      {/* Live Audit Feed */}
      <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#141518] rounded-lg">
            {(Object.keys(CATEGORY_LABELS) as (LogCategory | 'all')[]).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setFilter(cat)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  filter === cat
                    ? 'bg-[#5865F2] text-white'
                    : 'text-[#949BA4] hover:text-white'
                }`}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#949BA4] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrer les logs..."
                className="bg-[#141518] border border-white/[0.08] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#5C626E] focus:outline-none focus:border-[#5865F2]"
              />
            </div>
            <button
              type="button"
              onClick={onClearLogs}
              className="px-3 py-1.5 rounded-lg bg-[#141518] hover:bg-[#DA373C]/15 border border-white/[0.08] text-xs text-[#949BA4] hover:text-[#DA373C] flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Vider
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-8 text-center text-xs text-[#949BA4]">
            Aucun événement enregistré pour ce filtre.
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.07] text-[11px] font-semibold uppercase tracking-wider text-[#949BA4]">
                  <th className="py-2.5 pr-3">Heure</th>
                  <th className="py-2.5 px-2">Catégorie</th>
                  <th className="py-2.5 px-2">Action</th>
                  <th className="py-2.5 px-2">Auteur</th>
                  <th className="py-2.5 pl-2">Détails</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 font-mono-tabular text-[#949BA4] whitespace-nowrap">
                      {new Date(entry.timestamp).toLocaleTimeString('fr-FR')}
                    </td>
                    <td className="py-2.5 px-2 font-medium text-[#DBDEE1] whitespace-nowrap">
                      {CATEGORY_LABELS[entry.category]}
                    </td>
                    <td className="py-2.5 px-2 font-semibold text-white whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="py-2.5 px-2 text-[#DBDEE1] whitespace-nowrap">
                      {entry.actorTag}
                    </td>
                    <td className="py-2.5 pl-2 text-[#949BA4]">{entry.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
