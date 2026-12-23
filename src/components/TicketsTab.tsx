import { useEffect, useState } from 'react';
import { FolderPlus, Save, Send, Ticket } from 'lucide-react';
import type {
  ActiveTicket,
  BotRuntimeStatus,
  GuildSummary,
  TicketCategoryConfig,
  TicketPanelConfig,
} from '../types';

interface TicketsTabProps {
  status: BotRuntimeStatus;
  categories: TicketCategoryConfig[];
  panel: TicketPanelConfig;
  activeTickets: ActiveTicket[];
  selectedGuild: GuildSummary | null;
  onSaveConfig: (
    categories: TicketCategoryConfig[],
    panel: TicketPanelConfig
  ) => Promise<void>;
  onSetupCategories: () => Promise<void>;
  onSendPanel: (channelId: string) => Promise<void>;
}

export function TicketsTab({
  status,
  categories,
  panel,
  activeTickets,
  selectedGuild,
  onSaveConfig,
  onSetupCategories,
  onSendPanel,
}: TicketsTabProps) {
  const [draftCats, setDraftCats] = useState<TicketCategoryConfig[]>(categories);
  const [draftPanel, setDraftPanel] = useState<TicketPanelConfig>(panel);
  const [channelId, setChannelId] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDraftCats(categories);
  }, [categories]);

  useEffect(() => {
    setDraftPanel(panel);
  }, [panel]);

  useEffect(() => {
    if (selectedGuild && selectedGuild.textChannels.length > 0 && !channelId) {
      setChannelId(selectedGuild.textChannels[0].id);
    }
  }, [selectedGuild, channelId]);

  const handleSave = async () => {
    setBusy(true);
    try {
      await onSaveConfig(draftCats, draftPanel);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCategories = async () => {
    setBusy(true);
    try {
      await onSaveConfig(draftCats, draftPanel);
      await onSetupCategories();
    } finally {
      setBusy(false);
    }
  };

  const handleDeployPanel = async () => {
    if (!channelId) return;
    setBusy(true);
    try {
      await onSaveConfig(draftCats, draftPanel);
      await onSendPanel(channelId);
    } finally {
      setBusy(false);
    }
  };

  const updateCat = (id: string, field: keyof TicketCategoryConfig, val: string) => {
    setDraftCats((prev) =>
      prev.map((c) => (c.id === id ? { ...c, [field]: val } : c))
    );
  };

  const toggleStaffRole = (roleId: string) => {
    setDraftPanel((prev) => {
      const exists = prev.staffRoleIds.includes(roleId);
      return {
        ...prev,
        staffRoleIds: exists
          ? prev.staffRoleIds.filter((r) => r !== roleId)
          : [...prev.staffRoleIds, roleId],
      };
    });
  };

  return (
    <div className="space-y-6">
      {/* Header Actions */}
      <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[#5865F2]/15 border border-[#5865F2]/25 flex items-center justify-center text-[#7983F5]">
            <Ticket className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              Panel Tickets &amp; 7 Catégories Serveur
            </h2>
            <p className="text-xs text-[#949BA4]">
              Chaque option du panel possède sa propre catégorie créée automatiquement sur votre serveur Discord.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!status.connected || !selectedGuild || busy}
            onClick={handleCreateCategories}
            className="px-3.5 py-2 rounded-lg bg-[#2B2D31] hover:bg-[#35373C] disabled:opacity-40 text-xs font-medium text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5 text-[#23A55A]" />
            Créer les 7 catégories sur Discord
          </button>

          {selectedGuild && (
            <select
              value={channelId}
              onChange={(e) => setChannelId(e.target.value)}
              className="bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#5865F2]"
            >
              {selectedGuild.textChannels.map((c) => (
                <option key={c.id} value={c.id}>
                  #{c.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={!status.connected || !channelId || busy}
            onClick={handleDeployPanel}
            className="px-3.5 py-2 rounded-lg bg-[#23A55A] hover:bg-[#1E8E4C] disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Envoyer le Panel
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleSave}
            className="px-4 py-2 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            Enregistrer
          </button>
        </div>
      </div>

      {/* 7 Categories Grid */}
      <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white">
            Catégories de Tickets &amp; Emojis personnalisables
          </h3>
          <span className="text-xs text-[#949BA4]">
            Accepte les emojis standard (🚀) ou personnalisés Discord (&lt;:nom:ID&gt;)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.07] text-[11px] font-semibold uppercase tracking-wider text-[#949BA4]">
                <th className="py-2.5 pr-3">Emoji</th>
                <th className="py-2.5 px-2">Option du Panel</th>
                <th className="py-2.5 px-2">Catégorie créée sur Discord</th>
                <th className="py-2.5 px-2">Description</th>
                <th className="py-2.5 pl-2 text-right">État Serveur</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-sm">
              {draftCats.map((cat) => {
                const linkedId = selectedGuild ? cat.discordCategoryIds[selectedGuild.id] : '';
                const existsOnGuild = Boolean(
                  linkedId && selectedGuild?.categories.some((gc) => gc.id === linkedId)
                );

                return (
                  <tr key={cat.id} className="hover:bg-white/[0.02]">
                    <td className="py-2.5 pr-3 w-28">
                      <input
                        type="text"
                        value={cat.emoji}
                        onChange={(e) => updateCat(cat.id, 'emoji', e.target.value)}
                        className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-center text-white font-mono-tabular"
                      />
                    </td>
                    <td className="py-2.5 px-2 w-44">
                      <input
                        type="text"
                        value={cat.label}
                        onChange={(e) => updateCat(cat.id, 'label', e.target.value)}
                        className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs font-semibold text-white"
                      />
                    </td>
                    <td className="py-2.5 px-2 w-52">
                      <input
                        type="text"
                        value={cat.discordCategoryName}
                        onChange={(e) =>
                          updateCat(cat.id, 'discordCategoryName', e.target.value)
                        }
                        className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-[#DBDEE1]"
                      />
                    </td>
                    <td className="py-2.5 px-2 min-w-[220px]">
                      <input
                        type="text"
                        value={cat.description}
                        onChange={(e) => updateCat(cat.id, 'description', e.target.value)}
                        className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-1.5 text-xs text-[#949BA4]"
                      />
                    </td>
                    <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                      {existsOnGuild ? (
                        <span className="text-xs font-medium text-[#23A55A]">
                          Liée ({linkedId.slice(-4)})
                        </span>
                      ) : (
                        <span className="text-xs text-[#949BA4]">À synchroniser</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Panel Embed Config & Active Tickets */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-white">Personnalisation du Panel Tickets</h3>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                Titre du Panel
              </label>
              <input
                type="text"
                value={draftPanel.title}
                onChange={(e) => setDraftPanel((p) => ({ ...p, title: e.target.value }))}
                className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                Couleur Hex
              </label>
              <input
                type="text"
                value={draftPanel.color}
                onChange={(e) => setDraftPanel((p) => ({ ...p, color: e.target.value }))}
                className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm font-mono-tabular text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
              Message d&apos;accueil du Panel
            </label>
            <textarea
              rows={3}
              value={draftPanel.description}
              onChange={(e) =>
                setDraftPanel((p) => ({ ...p, description: e.target.value }))
              }
              className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
              Rôles Staff autorisés à voir les tickets
            </label>
            {selectedGuild && selectedGuild.roles.length > 0 ? (
              <div className="max-h-28 overflow-y-auto grid grid-cols-2 gap-2">
                {selectedGuild.roles.map((r) => {
                  const active = draftPanel.staffRoleIds.includes(r.id);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => toggleStaffRole(r.id)}
                      className={`px-2.5 py-1.5 rounded-lg border text-left text-xs truncate transition-colors ${
                        active
                          ? 'bg-[#5865F2]/20 border-[#5865F2] text-white'
                          : 'bg-[#141518] border-white/[0.07] text-[#949BA4]'
                      }`}
                    >
                      @{r.name}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-[#949BA4]">
                Les rôles PA &amp; Administrateurs ont automatiquement accès aux tickets.
              </p>
            )}
          </div>
        </div>

        {/* Active Tickets */}
        <div className="lg:col-span-6 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white">
              Tickets actuellement ouverts ({activeTickets.length})
            </h3>
            <span className="text-xs font-mono-tabular text-[#949BA4]">
              Total créés : {panel.counter}
            </span>
          </div>

          {activeTickets.length === 0 ? (
            <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-6 text-center text-xs text-[#949BA4]">
              Aucun ticket ouvert pour le moment. Envoyez le panel dans un salon pour recevoir les demandes.
            </div>
          ) : (
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
              {activeTickets.map((t) => (
                <div
                  key={t.channelId}
                  className="bg-[#141518] border border-white/[0.07] rounded-lg px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-semibold text-white">
                      #{String(t.ticketNumber).padStart(3, '0')} · {t.categoryLabel}
                    </p>
                    <p className="text-xs text-[#949BA4] mt-0.5">
                      Ouvert par {t.userTag} ·{' '}
                      {t.claimedByTag ? `Pris par ${t.claimedByTag}` : 'Non pris en charge'}
                    </p>
                  </div>
                  <span className="text-xs font-mono-tabular text-[#23A55A]">Ouvert</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
