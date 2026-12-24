import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Gift,
  KeyRound,
  LayoutGrid,
  Lock,
  Power,
  RefreshCw,
  ScrollText,
  Server,
  ShoppingBag,
  Ticket,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiRequest, getSessionToken, setSessionToken } from './api';
import { LogsTab } from './components/LogsTab';
import { ModGvTab } from './components/ModGvTab';
import { OverviewTab } from './components/OverviewTab';
import { ServersTab } from './components/ServersTab';
import { ShopTab } from './components/ShopTab';
import { TicketsTab } from './components/TicketsTab';
import type {
  BotRuntimeStatus,
  BotStoreData,
  LogChannelsConfig,
  LogEntry,
  PresenceConfig,
  ShopConfig,
  TicketCategoryConfig,
  TicketPanelConfig,
} from './types';

type TabId = 'overview' | 'shop' | 'tickets' | 'modgv' | 'servers' | 'logs';

const EMPTY_STATUS: BotRuntimeStatus = {
  connected: false,
  connecting: false,
  hasToken: false,
  maskedToken: 'Aucun token configuré',
  username: null,
  discriminator: null,
  tag: null,
  botId: null,
  avatarUrl: null,
  createdAt: null,
  ping: 0,
  connectedAt: null,
  uptimeMs: 0,
  guildCount: 0,
  channelCount: 0,
  reconnectAttempts: 0,
  lastError: null,
  guilds: [],
  authEnabled: false,
  adminClaimed: false,
  envTokenConfigured: false,
};

