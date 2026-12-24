import { useEffect, useState } from 'react';
import {
  BookOpen,
  MessageSquarePlus,
  Plus,
  Save,
  Send,
  ShieldCheck,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import type { BotRuntimeStatus, GuildSummary, ShopConfig, ShopItem } from '../types';

interface ShopTabProps {
  status: BotRuntimeStatus;
  shop: ShopConfig;
  prefix: string;
  selectedGuild: GuildSummary | null;
  onSaveShop: (next: ShopConfig) => Promise<void>;
  onSendShopMenu: (channelId: string, category?: string) => Promise<void>;
  onSendSay: (channelId: string, content: string) => Promise<void>;
  onSendEmbed: (
    channelId: string,
    embed: { title: string; description: string; color: string; footer: string }
  ) => Promise<void>;
}

export function ShopTab({
  status,
  shop,
  prefix,
  selectedGuild,
  onSaveShop,
  onSendShopMenu,
  onSendSay,
  onSendEmbed,
}: ShopTabProps) {
  const [draft, setDraft] = useState<ShopConfig>(shop);
  const [saving, setSaving] = useState(false);
  const [targetChannelId, setTargetChannelId] = useState('');
  const [paymentsText, setPaymentsText] = useState(shop.paymentMethods.join(', '));

  // New item form
  const [newItem, setNewItem] = useState<Omit<ShopItem, 'id'>>({
    name: '',
    category: 'Nitro Boost',
    price: '',
    stock: 'En stock',
    description: '',
    emoji: '🛍️',
    available: true,
  });

  // .say & .embed quick publisher
  const [msgMode, setMsgMode] = useState<'say' | 'embed'>('embed');
  const [sayText, setSayText] = useState('');
  const [embedTitle, setEmbedTitle] = useState('');
  const [embedDesc, setEmbedDesc] = useState('');
  const [embedColor, setEmbedColor] = useState('#5865F2');
  const [embedFooter, setEmbedFooter] = useState('CheapVent Shop');

  useEffect(() => {
    setDraft(shop);
    setPaymentsText(shop.paymentMethods.join(', '));
  }, [shop]);

  useEffect(() => {
    if (selectedGuild && selectedGuild.textChannels.length > 0 && !targetChannelId) {
      setTargetChannelId(selectedGuild.textChannels[0].id);
    }
  }, [selectedGuild, targetChannelId]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const next: ShopConfig = {
        ...draft,
        paymentMethods: paymentsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      await onSaveShop(next);
    } finally {
      setSaving(false);
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItem.name.trim() || !newItem.price.trim()) return;
    const item: ShopItem = {
      ...newItem,
      id: `item-${Date.now()}`,
      name: newItem.name.trim(),
      category: newItem.category.trim() || 'Autres',
      price: newItem.price.trim(),
      stock: newItem.stock.trim() || 'En stock',
      description: newItem.description.trim() || 'Disponible via ticket.',
      emoji: newItem.emoji.trim() || '🛍️',
    };
    const next: ShopConfig = {
      ...draft,
      paymentMethods: paymentsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      items: [...draft.items, item],
    };
    setDraft(next);
    await onSaveShop(next);
    setNewItem({
      name: '',
      category: newItem.category,
      price: '',
      stock: 'En stock',
      description: '',
      emoji: '🛍️',
      available: true,
    });
  };

  const updateItemField = (id: string, field: keyof ShopItem, value: string | boolean) => {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === id ? { ...it, [field]: value } : it)),
    }));
  };

  const removeItem = async (id: string) => {
    const next: ShopConfig = {
      ...draft,
      items: draft.items.filter((i) => i.id !== id),
    };
    setDraft(next);
    await onSaveShop(next);
  };

  const togglePaRole = (roleId: string) => {
    setDraft((prev) => {
      const exists = prev.paRoleIds.includes(roleId);
      return {
        ...prev,
        paRoleIds: exists
          ? prev.paRoleIds.filter((r) => r !== roleId)
          : [...prev.paRoleIds, roleId],
      };
    });
  };

  const handlePublishMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetChannelId) return;
    if (msgMode === 'say') {
      if (!sayText.trim()) return;
      await onSendSay(targetChannelId, sayText.trim());
      setSayText('');
    } else {
      if (!embedDesc.trim() && !embedTitle.trim()) return;
      await onSendEmbed(targetChannelId, {
        title: embedTitle,
        description: embedDesc,
        color: embedColor,
        footer: embedFooter,
      });
      setEmbedTitle('');
      setEmbedDesc('');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[#5865F2]/15 border border-[#5865F2]/25 flex items-center justify-center text-[#7983F5]">
            <ShoppingBag className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              Gestion du Shop &amp; Commande {prefix}mshop (PA)
            </h2>
            <p className="text-xs text-[#949BA4]">
              Tout ce que vous modifiez ici ou via <code className="text-[#DBDEE1]">{prefix}mshop</code> sur Discord est synchronisé en direct.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {selectedGuild && (
            <select
              value={targetChannelId}
              onChange={(e) => setTargetChannelId(e.target.value)}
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
            disabled={!status.connected || !targetChannelId}
            onClick={() => onSendShopMenu(targetChannelId)}
            className="px-3.5 py-2 rounded-lg bg-[#2B2D31] hover:bg-[#35373C] disabled:opacity-40 text-xs font-medium text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Envoyer le Shop
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-4 py-2 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Enregistrement...' : 'Enregistrer'}
          </button>
        </div>
      </div>

      {/* Shop Appearance & PA Permissions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-white">Apparence &amp; Paiements du Menu Shop</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                Titre du Menu Shop
              </label>
              <input
                type="text"
                value={draft.title}
                onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#5865F2]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                Couleur Hex
              </label>
              <div className="flex items-center gap-2 bg-[#141518] border border-white/[0.08] rounded-lg px-2.5 py-1.5">
                <input
                  type="color"
                  value={draft.color}
                  onChange={(e) => setDraft((d) => ({ ...d, color: e.target.value }))}
                  className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                />
                <input
                  type="text"
                  value={draft.color}
                  onChange={(e) => setDraft((d) => ({ ...d, color: e.target.value }))}
                  className="w-full bg-transparent text-xs font-mono-tabular text-white focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
              Description
            </label>
            <textarea
              rows={2}
              value={draft.description}
              onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
              className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#5865F2]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                Moyens de paiement (séparés par virgule)
              </label>
              <input
                type="text"
                value={paymentsText}
                onChange={(e) => setPaymentsText(e.target.value)}
                className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#5865F2]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                Footer &amp; Salon Vouch
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={draft.footer}
                  onChange={(e) => setDraft((d) => ({ ...d, footer: e.target.value }))}
                  placeholder="Footer du shop"
                  className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#5865F2]"
                />
                {selectedGuild && (
                  <select
                    value={draft.vouchChannelId}
                    onChange={(e) => setDraft((d) => ({ ...d, vouchChannelId: e.target.value }))}
                    className="bg-[#141518] border border-white/[0.08] rounded-lg px-2.5 py-2 text-xs text-white focus:outline-none focus:border-[#5865F2]"
                    title="Salon des avis (.vouch)"
                  >
                    <option value="">Salon Vouch (actuel)</option>
                    {selectedGuild.textChannels.map((c) => (
                      <option key={c.id} value={c.id}>
                        #{c.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* PA Roles + .say / .embed Publisher */}
        <div className="lg:col-span-5 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#23A55A]" />
            <h3 className="text-sm font-bold text-white">Rôles PA (Accès .mshop &amp; Admin)</h3>
          </div>
          <p className="text-xs text-[#949BA4]">
            Les membres possédant l&apos;un de ces rôles (ou un rôle nommé <code className="text-white">PA</code> / Administrateur) peuvent tout modifier sur le shop via <code className="text-white">{prefix}mshop</code>.
          </p>
          {selectedGuild && selectedGuild.roles.length > 0 ? (
            <div className="max-h-40 overflow-y-auto grid grid-cols-2 gap-2 pr-1">
              {selectedGuild.roles.map((role) => {
                const active = draft.paRoleIds.includes(role.id);
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => togglePaRole(role.id)}
                    className={`px-3 py-1.5 rounded-lg border text-left text-xs font-medium truncate transition-colors ${
                      active
                        ? 'bg-[#5865F2]/20 border-[#5865F2] text-white'
                        : 'bg-[#141518] border-white/[0.07] text-[#949BA4] hover:text-white'
                    }`}
                  >
                    @{role.name}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-3 text-xs text-[#949BA4]">
              Connectez le bot pour sélectionner les rôles du serveur, ou utilisez <code className="text-white">{prefix}setpa @Rôle</code> sur Discord.
            </div>
          )}
        </div>
      </div>

      {/* Shop Catalog Items Table */}
      <div className="bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">
            Catalogue des Articles ({draft.items.length})
          </h3>
          <span className="text-xs text-[#949BA4]">
            Modifiez un prix, un stock ou une description puis cliquez sur Enregistrer
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.07] text-[11px] font-semibold uppercase tracking-wider text-[#949BA4]">
                <th className="py-2.5 pr-3">Emoji</th>
                <th className="py-2.5 px-2">Catégorie</th>
                <th className="py-2.5 px-2">Article</th>
                <th className="py-2.5 px-2">Prix</th>
                <th className="py-2.5 px-2">Stock</th>
                <th className="py-2.5 px-2">Description</th>
                <th className="py-2.5 pl-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-sm">
              {draft.items.map((item) => (
                <tr key={item.id} className="hover:bg-white/[0.02]">
                  <td className="py-2 pr-2 w-16">
                    <input
                      type="text"
                      value={item.emoji}
                      onChange={(e) => updateItemField(item.id, 'emoji', e.target.value)}
                      className="w-12 bg-[#141518] border border-white/[0.07] rounded px-2 py-1 text-center text-xs text-white"
                    />
                  </td>
                  <td className="py-2 px-2 w-36">
                    <input
                      type="text"
                      value={item.category}
                      onChange={(e) => updateItemField(item.id, 'category', e.target.value)}
                      className="w-full bg-[#141518] border border-white/[0.07] rounded px-2.5 py-1 text-xs text-white"
                    />
                  </td>
                  <td className="py-2 px-2 min-w-[160px]">
                    <input
                      type="text"
                      value={item.name}
                      onChange={(e) => updateItemField(item.id, 'name', e.target.value)}
                      className="w-full bg-[#141518] border border-white/[0.07] rounded px-2.5 py-1 text-xs font-medium text-white"
                    />
                  </td>
                  <td className="py-2 px-2 w-28">
                    <input
                      type="text"
                      value={item.price}
                      onChange={(e) => updateItemField(item.id, 'price', e.target.value)}
                      className="w-full bg-[#141518] border border-white/[0.07] rounded px-2.5 py-1 text-xs font-mono-tabular text-[#23A55A] font-semibold"
                    />
                  </td>
                  <td className="py-2 px-2 w-32">
                    <input
                      type="text"
                      value={item.stock}
                      onChange={(e) => updateItemField(item.id, 'stock', e.target.value)}
                      className="w-full bg-[#141518] border border-white/[0.07] rounded px-2.5 py-1 text-xs text-white"
                    />
                  </td>
                  <td className="py-2 px-2 min-w-[200px]">
                    <input
                      type="text"
                      value={item.description}
                      onChange={(e) => updateItemField(item.id, 'description', e.target.value)}
                      className="w-full bg-[#141518] border border-white/[0.07] rounded px-2.5 py-1 text-xs text-[#DBDEE1]"
                    />
                  </td>
                  <td className="py-2 pl-2 text-right">
                    <button
                      type="button"
                      onClick={() => removeItem(item.id)}
                      className="p-1.5 rounded-lg text-[#949BA4] hover:text-[#DA373C] hover:bg-[#DA373C]/10 transition-colors"
                      title="Supprimer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Add Item Inline Form */}
        <form
          onSubmit={handleAddItem}
          className="pt-4 border-t border-white/[0.07] grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
        >
          <input
            type="text"
            value={newItem.emoji}
            onChange={(e) => setNewItem((n) => ({ ...n, emoji: e.target.value }))}
            placeholder="Emoji"
            className="sm:col-span-1 bg-[#141518] border border-white/[0.08] rounded-lg px-2.5 py-2 text-xs text-center text-white"
          />
          <input
            type="text"
            value={newItem.category}
            onChange={(e) => setNewItem((n) => ({ ...n, category: e.target.value }))}
            placeholder="Catégorie"
            className="sm:col-span-2 bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white"
          />
          <input
            type="text"
            value={newItem.name}
            onChange={(e) => setNewItem((n) => ({ ...n, name: e.target.value }))}
            placeholder="Nom de l'article *"
            required
            className="sm:col-span-2 bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white"
          />
          <input
            type="text"
            value={newItem.price}
            onChange={(e) => setNewItem((n) => ({ ...n, price: e.target.value }))}
            placeholder="Prix (ex: 5.00 €) *"
            required
            className="sm:col-span-2 bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-xs font-mono-tabular text-white"
          />
          <input
            type="text"
            value={newItem.stock}
            onChange={(e) => setNewItem((n) => ({ ...n, stock: e.target.value }))}
            placeholder="Stock"
            className="sm:col-span-1 bg-[#141518] border border-white/[0.08] rounded-lg px-2.5 py-2 text-xs text-white"
          />
          <input
            type="text"
            value={newItem.description}
            onChange={(e) => setNewItem((n) => ({ ...n, description: e.target.value }))}
            placeholder="Description"
            className="sm:col-span-3 bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white"
          />
          <button
            type="submit"
            className="sm:col-span-1 px-3 py-2 rounded-lg bg-[#23A55A] hover:bg-[#1E8E4C] text-xs font-semibold text-white flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Ajouter
          </button>
        </form>
      </div>

      {/* .say & .embed Publisher + .help Reference */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquarePlus className="w-4 h-4 text-[#7983F5]" />
              <h3 className="text-sm font-bold text-white">
                Envoyer via {prefix}say ou {prefix}embed
              </h3>
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#141518] rounded-lg">
              <button
                type="button"
                onClick={() => setMsgMode('say')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  msgMode === 'say' ? 'bg-[#5865F2] text-white' : 'text-[#949BA4]'
                }`}
              >
                .say
              </button>
              <button
                type="button"
                onClick={() => setMsgMode('embed')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                  msgMode === 'embed' ? 'bg-[#5865F2] text-white' : 'text-[#949BA4]'
                }`}
              >
                .embed
              </button>
            </div>
          </div>

          <form onSubmit={handlePublishMessage} className="space-y-3">
            {msgMode === 'say' ? (
              <textarea
                rows={4}
                value={sayText}
                onChange={(e) => setSayText(e.target.value)}
                placeholder="Message texte à envoyer dans le salon sélectionné..."
                className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-[#5865F2]"
              />
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={embedTitle}
                    onChange={(e) => setEmbedTitle(e.target.value)}
                    placeholder="Titre de l'embed"
                    className="col-span-2 bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={embedColor}
                    onChange={(e) => setEmbedColor(e.target.value)}
                    placeholder="#5865F2"
                    className="bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-xs font-mono-tabular text-white"
                  />
                </div>
                <textarea
                  rows={3}
                  value={embedDesc}
                  onChange={(e) => setEmbedDesc(e.target.value)}
                  placeholder="Contenu / Description de l'embed..."
                  className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white"
                />
                <input
                  type="text"
                  value={embedFooter}
                  onChange={(e) => setEmbedFooter(e.target.value)}
                  placeholder="Footer"
                  className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white"
                />
              </>
            )}

            <button
              type="submit"
              disabled={!status.connected || !targetChannelId}
              className="w-full py-2 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-40 text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              Envoyer dans #{selectedGuild?.textChannels.find((c) => c.id === targetChannelId)?.name || 'salon'}
            </button>
          </form>
        </div>

        {/* .help Command Sheet */}
        <div className="lg:col-span-7 bg-[#1E1F24] border border-white/[0.07] rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#23A55A]" />
            <h3 className="text-sm font-bold text-white">
              Commandes disponibles dans {prefix}help
            </h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-3 space-y-1.5">
              <p className="font-semibold text-[#7983F5]">🛒 Shop &amp; PA (.mshop)</p>
              <p className="text-[#DBDEE1] font-mono-tabular">
                {prefix}shop · {prefix}prix · {prefix}stock · {prefix}pay · {prefix}vouch
              </p>
              <p className="text-[#949BA4] font-mono-tabular">
                {prefix}mshop (menu interactif) · {prefix}mshop add/price/stock/remove · {prefix}setpa
              </p>
            </div>
            <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-3 space-y-1.5">
              <p className="font-semibold text-[#23A55A]">🎫 Tickets &amp; Catégories</p>
              <p className="text-[#DBDEE1] font-mono-tabular">
                {prefix}setup-tickets · {prefix}ticketpanel
              </p>
              <p className="text-[#949BA4] font-mono-tabular">
                {prefix}claim · {prefix}pingstaff · {prefix}close · {prefix}add · {prefix}remove · {prefix}rename · {prefix}transcript
              </p>
            </div>
            <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-3 space-y-1.5">
              <p className="font-semibold text-[#F0B232]">🎉 Giveaways (GV)</p>
              <p className="text-[#DBDEE1] font-mono-tabular">
                {prefix}gvstart &lt;durée&gt; &lt;gagnants&gt; &lt;prix&gt;
              </p>
              <p className="text-[#949BA4] font-mono-tabular">
                {prefix}gvend · {prefix}gvreroll · {prefix}gvpause · {prefix}gvlist · {prefix}gvdelete
              </p>
            </div>
            <div className="bg-[#141518] border border-white/[0.06] rounded-lg p-3 space-y-1.5">
              <p className="font-semibold text-[#DA373C]">🛡️ Modération &amp; Logs</p>
              <p className="text-[#DBDEE1] font-mono-tabular">
                {prefix}ban · {prefix}kick · {prefix}mute · {prefix}unmute · {prefix}warn · {prefix}clear
              </p>
              <p className="text-[#949BA4] font-mono-tabular">
                {prefix}lock · {prefix}unlock · {prefix}nuke · {prefix}say · {prefix}embed · {prefix}setup-logs
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
