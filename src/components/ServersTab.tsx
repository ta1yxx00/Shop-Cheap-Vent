import { Folder, Hash, Server, Users } from 'lucide-react';
import type { BotRuntimeStatus, GuildSummary } from '../types';

interface ServersTabProps {
  status: BotRuntimeStatus;
  selectedGuildId: string;
  onSelectGuild: (guildId: string) => void;
}

export function ServersTab({ status, selectedGuildId, onSelectGuild }: ServersTabProps) {
  if (!status.connected || status.guilds.length === 0) {
    return (
      <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-10 text-center space-y-2">
        <Server className="w-8 h-8 text-[#949BA4] mx-auto" />
        <p className="text-sm font-semibold text-white">Aucun serveur connecté</p>
        <p className="text-xs text-[#949BA4]">
          Connectez votre bot Discord pour explorer les serveurs, salons, catégories et rôles disponibles.
        </p>
      </div>
    );
  }

  const activeGuild: GuildSummary =
    status.guilds.find((g) => g.id === selectedGuildId) ?? status.guilds[0];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Guild List */}
      <div className="lg:col-span-4 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-4 space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-[#949BA4] px-2 pb-1">
          Serveurs connectés ({status.guilds.length})
        </h3>
        {status.guilds.map((g) => {
          const isSelected = g.id === activeGuild.id;
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => onSelectGuild(g.id)}
              className={`w-full flex items-center gap-3 p-3 rounded-lg border text-left transition-colors ${
                isSelected
                  ? 'bg-[#5865F2]/15 border-[#5865F2] text-white'
                  : 'bg-[#141518] border-white/[0.06] text-[#DBDEE1] hover:border-white/20'
              }`}
            >
              {g.iconUrl ? (
                <img
                  src={g.iconUrl}
                  alt={g.name}
                  className="w-10 h-10 rounded-full object-cover shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-[#2B2D31] flex items-center justify-center text-xs font-bold text-white shrink-0">
                  {g.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold truncate">{g.name}</p>
                <p className="text-xs text-[#949BA4] flex items-center gap-2 font-mono-tabular mt-0.5">
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3 h-3" /> {g.memberCount}
                  </span>
                  <span>·</span>
                  <span>{g.textChannels.length} salons</span>
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Guild Channels & Categories */}
      <div className="lg:col-span-8 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-white/[0.07]">
          <div>
            <h3 className="text-base font-bold text-white">{activeGuild.name}</h3>
            <p className="text-xs text-[#949BA4] font-mono-tabular">
              ID : {activeGuild.id} · {activeGuild.memberCount} membres ·{' '}
              {activeGuild.categories.length} catégories · {activeGuild.roles.length} rôles
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#949BA4] mb-2.5">
              Salons textuels ({activeGuild.textChannels.length})
            </h4>
            <div className="max-h-80 overflow-y-auto space-y-1.5 pr-1">
              {activeGuild.textChannels.map((c) => (
                <div
                  key={c.id}
                  className="bg-[#141518] border border-white/[0.05] rounded-lg px-3 py-2 flex items-center justify-between text-xs"
                >
                  <span className="flex items-center gap-1.5 text-white truncate">
                    <Hash className="w-3.5 h-3.5 text-[#949BA4] shrink-0" />
                    {c.name}
                  </span>
                  <span className="text-[#949BA4] truncate max-w-[120px] ml-2">
                    {c.parentName || 'Sans catégorie'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-[#949BA4] mb-2.5">
              Catégories ({activeGuild.categories.length})
            </h4>
            <div className="max-h-80 overflow-y-auto space-y-1.5 pr-1">
              {activeGuild.categories.map((cat) => (
                <div
                  key={cat.id}
                  className="bg-[#141518] border border-white/[0.05] rounded-lg px-3 py-2 flex items-center justify-between text-xs"
                >
                  <span className="flex items-center gap-1.5 text-white truncate">
                    <Folder className="w-3.5 h-3.5 text-[#7983F5] shrink-0" />
                    {cat.name}
                  </span>
                  <span className="font-mono-tabular text-[#949BA4]">{cat.id.slice(-6)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