const EMPTY_STORE: BotStoreData = {
  prefix: '.',
  presence: { status: 'online', activityType: 'Playing', activityText: 'CheapVent Shop · .help' },
  shop: {
    title: '🛒 Boutique Officielle',
    description: '',
    color: '#5865F2',
    footer: '',
    bannerUrl: '',
    paymentMethods: [],
    paRoleIds: [],
    vouchChannelId: '',
    items: [],
  },
  ticketCategories: [],
  ticketPanel: {
    title: '🎫 Centre de Support',
    description: '',
    color: '#5865F2',
    footer: '',
    staffRoleIds: [],
    counter: 0,
  },
  activeTickets: [],
  giveaways: [],
  warnings: [],
  logs: [],
  logChannels: {},
};

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [status, setStatus] = useState<BotRuntimeStatus>(EMPTY_STATUS);
  const [storeData, setStoreData] = useState<BotStoreData>(EMPTY_STORE);
  const [selectedGuildId, setSelectedGuildId] = useState<string>('');
  const [loading, setLoading] = useState(true);

  // Modals & notifications
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [connecting, setConnecting] = useState(false);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'claim'>('login');
  const [passcodeInput, setPasscodeInput] = useState('');

  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const fetchAll = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([
        apiRequest<BotRuntimeStatus>('/api/bot/status'),
        apiRequest<BotStoreData>('/api/store'),
      ]);
      setStatus(s);
      setStoreData(d);
    } catch (err) {
      showToast('err', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // Real-time SSE updates
  useEffect(() => {
    const es = new EventSource('/api/events');
    es.addEventListener('status', (ev) => {
      try {
        const nextStatus = JSON.parse(ev.data) as BotRuntimeStatus;
        setStatus(nextStatus);
      } catch {
        // ignore
      }
    });
    es.addEventListener('store', (ev) => {
      try {
        const nextStore = JSON.parse(ev.data) as BotStoreData;
        setStoreData(nextStore);
      } catch {
        // ignore
      }
    });
    es.addEventListener('log', (ev) => {
      try {
        const entry = JSON.parse(ev.data) as LogEntry;
        setStoreData((prev) => ({
          ...prev,
          logs: [entry, ...prev.logs.filter((l) => l.id !== entry.id)].slice(0, 500),
        }));
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, []);

  // Keep selectedGuildId synced with connected guilds
  useEffect(() => {
    if (status.guilds.length > 0) {
      const exists = status.guilds.some((g) => g.id === selectedGuildId);
      if (!exists) {
        setSelectedGuildId(status.guilds[0].id);
      }
    } else {
      setSelectedGuildId('');
    }
  }, [status.guilds, selectedGuildId]);

  const selectedGuild = useMemo(
    () => status.guilds.find((g) => g.id === selectedGuildId) ?? status.guilds[0] ?? null,
    [status.guilds, selectedGuildId]
  );

  // Wrapper handling 401 admin auth challenge cleanly
  const runAction = async <T,>(fn: () => Promise<T>, okMsg?: string): Promise<T | null> => {
    try {
      const result = await fn();
      if (okMsg) showToast('ok', okMsg);
      return result;
    } catch (err) {
      const e = err as Error & { status?: number };
      if (e.status === 401) {
        setAuthMode('login');
        setAuthModalOpen(true);
      }
      showToast('err', e.message);
      return null;
    }
  };

  const handleConnectBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setConnecting(true);
    try {
      const res = await runAction(
        () =>
          apiRequest<BotRuntimeStatus>('/api/bot/connect', {
            method: 'POST',
            body: JSON.stringify({ token: tokenInput.trim() }),
          }),
        'Bot connecté à Discord (mode 24h/24 · 7j/7 actif) !'
      );
      if (res) {
        setStatus(res);
        setTokenInput('');
        setTokenModalOpen(false);
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnectBot = async () => {
    const res = await runAction(
      () => apiRequest<BotRuntimeStatus>('/api/bot/disconnect', { method: 'POST' }),
      'Bot déconnecté.'
    );
    if (res) setStatus(res);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim()) return;
    try {
      const endpoint = authMode === 'claim' ? '/api/auth/claim' : '/api/auth/login';
      const data = await apiRequest<{ token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ passcode: passcodeInput.trim() }),
      });
      setSessionToken(data.token);
      setPasscodeInput('');
      setAuthModalOpen(false);
      showToast('ok', 'Session administrateur déverrouillée.');
      void fetchAll();
    } catch (err) {
      showToast('err', (err as Error).message);
    }
  };

  const tabs: { id: TabId; label: string; icon: typeof LayoutGrid; count?: number }[] = [
    { id: 'overview', label: "Vue d'ensemble", icon: LayoutGrid },
    { id: 'shop', label: 'Shop & .mshop', icon: ShoppingBag, count: storeData.shop.items.length },
    {
      id: 'tickets',
      label: 'Tickets & Catégories',
      icon: Ticket,
      count: storeData.activeTickets.length || undefined,
    },
    { id: 'modgv', label: 'Modération & GV', icon: Gift },
    { id: 'servers', label: 'Serveurs & Salons', icon: Server, count: status.guildCount || undefined },
    { id: 'logs', label: 'Logs complets', icon: ScrollText, count: storeData.logs.length || undefined },
  ];

  return (
    <div className="min-h-screen bg-[#111214] text-[#F2F3F5]">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-5">
        {/* Top Identity Header matching screenshot */}
        <header className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="relative w-12 h-12 rounded-full bg-[#2B2D31] border border-white/10 overflow-hidden shrink-0">
              {status.avatarUrl ? (
                <img
                  src={status.avatarUrl}
                  alt={status.username ?? 'Bot'}
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center font-bold text-sm text-[#949BA4]">
                  HB
                </div>
              )}
              <span
                className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 border-[#111214] ${
                  status.connected ? 'bg-[#23A55A]' : 'bg-[#80848E]'
                }`}
                title={status.connected ? 'Connecté' : 'Déconnecté'}
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold text-white truncate">
                  {status.username || 'CheapVent BOT (APP)'}
                </h1>
                <span className="text-xs font-bold text-[#5865F2] shrink-0">BOT</span>
                {status.discriminator && status.discriminator !== '0' && (
                  <span className="text-xs text-[#949BA4] font-mono-tabular">
                    #{status.discriminator}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-[#949BA4] mt-0.5">
                {status.connected ? (
                  <>
                    <Wifi className="w-3.5 h-3.5 text-[#23A55A] shrink-0" />
                    <span className="text-[#23A55A] font-medium">Connecté à la Gateway</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">Ping: {status.ping}ms</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-[#949BA4] shrink-0" />
                    <span>
                      {status.connecting
                        ? 'Connexion à la Gateway Discord...'
                        : 'Hors ligne · Cliquez sur Token pour connecter le bot'}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {status.guilds.length > 0 && (
              <select
                value={selectedGuildId}
                onChange={(e) => setSelectedGuildId(e.target.value)}
                className="bg-[#1E1F24] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#5865F2]"
                aria-label="Serveur actif"
              >
                {status.guilds.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => void fetchAll()}
              className="p-2 rounded-lg bg-[#1E1F24] hover:bg-[#2B2D31] border border-white/[0.08] text-[#DBDEE1] transition-colors"
              title="Actualiser"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setTokenModalOpen(true)}
              className="px-3.5 py-2 rounded-lg bg-[#1E1F24] hover:bg-[#2B2D31] border border-white/[0.08] text-xs font-mono-tabular text-[#DBDEE1] flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#7983F5]" />
              <span>Token : {status.maskedToken}</span>
            </button>

            {(!status.authEnabled || !getSessionToken()) && (
              <button
                type="button"
                onClick={() => {
                  setAuthMode(status.authEnabled ? 'login' : 'claim');
                  setAuthModalOpen(true);
                }}
                className="p-2 rounded-lg bg-[#1E1F24] hover:bg-[#2B2D31] border border-white/[0.08] text-[#949BA4] hover:text-white transition-colors"
                title={
                  status.authEnabled
                    ? 'Déverrouiller session admin'
                    : 'Définir un code secret admin'
                }
              >
                <Lock className="w-4 h-4" />
              </button>
            )}

            {status.connected ? (
              <button
                type="button"
                onClick={handleDisconnectBot}
                className="px-4 py-2 rounded-lg bg-[#DA373C]/15 hover:bg-[#DA373C]/25 border border-[#DA373C]/40 text-xs font-semibold text-[#F27D80] flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <Power className="w-3.5 h-3.5" />
                Déconnecter
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setTokenModalOpen(true)}
                className="px-4 py-2 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <Power className="w-3.5 h-3.5" />
                Connecter
              </button>
            )}
          </div>
        </header>

        {/* Error / Toast Banners */}
        {status.lastError && !status.connected && (
          <div className="bg-[#DA373C]/12 border border-[#DA373C]/35 rounded-xl px-4 py-3 text-xs text-[#F4A2A4]">
            <strong>Erreur Discord :</strong> {status.lastError}
          </div>
        )}

        {toast && (
          <div
            className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between border ${
              toast.type === 'ok'
                ? 'bg-[#23A55A]/15 border-[#23A55A]/35 text-[#7AE0A5]'
                : 'bg-[#DA373C]/15 border-[#DA373C]/35 text-[#F4A2A4]'
            }`}
          >
            <span>{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Horizontal Navigation Tabs (matching screenshot) */}
        <nav className="flex items-center gap-2 overflow-x-auto pb-2 border-b border-white/[0.06]">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#5865F2] text-white'
                    : 'text-[#949BA4] hover:text-white hover:bg-[#1E1F24]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && tab.count > 0 && (
                  <span
                    className={`font-mono-tabular text-[11px] ${
                      isActive ? 'text-white/80' : 'text-[#949BA4]'
                    }`}
                  >
                    ({tab.count})
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Active Tab Viewport */}
        <main>
          {activeTab === 'overview' && (
            <OverviewTab
              status={status}
              presence={storeData.presence}
              onOpenTokenModal={() => setTokenModalOpen(true)}
              onSavePresence={async (presence: PresenceConfig) => {
                await runAction(
                  () =>
                    apiRequest('/api/bot/presence', {
                      method: 'POST',
                      body: JSON.stringify(presence),
                    }),
                  'Présence Discord mise à jour en direct !'
                );
              }}
            />
          )}

          {activeTab === 'shop' && (
            <ShopTab
              status={status}
              shop={storeData.shop}
              prefix={storeData.prefix}
              selectedGuild={selectedGuild}
              onSaveShop={async (next: ShopConfig) => {
                await runAction(
                  () =>
                    apiRequest('/api/shop', {
                      method: 'PUT',
                      body: JSON.stringify(next),
                    }),
                  'Shop enregistré et synchronisé avec .mshop !'
                );
              }}
              onSendShopMenu={async (channelId, category) => {
                if (!selectedGuild) return;
                await runAction(
                  () =>
                    apiRequest('/api/shop/send', {
                      method: 'POST',
                      body: JSON.stringify({ guildId: selectedGuild.id, channelId, category }),
                    }),
                  'Menu Shop envoyé sur Discord !'
                );
              }}
              onSendSay={async (channelId, content) => {
                if (!selectedGuild) return;
                await runAction(
                  () =>
                    apiRequest('/api/commands/say', {
                      method: 'POST',
                      body: JSON.stringify({ guildId: selectedGuild.id, channelId, content }),
                    }),
                  'Message .say envoyé et enregistré dans les logs !'
                );
              }}
              onSendEmbed={async (channelId, embed) => {
                if (!selectedGuild) return;
                await runAction(
                  () =>
                    apiRequest('/api/commands/embed', {
                      method: 'POST',
                      body: JSON.stringify({
                        guildId: selectedGuild.id,
                        channelId,
                        ...embed,
                      }),
                    }),
                  'Embed envoyé et enregistré dans les logs !'
                );
              }}
            />
          )}

          {activeTab === 'tickets' && (
            <TicketsTab
              status={status}
              categories={storeData.ticketCategories}
              panel={storeData.ticketPanel}
              activeTickets={storeData.activeTickets}
              selectedGuild={selectedGuild}
              onSaveConfig={async (
                ticketCategories: TicketCategoryConfig[],
                ticketPanel: TicketPanelConfig
              ) => {
                await runAction(
                  () =>
                    apiRequest('/api/tickets/config', {
                      method: 'PUT',
                      body: JSON.stringify({ ticketCategories, ticketPanel }),
                    }),
                  'Configuration des tickets enregistrée !'
                );
              }}
              onSetupCategories={async () => {
                if (!selectedGuild) return;
                await runAction(
                  () =>
                    apiRequest('/api/tickets/setup-categories', {
                      method: 'POST',
                      body: JSON.stringify({ guildId: selectedGuild.id }),
                    }),
                  'Les 7 catégories de tickets ont été créées sur votre serveur Discord !'
                );
              }}
              onSendPanel={async (channelId) => {
                if (!selectedGuild) return;
                await runAction(
                  () =>
                    apiRequest('/api/tickets/send-panel', {
                      method: 'POST',
                      body: JSON.stringify({ guildId: selectedGuild.id, channelId }),
                    }),
                  'Panel de tickets envoyé avec succès !'
                );
              }}
            />
          )}

          {activeTab === 'modgv' && (
            <ModGvTab
              status={status}
              prefix={storeData.prefix}
              giveaways={storeData.giveaways}
              warnings={storeData.warnings}
              selectedGuild={selectedGuild}
              onCreateGiveaway={async (opts) => {
                if (!selectedGuild) return;
                await runAction(
                  () =>
                    apiRequest('/api/giveaways/create', {
                      method: 'POST',
                      body: JSON.stringify({ guildId: selectedGuild.id, ...opts }),
                    }),
                  'Giveaway lancé sur Discord !'
                );
              }}
              onEndGiveaway={async (messageId) => {
                await runAction(
                  () => apiRequest(`/api/giveaways/${messageId}/end`, { method: 'POST' }),
                  'Giveaway terminé et gagnant(s) tirés !'
                );
              }}
              onRerollGiveaway={async (messageId) => {
                await runAction(
                  () => apiRequest(`/api/giveaways/${messageId}/reroll`, { method: 'POST' }),
                  'Reroll effectué !'
                );
              }}
              onDeleteGiveaway={async (messageId) => {
                await runAction(
                  () => apiRequest(`/api/giveaways/${messageId}`, { method: 'DELETE' }),
                  'Giveaway supprimé.'
                );
              }}
            />
          )}

          {activeTab === 'servers' && (
            <ServersTab
              status={status}
              selectedGuildId={selectedGuild?.id ?? ''}
              onSelectGuild={setSelectedGuildId}
            />
          )}

          {activeTab === 'logs' && (
            <LogsTab
              status={status}
              logs={storeData.logs}
              logChannelsMap={storeData.logChannels}
              selectedGuild={selectedGuild}
              onSetupLogs={async () => {
                if (!selectedGuild) return;
                await runAction(
                  () =>
                    apiRequest('/api/logs/setup', {
                      method: 'POST',
                      body: JSON.stringify({ guildId: selectedGuild.id }),
                    }),
                  'Salons de logs créés et reliés sur votre serveur Discord !'
                );
              }}
              onSaveLogChannels={async (channels: LogChannelsConfig) => {
                if (!selectedGuild) return;
                await runAction(
                  () =>
                    apiRequest('/api/logs/channels', {
                      method: 'PUT',
                      body: JSON.stringify({ guildId: selectedGuild.id, channels }),
                    }),
                  'Salons de logs enregistrés !'
                );
              }}
              onClearLogs={async () => {
                await runAction(
                  () => apiRequest('/api/logs', { method: 'DELETE' }),
                  'Historique des logs vidé.'
                );
              }}
            />
          )}
        </main>
      </div>

      {/* Token Connection Modal */}
      {tokenModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#1E1F24] border border-white/10 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">Connexion au Bot Discord</h2>
              <button
                type="button"
                onClick={() => setTokenModalOpen(false)}
                className="text-[#949BA4] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#949BA4] leading-relaxed">
              Collez votre token Discord Bot ci-dessous pour démarrer la connexion WebSocket 24h/24 &amp; 7j/7. Le token reste uniquement en mémoire sur le serveur.
            </p>
            <form onSubmit={handleConnectBot} className="space-y-4">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#949BA4] mb-1.5">
                  Token du Bot Discord
                </label>
                <input
                  type="password"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Collez le token du bot ici..."
                  required
                  className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3.5 py-2.5 text-sm font-mono-tabular text-white focus:outline-none focus:border-[#5865F2]"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTokenModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-[#2B2D31] hover:bg-[#35373C] text-xs font-medium text-white"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={connecting}
                  className="px-4 py-2 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] disabled:opacity-50 text-xs font-semibold text-white"
                >
                  {connecting ? 'Connexion...' : 'Connecter 24/7'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Optional Admin Passcode Modal */}
      {authModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-[#1E1F24] border border-white/10 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">
                {authMode === 'claim'
                  ? 'Définir un code Administrateur'
                  : 'Accès Administrateur requis'}
              </h2>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="text-[#949BA4] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#949BA4]">
              {authMode === 'claim'
                ? 'Protégez les actions du tableau de bord (connexion bot, shop, embeds) avec un code secret.'
                : 'Entrez votre code secret administrateur pour effectuer des modifications.'}
            </p>
            <form onSubmit={handleAuthSubmit} className="space-y-4">
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Code secret (min. 4 caractères)"
                required
                className="w-full bg-[#141518] border border-white/[0.08] rounded-lg px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#5865F2]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAuthModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-[#2B2D31] text-xs font-medium text-white"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-[#5865F2] hover:bg-[#4752C4] text-xs font-semibold text-white"
                >
                  Valider
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
