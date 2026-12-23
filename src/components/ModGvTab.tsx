import { useEffect, useState } from 'react';
import { Gift, RefreshCw, ShieldAlert, Square, Trash2 } from 'lucide-react';
import type {
  BotRuntimeStatus,
  GiveawayRecord,
  GuildSummary,
  WarningRecord,
} from '../types';

interface ModGvTabProps {
  status: BotRuntimeStatus;
  prefix: string;
  giveaways: GiveawayRecord[];
  warnings: WarningRecord[];
  selectedGuild: GuildSummary | null;
  onCreateGiveaway: (opts: {
    channelId: string;
    durationMinutes: number;
    winnerCount: number;
    prize: string;
  }) => Promise<void>;
  onEndGiveaway: (messageId: string) => Promise<void>;
  onRerollGiveaway: (messageId: string) => Promise<void>;
  onDeleteGiveaway: (messageId: string) => Promise<void>;
}

export function ModGvTab({
  status,
  prefix,
  giveaways,
  warnings,
  selectedGuild,
  onCreateGiveaway,
  onEndGiveaway,
  onRerollGiveaway,
  onDeleteGiveaway,
}: ModGvTabProps) {
  const [channelId, setChannelId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [winnerCount, setWinnerCount] = useState(1);
  const [prize, setPrize] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (selectedGuild && selectedGuild.textChannels.length > 0 && !channelId) {
      setChannelId(selectedGuild.textChannels[0].id);
    }
  }, [selectedGuild, channelId]);

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!channelId || !prize.trim()) return;
    setCreating(true);
    try {
      await onCreateGiveaway({
        channelId,
        durationMinutes,
        winnerCount,
        prize: prize.trim(),
      });
      setPrize('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Giveaway (GV) Launcher & Live List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F0B232]/15 border border-[#F0B232]/25 flex items-center justify-center text-[#F0B232]">
              <Gift className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Lancer un Giveaway ({prefix}gvstart)</h3>
              <p className="text-xs text-[#949BA4]">
                Bouton de participation en direct + tirage automatique 24/7
              </p>
            </div>
          </div>

          <form onSubmit={handleLaunch} className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                Salon Discord
              </label>
              <select
                value={channelId}
                onChange={(e) => setChannelId(e.target.value)}
                disabled={!selectedGuild}
                className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white"
              >
                {selectedGuild ? (
                  selectedGuild.textChannels.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.name}
                    </option>
                  ))
                ) : (
                  <option value="">Connectez le bot d&apos;abord</option>
                )}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                  Durée (minutes)
                </label>
                <input
                  type="number"
                  min={1}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value) || 10)}
                  className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm font-mono-tabular text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                  Gagnant(s)
                </label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={winnerCount}
                  onChange={(e) => setWinnerCount(Number(e.target.value) || 1)}
                  className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm font-mono-tabular text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                Récompense
              </label>
              <input
                type="text"
                value={prize}
                onChange={(e) => setPrize(e.target.value)}
                placeholder="Ex: Nitro Boost 1 Mois"
                required
                className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>

            <button
              type="submit"
              disabled={!status.connected || !channelId || creating}
              className="w-full py-2.5 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-40 text-xs font-semibold text-white transition-colors"
            >
              {creating ? 'Création...' : 'Lancer le Giveaway'}
            </button>
          </form>

          <div className="pt-3 border-t border-white/[0.06] text-xs text-[#949BA4] space-y-1">
            <p className="font-semibold text-[#DBDEE1]">Toutes les commandes GV :</p>
            <p className="font-mono-tabular">
              {prefix}gvstart &lt;durée&gt; &lt;gagnants&gt; &lt;prix&gt; · {prefix}gvend &lt;id&gt; · {prefix}gvreroll &lt;id&gt; · {prefix}gvpause &lt;id&gt; · {prefix}gvlist · {prefix}gvdelete &lt;id&gt;
            </p>
          </div>
        </div>

        {/* Active & Ended Giveaways Table */}
        <div className="lg:col-span-7 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-white">
            Giveaways enregistrés ({giveaways.length})
          </h3>

          {giveaways.length === 0 ? (
            <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-6 text-center text-xs text-[#949BA4]">
              Aucun giveaway lancé pour le moment. Utilisez <code className="text-white">{prefix}gvstart</code> sur Discord ou le formulaire ci-contre.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {giveaways.map((g) => (
                <div
                  key={g.messageId}
                  className="bg-[#141518] border border-white/[0.07] rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-white">{g.prize}</span>
                      <span className="text-xs text-[#949BA4]">·</span>
                      <span
                        className={`text-xs font-medium ${
                          g.ended ? 'text-[#949BA4]' : 'text-[#23A55A]'
                        }`}
                      >
                        {g.ended ? 'Terminé' : g.paused ? 'En pause' : 'En cours'}
                      </span>
                    </div>
                    <p className="text-xs text-[#949BA4] mt-1 font-mono-tabular">
                      {g.participants.length} participant(s) · {g.winnerCount} gagnant(s) · Fin{' '}
                      {new Date(g.endsAt).toLocaleString('fr-FR')}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!g.ended && (
                      <button
                        type="button"
                        onClick={() => onEndGiveaway(g.messageId)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#23A55A]/15 hover:bg-[#23A55A]/25 text-[#23A55A] text-xs font-medium flex items-center gap-1"
                        title="Terminer maintenant"
                      >
                        <Square className="w-3 h-3" />
                        Terminer
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onRerollGiveaway(g.messageId)}
                      disabled={g.participants.length === 0}
                      className="px-2.5 py-1.5 rounded-lg bg-[#5865F2]/15 hover:bg-[#5865F2]/25 disabled:opacity-40 text-[#7983F5] text-xs font-medium flex items-center gap-1"
                      title="Reroll"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Reroll
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteGiveaway(g.messageId)}
                      className="p-1.5 rounded-lg text-[#949BA4] hover:text-[#DA373C] hover:bg-[#DA373C]/10"
                      title="Supprimer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Moderation Commands & Warnings */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#DA373C]" />
            <h3 className="text-sm font-bold text-white">Commandes de Modération intégrées</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            {[
              [`${prefix}ban @membre [raison]`, 'Bannir un membre'],
              [`${prefix}unban <ID> [raison]`, 'Débannir par ID'],
              [`${prefix}kick @membre [raison]`, 'Expulser un membre'],
              [`${prefix}mute @membre <durée>`, 'Timeout (ex: 10m, 1h, 1j)'],
              [`${prefix}unmute @membre`, 'Retirer le timeout'],
              [`${prefix}warn @membre <raison>`, 'Ajouter un avertissement'],
              [`${prefix}warnings [@membre]`, 'Voir les avertissements'],
              [`${prefix}clear <1-100>`, 'Supprimer des messages'],
              [`${prefix}lock / ${prefix}unlock`, 'Verrouiller / Déverrouiller salon'],
              [`${prefix}slowmode <sec> / ${prefix}nuke`, 'Slowmode ou purge complète'],
            ].map(([cmd, desc]) => (
              <div
                key={cmd}
                className="bg-[#141518] border border-white/[0.06] rounded-lg px-3 py-2"
              >
                <p className="font-mono-tabular text-white font-medium">{cmd}</p>
                <p className="text-[#949BA4] mt-0.5">{desc}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-6 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-white">
            Derniers avertissements ({warnings.length})
          </h3>
          {warnings.length === 0 ? (
            <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-6 text-center text-xs text-[#949BA4]">
              Aucun avertissement enregistré pour le moment.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {warnings.slice(0, 30).map((w) => (
                <div
                  key={w.id}
                  className="bg-[#141518] border border-white/[0.06] rounded-lg px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-white">{w.userTag}</span>
                    <span className="font-mono-tabular text-[#949BA4]">
                      {new Date(w.createdAt).toLocaleDateString('fr-FR')}
                    </span>
                  </div>
                  <p className="text-[#DBDEE1] mt-1">{w.reason}</p>
                  <p className="text-[#949BA4] mt-0.5">Par {w.moderatorTag}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
