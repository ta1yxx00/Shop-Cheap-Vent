import {
  ActionRowBuilder,
  ActivityType,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  Colors,
  EmbedBuilder,
  GatewayIntentBits,
  Guild,
  GuildMember,
  Message,
  ModalBuilder,
  OverwriteType,
  Partials,
  PermissionsBitField,
  PermissionFlagsBits,
  Role,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextChannel,
  TextInputBuilder,
  TextInputStyle,
  type ColorResolvable,
  type Interaction,
} from 'discord.js';
import { store } from './store.ts';
import type {
  ActiveTicket,
  ActivityTypeName,
  BotRuntimeStatus,
  GiveawayRecord,
  GuildSummary,
  LogCategory,
  LogEntry,
  PresenceConfig,
  ShopItem,
} from './types.ts';

function parseHexColor(input: string | undefined, fallback = 0x5865f2): ColorResolvable {
  if (!input) return fallback;
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return parseInt(cleaned, 16);
  }
  return fallback;
}

function parseDurationMs(raw: string): number | null {
  const match = raw.trim().toLowerCase().match(/^(\d+)(s|m|h|j|d|w)$/);
  if (!match) return null;
  const val = parseInt(match[1], 10);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = match[2];
  const multipliers: Record<string, number> = {
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    j: 86_400_000,
    d: 86_400_000,
    w: 604_800_000,
  };
  return val * (multipliers[unit] ?? 60_000);
}

function formatDurationFr(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}j`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(' ');
}

function parseDiscordEmoji(raw: string, fallback = '📩'): string | { id: string; name?: string; animated?: boolean } {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  const customMatch = trimmed.match(/^<(a?):([a-zA-Z0-9_]+):(\d{15,22})>$/);
  if (customMatch) {
    return {
      animated: customMatch[1] === 'a',
      name: customMatch[2],
      id: customMatch[3],
    };
  }
  if (/^\d{15,22}$/.test(trimmed)) {
    return { id: trimmed };
  }
  // Single or standard unicode emoji
  if (trimmed.length <= 12 && !trimmed.includes(' ')) {
    return trimmed;
  }
  return fallback;
}

function maskToken(token: string | null): string {
  if (!token) return 'Aucun token configuré';
  if (token.length <= 14) return '••••••••••••';
  return `${token.slice(0, 10)}...${token.slice(-6)}`;
}

function resolveActivityType(name: ActivityTypeName): ActivityType {
  switch (name) {
    case 'Watching':
      return ActivityType.Watching;
    case 'Listening':
      return ActivityType.Listening;
    case 'Streaming':
      return ActivityType.Streaming;
    case 'Competing':
      return ActivityType.Competing;
    default:
      return ActivityType.Playing;
  }
}

export class DiscordBotManager {
  private client: Client | null = null;
  private activeToken: string | null = null;
  private manualDisconnect = false;
  private connecting = false;
  private connectedAt: number | null = null;
  private reconnectAttempts = 0;
  private lastError: string | null = null;
  private giveawayTimer: NodeJS.Timeout | null = null;
  private keepAliveTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private presenceSyncTick = 0;
  private ticketPingCooldowns: Map<string, number> = new Map();
  private processedMessageIds: Map<string, number> = new Map();
  private processedInteractionIds: Map<string, number> = new Map();
  private sseCallbacks: Set<(event: string, payload: unknown) => void> = new Set();

  private isDuplicateEvent(cache: Map<string, number>, id: string): boolean {
    const now = Date.now();
    if (cache.has(id)) return true;
    cache.set(id, now);
    if (cache.size > 500) {
      for (const [k, ts] of cache.entries()) {
        if (now - ts > 60_000) cache.delete(k);
      }
    }
    return false;
  }

  public onEvent(cb: (event: string, payload: unknown) => void): () => void {
    this.sseCallbacks.add(cb);
    return () => this.sseCallbacks.delete(cb);
  }

  private emit(event: string, payload: unknown): void {
    for (const cb of this.sseCallbacks) {
      try {
        cb(event, payload);
      } catch {
        // ignore
      }
    }
  }

  private sanitizeToken(raw: string | undefined | null): string {
    if (!raw) return '';
    return raw
      .trim()
      .replace(/^["']+|["']+$/g, '')
      .replace(/^bot\s+/i, '')
      .replace(/\s+/g, '');
  }

  public async autoConnectFromEnv(): Promise<void> {
    this.startWatchdog();
    const envToken = this.sanitizeToken(process.env.DISCORD_BOT_TOKEN);
    if (!envToken) {
      console.warn('[Bot] DISCORD_BOT_TOKEN absent ou vide.');
      return;
    }
    this.activeToken = envToken;
    this.manualDisconnect = false;
    try {
      await this.connect(envToken);
    } catch (err) {
      console.error('Auto-connect from DISCORD_BOT_TOKEN failed:', err);
      if (!this.manualDisconnect && this.activeToken) {
        this.scheduleReconnect();
      }
    }
  }

  public startWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      if (this.manualDisconnect || this.connecting || this.client?.isReady()) return;
      const tokenToUse = this.activeToken || this.sanitizeToken(process.env.DISCORD_BOT_TOKEN) || null;
      if (!tokenToUse) return;
      this.activeToken = tokenToUse;
      this.scheduleReconnect();
    }, 30_000);
  }

  public ensureConnected(): void {
    if (this.manualDisconnect || this.connecting || this.client?.isReady()) return;
    const tokenToUse = this.activeToken || this.sanitizeToken(process.env.DISCORD_BOT_TOKEN) || null;
    if (!tokenToUse) return;
    this.activeToken = tokenToUse;
    this.startWatchdog();
    this.scheduleReconnect();
  }

  public async connect(token: string): Promise<BotRuntimeStatus> {
    const cleanToken = this.sanitizeToken(token);
    if (!cleanToken || cleanToken.length < 20) {
      throw new Error('Token Discord invalide.');
    }

    await this.disconnectInternal(false);

    this.activeToken = cleanToken;
    this.manualDisconnect = false;
    this.connecting = true;
    this.lastError = null;
    this.startWatchdog();
    this.emit('status', this.getStatus(false, false));

    const client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.DirectMessages,
      ],
      partials: [Partials.Channel, Partials.Message],
    });

    this.client = client;

    return new Promise<BotRuntimeStatus>((resolve, reject) => {
      let settled = false;

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.connecting = false;
          this.lastError = 'Délai de connexion à la Gateway Discord dépassé, nouvelle tentative...';
          if (!this.manualDisconnect && this.activeToken) {
            this.scheduleReconnect();
          }
          reject(new Error(this.lastError));
        }
      }, 20_000);

      client.once('ready', async () => {
        clearTimeout(timeout);
        this.connecting = false;
        this.connectedAt = Date.now();
        this.reconnectAttempts = 0;
        this.lastError = null;
        await this.applyPresence(store.get().presence);
        this.startBackgroundLoops();
        console.log(`[Bot] Connecté en tant que ${client.user?.tag} (${client.guilds.cache.size} serveur(s)).`);

        await this.recordLog({
          category: 'system',
          action: 'Bot connecté (24/7)',
          actorTag: client.user?.tag ?? 'Bot',
          actorId: client.user?.id ?? '0',
          guildId: 'global',
          guildName: 'Système',
          details: `Connecté en tant que ${client.user?.tag} sur ${client.guilds.cache.size} serveur(s).`,
          color: '#23A55A',
        });

        this.emit('status', this.getStatus(false, false));
        if (!settled) {
          settled = true;
          resolve(this.getStatus(false, false));
        }
      });

      client.on('error', (err) => {
        this.lastError = err.message;
        console.error('[Discord Client Error]', err);
        this.emit('status', this.getStatus(false, false));
      });

      client.on('shardError', (err) => {
        this.lastError = err.message;
        console.error('[Discord Shard Error]', err);
        if (!this.manualDisconnect && this.activeToken && !client.isReady()) {
          this.scheduleReconnect();
        }
        this.emit('status', this.getStatus(false, false));
      });

      client.on('invalidated', () => {
        console.warn('[Discord Session Invalidated] Scheduling reconnect...');
        if (!this.manualDisconnect && this.activeToken) {
          this.scheduleReconnect();
        }
        this.emit('status', this.getStatus(false, false));
      });

      client.on('shardDisconnect', () => {
        if (!this.manualDisconnect && this.activeToken) {
          this.scheduleReconnect();
        }
        this.emit('status', this.getStatus(false, false));
      });

      client.on('shardResume', () => {
        this.lastError = null;
        this.reconnectAttempts = 0;
        void this.applyPresence(store.get().presence);
        this.emit('status', this.getStatus(false, false));
      });

      client.on('guildCreate', (guild) => {
        void this.recordLog({
          category: 'system',
          action: 'Nouveau serveur rejoint',
          actorTag: client.user?.tag ?? 'Bot',
          actorId: client.user?.id ?? '0',
          guildId: guild.id,
          guildName: guild.name,
          details: `Le bot a rejoint "${guild.name}" (${guild.memberCount} membres).`,
          color: '#5865F2',
        });
        this.emit('status', this.getStatus(false, false));
      });

      client.on('messageCreate', (msg) => {
        void this.handleMessage(msg).catch((err) => {
          console.error('[Command Error]', err);
        });
      });

      client.on('interactionCreate', (interaction) => {
        void this.handleInteraction(interaction).catch((err: any) => {
          if (err?.code === 40060 || err?.code === 10062) {
            return;
          }
          console.error('[Interaction Error]', err);
        });
      });

      client.login(cleanToken).catch((err: Error) => {
        clearTimeout(timeout);
        this.connecting = false;
        const msg = err?.message || 'Échec de connexion à Discord.';
        const lower = msg.toLowerCase();
        const isPermanentAuthError =
          lower.includes('disallowed intents') ||
          lower.includes('invalid token') ||
          lower.includes('invalid authorization header');

        if (lower.includes('disallowed intents')) {
          this.lastError =
            'Intents privilégiés désactivés : activez "Message Content Intent" et "Server Members Intent" dans le Discord Developer Portal > Bot.';
          this.activeToken = null;
        } else if (lower.includes('invalid token') || lower.includes('invalid authorization header')) {
          this.lastError = 'Token Discord invalide ou mal collé (vérifiez qu’il n’a ni guillemets, ni espace, ni retour à la ligne).';
          this.activeToken = null;
        } else {
          this.lastError = `${msg} — Reconnexion automatique en cours...`;
        }

        this.client = null;
        if (!isPermanentAuthError && !this.manualDisconnect && this.activeToken) {
          this.scheduleReconnect();
        }
        this.emit('status', this.getStatus(false, false));
        if (!settled) {
          settled = true;
          reject(new Error(this.lastError));
        }
      });
    });
  }

  private scheduleReconnect(): void {
    if (this.manualDisconnect || !this.activeToken || this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    const delay = Math.min(30_000, 3000 * Math.min(10, this.reconnectAttempts));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualDisconnect && this.activeToken && !this.client?.isReady() && !this.connecting) {
        this.connect(this.activeToken).catch((err) => {
          console.error('[Auto-Reconnect failed]', err);
        });
      }
    }, delay);
  }

  private startBackgroundLoops(): void {
    if (this.giveawayTimer) clearInterval(this.giveawayTimer);
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);

    this.giveawayTimer = setInterval(() => {
      void this.checkGiveaways();
    }, 5000);

    // 24/7 Gateway heartbeat, presence keep-alive & status push to dashboard
    this.keepAliveTimer = setInterval(() => {
      if (this.client?.isReady()) {
        this.presenceSyncTick += 1;
        if (this.presenceSyncTick >= 4) {
          this.presenceSyncTick = 0;
          const p = store.get().presence;
          if (this.client.user) {
            const activities = p.activityText.trim()
              ? [{ name: p.activityText.trim(), type: resolveActivityType(p.activityType) }]
              : [];
            this.client.user.setPresence({ status: p.status, activities });
          }
        }
        this.emit('status', this.getStatus(false, false));
      } else if (!this.manualDisconnect && this.activeToken && !this.connecting) {
        this.scheduleReconnect();
      }
    }, 15_000);
  }

  private async disconnectInternal(isManual: boolean): Promise<void> {
    this.manualDisconnect = isManual;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.giveawayTimer) {
      clearInterval(this.giveawayTimer);
      this.giveawayTimer = null;
    }
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
    if (this.client) {
      try {
        this.client.removeAllListeners();
        await this.client.destroy();
      } catch {
        // ignore
      }
      this.client = null;
    }
    this.connectedAt = null;
    this.connecting = false;
    if (isManual) {
      this.activeToken = null;
      if (this.watchdogTimer) {
        clearInterval(this.watchdogTimer);
        this.watchdogTimer = null;
      }
    }
  }

  public async disconnect(): Promise<BotRuntimeStatus> {
    const prevTag = this.client?.user?.tag ?? 'Bot';
    const prevId = this.client?.user?.id ?? '0';
    await this.disconnectInternal(true);
    await this.recordLog({
      category: 'system',
      action: 'Bot déconnecté',
      actorTag: prevTag,
      actorId: prevId,
      guildId: 'global',
      guildName: 'Système',
      details: 'Déconnexion manuelle depuis le tableau de bord.',
      color: '#DA373C',
    });
    const status = this.getStatus(false, false);
    this.emit('status', status);
    return status;
  }

  public async applyPresence(presence: PresenceConfig): Promise<void> {
    store.get().presence = presence;
    store.save();
    if (this.client?.user) {
      const activities = presence.activityText.trim()
        ? [
            {
              name: presence.activityText.trim(),
              type: resolveActivityType(presence.activityType),
            },
          ]
        : [];
      this.client.user.setPresence({
        status: presence.status,
        activities,
      });
    }
    this.emit('store', store.get());
  }

  public getStatus(authEnabled: boolean, adminClaimed: boolean): BotRuntimeStatus {
    const ready = Boolean(this.client?.isReady());
    const user = this.client?.user ?? null;
    const guilds: GuildSummary[] = [];
    let channelCount = 0;

    if (this.client && ready) {
      for (const guild of this.client.guilds.cache.values()) {
        const textChannels = guild.channels.cache
          .filter(
            (c) =>
              c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement
          )
          .map((c) => ({
            id: c.id,
            name: c.name,
            parentName: c.parent?.name ?? null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));

        channelCount += textChannels.length;

        const categories = guild.channels.cache
          .filter((c) => c.type === ChannelType.GuildCategory)
          .map((c) => ({ id: c.id, name: c.name }))
          .sort((a, b) => a.name.localeCompare(b.name));

        const roles = guild.roles.cache
          .filter((r) => r.id !== guild.id && !r.managed)
          .map((r) => ({
            id: r.id,
            name: r.name,
            color: r.hexColor,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));

        guilds.push({
          id: guild.id,
          name: guild.name,
          memberCount: guild.memberCount,
          iconUrl: guild.iconURL({ size: 128 }),
          textChannels,
          categories,
          roles,
        });
      }
    }

    return {
      connected: ready,
      connecting: this.connecting,
      hasToken: Boolean(this.activeToken),
      maskedToken: maskToken(this.activeToken),
      username: user?.username ?? null,
      discriminator: user?.discriminator ?? null,
      tag: user?.tag ?? null,
      botId: user?.id ?? null,
      avatarUrl: user?.displayAvatarURL({ size: 256 }) ?? null,
      createdAt: user?.createdAt ? user.createdAt.toISOString() : null,
      ping: ready && this.client ? Math.max(0, Math.round(this.client.ws.ping)) : 0,
      connectedAt: this.connectedAt,
      uptimeMs: ready && this.connectedAt ? Date.now() - this.connectedAt : 0,
      guildCount: guilds.length,
      channelCount,
      reconnectAttempts: this.reconnectAttempts,
      lastError: this.lastError,
      guilds,
      authEnabled,
      adminClaimed,
      envTokenConfigured: Boolean(process.env.DISCORD_BOT_TOKEN?.trim()),
    };
  }

  public hasPA(member: GuildMember | null): boolean {
    if (!member) return false;
    if (member.id === member.guild.ownerId) return true;
    if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
    const paRoleIds = store.get().shop.paRoleIds;
    return member.roles.cache.some(
      (r) =>
        paRoleIds.includes(r.id) ||
        r.name.toLowerCase() === 'pa' ||
        r.name.toLowerCase() === 'perm admin' ||
        r.name.toLowerCase().includes('[pa]')
    );
  }

  public async recordLog(
    entry: Omit<LogEntry, 'id' | 'timestamp'>,
    guild?: Guild | null
  ): Promise<void> {
    const logItem: LogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      ...entry,
    };

    const data = store.get();
    data.logs.unshift(logItem);
    if (data.logs.length > 500) {
      data.logs = data.logs.slice(0, 500);
    }
    store.save();
    this.emit('log', logItem);

    // Send to configured Discord Log Channel
    const targetGuild =
      guild ??
      (entry.guildId !== 'global' ? this.client?.guilds.cache.get(entry.guildId) ?? null : null);

    if (targetGuild) {
      const cfg = store.getGuildLogChannels(targetGuild.id);
      const channelId =
        (entry.category !== 'system' ? cfg[entry.category] : '') || cfg.global;
      if (channelId) {
        const ch = targetGuild.channels.cache.get(channelId);
        if (ch && ch.isTextBased()) {
          const embed = new EmbedBuilder()
            .setColor(parseHexColor(entry.color, 0x5865f2))
            .setTitle(`📋 ${entry.action}`)
            .setDescription(entry.details)
            .addFields(
              { name: 'Catégorie', value: entry.category.toUpperCase(), inline: true },
              {
                name: 'Auteur',
                value: `${entry.actorTag} (\`${entry.actorId}\`)`,
                inline: true,
              }
            )
            .setTimestamp(new Date(logItem.timestamp))
            .setFooter({ text: `CheapVent Logs · ${targetGuild.name}` });
          ch.send({ embeds: [embed] }).catch(() => {});
        }
      }
    }
  }

  // ==================== DASHBOARD ACTIONS ====================

  public async sendMessageToChannel(
    guildId: string,
    channelId: string,
    content: string,
    actor = 'Dashboard Admin'
  ): Promise<void> {
    if (!this.client?.isReady()) throw new Error('Le bot doit être connecté.');
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) throw new Error('Serveur introuvable.');
    const ch = guild.channels.cache.get(channelId);
    if (!ch || !ch.isTextBased()) throw new Error('Salon textuel introuvable.');
    await ch.send({ content });
    await this.recordLog(
      {
        category: 'commands',
        action: 'Message envoyé (.say via Dashboard)',
        actorTag: actor,
        actorId: this.client.user?.id ?? 'dashboard',
        guildId: guild.id,
        guildName: guild.name,
        details: `Salon <#${ch.id}> : ${content.slice(0, 200)}`,
        color: '#5865F2',
      },
      guild
    );
  }

  public async sendEmbedToChannel(
    guildId: string,
    channelId: string,
    opts: { title: string; description: string; color?: string; footer?: string },
    actor = 'Dashboard Admin'
  ): Promise<void> {
    if (!this.client?.isReady()) throw new Error('Le bot doit être connecté.');
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) throw new Error('Serveur introuvable.');
    const ch = guild.channels.cache.get(channelId);
    if (!ch || !ch.isTextBased()) throw new Error('Salon textuel introuvable.');

    const embed = new EmbedBuilder()
      .setColor(parseHexColor(opts.color, 0x5865f2))
      .setTitle(opts.title || null)
      .setDescription(opts.description || '\u200b')
      .setTimestamp();
    if (opts.footer) embed.setFooter({ text: opts.footer });

    await ch.send({ embeds: [embed] });
    await this.recordLog(
      {
        category: 'commands',
        action: 'Embed envoyé (.embed via Dashboard)',
        actorTag: actor,
        actorId: this.client.user?.id ?? 'dashboard',
        guildId: guild.id,
        guildName: guild.name,
        details: `Salon <#${ch.id}> · Titre : "${opts.title}"`,
        color: opts.color || '#5865F2',
      },
      guild
    );
  }

  public async setupTicketCategoriesOnGuild(guildId: string): Promise<string[]> {
    if (!this.client?.isReady()) throw new Error('Le bot doit être connecté.');
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) throw new Error('Serveur introuvable.');

    const categories = store.get().ticketCategories;
    const createdOrLinked: string[] = [];

    for (const cat of categories) {
      const existingId = cat.discordCategoryIds[guild.id];
      const existingChannel = existingId ? guild.channels.cache.get(existingId) : null;

      if (existingChannel && existingChannel.type === ChannelType.GuildCategory) {
        createdOrLinked.push(`${cat.label} (existante)`);
        continue;
      }

      // Check by name before creating
      const byName = guild.channels.cache.find(
        (c) =>
          c.type === ChannelType.GuildCategory &&
          (c.name.toLowerCase() === cat.discordCategoryName.toLowerCase() ||
            c.name.toLowerCase().includes(cat.label.replace('…', '').toLowerCase()))
      );

      if (byName) {
        cat.discordCategoryIds[guild.id] = byName.id;
        createdOrLinked.push(`${cat.label} (liée)`);
      } else {
        const created = await guild.channels.create({
          name: cat.discordCategoryName,
          type: ChannelType.GuildCategory,
          reason: `Catégorie ticket automatique pour ${cat.label}`,
        });
        cat.discordCategoryIds[guild.id] = created.id;
        createdOrLinked.push(`${cat.label} (créée)`);
      }
    }

    store.save();
    await this.recordLog(
      {
        category: 'tickets',
        action: 'Catégories Tickets synchronisées',
        actorTag: this.client.user?.tag ?? 'Dashboard',
        actorId: this.client.user?.id ?? '0',
        guildId: guild.id,
        guildName: guild.name,
        details: `7 catégories configurées : ${createdOrLinked.join(', ')}`,
        color: '#23A55A',
      },
      guild
    );
    return createdOrLinked;
  }

  public async setupLogChannelsOnGuild(guildId: string): Promise<Record<string, string>> {
    if (!this.client?.isReady()) throw new Error('Le bot doit être connecté.');
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) throw new Error('Serveur introuvable.');

    let logsCategory = guild.channels.cache.find(
      (c) => c.type === ChannelType.GuildCategory && c.name.toLowerCase().includes('logs')
    );

    if (!logsCategory) {
      logsCategory = await guild.channels.create({
        name: '📁・LOGS',
        type: ChannelType.GuildCategory,
        permissionOverwrites: [
          {
            id: guild.id,
            type: OverwriteType.Role,
            deny: [PermissionFlagsBits.ViewChannel],
          },
          {
            id: this.client.user!.id,
            type: OverwriteType.Member,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.EmbedLinks,
            ],
          },
        ],
      });
    }

    const specs: { key: keyof ReturnType<typeof store.getGuildLogChannels>; name: string }[] = [
      { key: 'shop', name: 'logs-shop' },
      { key: 'tickets', name: 'logs-tickets' },
      { key: 'moderation', name: 'logs-modération' },
      { key: 'giveaways', name: 'logs-giveaways' },
      { key: 'commands', name: 'logs-commandes' },
    ];

    const cfg = store.getGuildLogChannels(guild.id);
    for (const spec of specs) {
      let ch = guild.channels.cache.find(
        (c) => c.type === ChannelType.GuildText && c.name === spec.name
      );
      if (!ch) {
        ch = await guild.channels.create({
          name: spec.name,
          type: ChannelType.GuildText,
          parent: logsCategory.id,
        });
      }
      cfg[spec.key] = ch.id;
      if (!cfg.global && spec.key === 'commands') {
        cfg.global = ch.id;
      }
    }

    store.save();
    await this.recordLog(
      {
        category: 'system',
        action: 'Système de Logs initialisé',
        actorTag: this.client.user?.tag ?? 'Bot',
        actorId: this.client.user?.id ?? '0',
        guildId: guild.id,
        guildName: guild.name,
        details: 'Salons de logs créés et reliés automatiquement.',
        color: '#23A55A',
      },
      guild
    );

    return { ...cfg };
  }

  public async sendTicketPanel(guildId: string, channelId: string): Promise<void> {
    if (!this.client?.isReady()) throw new Error('Le bot doit être connecté.');
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) throw new Error('Serveur introuvable.');
    const ch = guild.channels.cache.get(channelId);
    if (!ch || !ch.isTextBased()) throw new Error('Salon textuel introuvable.');

    // Auto-ensure categories exist on guild first
    await this.setupTicketCategoriesOnGuild(guildId);

    const data = store.get();
    const panel = data.ticketPanel;
    const cats = data.ticketCategories;

    const embed = new EmbedBuilder()
      .setColor(parseHexColor(panel.color, 0x5865f2))
      .setTitle(panel.title)
      .setDescription(
        `${panel.description}\n\n` +
          cats.map((c) => `${c.emoji} **${c.label}** — ${c.description}`).join('\n')
      )
      .setFooter({ text: panel.footer })
      .setTimestamp();

    const select = new StringSelectMenuBuilder()
      .setCustomId('ticket_open_select')
      .setPlaceholder('🎫 Choisissez une catégorie de ticket...')
      .addOptions(
        cats.map((c) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(c.label)
            .setValue(c.id)
            .setDescription(c.description.slice(0, 100))
            .setEmoji(parseDiscordEmoji(c.emoji, '📩'))
        )
      );

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
    await ch.send({ embeds: [embed], components: [row] });

    await this.recordLog(
      {
        category: 'tickets',
        action: 'Panel Tickets envoyé',
        actorTag: this.client.user?.tag ?? 'Dashboard',
        actorId: this.client.user?.id ?? '0',
        guildId: guild.id,
        guildName: guild.name,
        details: `Panel envoyé dans <#${ch.id}> avec ${cats.length} catégories.`,
        color: '#5865F2',
      },
      guild
    );
  }

  public async sendShopPanel(guildId: string, channelId: string, filterCat?: string): Promise<void> {
    if (!this.client?.isReady()) throw new Error('Le bot doit être connecté.');
    const guild = this.client.guilds.cache.get(guildId);
    if (!guild) throw new Error('Serveur introuvable.');
    const ch = guild.channels.cache.get(channelId);
    if (!ch || !ch.isTextBased()) throw new Error('Salon introuvable.');

    const payload = this.buildShopPayload(filterCat);
    await ch.send(payload);
  }

  private buildShopPayload(filterCat?: string) {
    const shop = store.get().shop;
    const categories = Array.from(new Set(shop.items.map((i) => i.category)));
    const visibleItems =
      filterCat && filterCat !== 'ALL'
        ? shop.items.filter((i) => i.category.toLowerCase() === filterCat.toLowerCase())
        : shop.items;

    const embed = new EmbedBuilder()
      .setColor(parseHexColor(shop.color, 0x5865f2))
      .setTitle(filterCat && filterCat !== 'ALL' ? `${shop.title} — ${filterCat}` : shop.title)
      .setDescription(
        `${shop.description}\n\n💳 **Paiements acceptés :** ${shop.paymentMethods.join(' · ') || 'À définir'}`
      )
      .setFooter({ text: shop.footer || 'CheapVent Shop' })
      .setTimestamp();

    if (shop.bannerUrl && /^https?:\/\//i.test(shop.bannerUrl)) {
      embed.setImage(shop.bannerUrl);
    }

    if (visibleItems.length === 0) {
      embed.addFields({
        name: 'Catalogue vide',
        value: 'Aucun article dans cette catégorie pour le moment.',
      });
    } else {
      for (const item of visibleItems.slice(0, 24)) {
        const badge = item.available ? '🟢' : '🔴';
        embed.addFields({
          name: `${item.emoji || '🛍️'} ${item.name} — **${item.price}**`,
          value: `${badge} **Stock :** ${item.stock} · *${item.category}*\n${item.description}`,
          inline: false,
        });
      }
    }

    const components: ActionRowBuilder<StringSelectMenuBuilder>[] = [];
    if (categories.length > 0) {
      const select = new StringSelectMenuBuilder()
        .setCustomId('shop_category_select')
        .setPlaceholder('Filtrer le shop par catégorie...')
        .addOptions([
          new StringSelectMenuOptionBuilder()
            .setLabel('Toutes les catégories')
            .setValue('ALL')
            .setEmoji('🛒'),
          ...categories.slice(0, 24).map((cat) =>
            new StringSelectMenuOptionBuilder().setLabel(cat).setValue(cat).setEmoji('📦')
          ),
        ]);
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
    }

    return { embeds: [embed], components };
  }

  public async createGiveaway(opts: {
    guildId: string;
    channelId: string;
    durationMs: number;
    winnerCount: number;
    prize: string;
    hostId: string;
    hostTag: string;
  }): Promise<GiveawayRecord> {
    if (!this.client?.isReady()) throw new Error('Le bot doit être connecté.');
    const guild = this.client.guilds.cache.get(opts.guildId);
    if (!guild) throw new Error('Serveur introuvable.');
    const ch = guild.channels.cache.get(opts.channelId);
    if (!ch || !ch.isTextBased()) throw new Error('Salon introuvable.');

    const endsAt = Date.now() + opts.durationMs;
    const endTs = Math.floor(endsAt / 1000);

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`🎉 GIVEAWAY — ${opts.prize}`)
      .setDescription(
        `Cliquez sur le bouton **🎉 Participer** ci-dessous pour tenter de gagner !\n\n` +
          `🏆 **Gagnant(s) :** ${opts.winnerCount}\n` +
          `⏰ **Fin :** <t:${endTs}:R> (<t:${endTs}:f>)\n` +
          `👤 **Organisé par :** <@${opts.hostId}>\n` +
          `👥 **Participants :** \`0\``
      )
      .setFooter({ text: 'CheapVent Giveaways · Bonne chance !' })
      .setTimestamp(new Date(endsAt));

    const btn = new ButtonBuilder()
      .setCustomId('gv_enter')
      .setLabel('Participer (0)')
      .setEmoji('🎉')
      .setStyle(ButtonStyle.Primary);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(btn);
    const msg = await ch.send({ embeds: [embed], components: [row] });

    const record: GiveawayRecord = {
      id: msg.id,
      messageId: msg.id,
      channelId: ch.id,
      guildId: guild.id,
      prize: opts.prize,
      winnerCount: opts.winnerCount,
      endsAt,
      createdAt: Date.now(),
      ended: false,
      paused: false,
      hostId: opts.hostId,
      hostTag: opts.hostTag,
      participants: [],
      winners: [],
    };

    store.get().giveaways.unshift(record);
    store.save();

    await this.recordLog(
      {
        category: 'giveaways',
        action: 'Giveaway lancé (.gvstart)',
        actorTag: opts.hostTag,
        actorId: opts.hostId,
        guildId: guild.id,
        guildName: guild.name,
        details: `Prix : **${opts.prize}** · Gagnants : ${opts.winnerCount} · Salon <#${ch.id}>`,
        color: '#F0B232',
      },
      guild
    );

    return record;
  }

  public async endGiveaway(messageId: string, actorTag = 'Système', actorId = '0'): Promise<GiveawayRecord> {
    const gv = store.get().giveaways.find((g) => g.messageId === messageId);
    if (!gv) throw new Error('Giveaway introuvable.');

    const guild = this.client?.guilds.cache.get(gv.guildId) ?? null;
    const ch = guild?.channels.cache.get(gv.channelId);

    // Draw random unique winners
    const pool = [...gv.participants];
    const winners: string[] = [];
    const count = Math.min(gv.winnerCount, pool.length);
    for (let i = 0; i < count; i++) {
      const idx = Math.floor(Math.random() * pool.length);
      winners.push(pool.splice(idx, 1)[0]);
    }

    gv.ended = true;
    gv.paused = false;
    gv.winners = winners;
    store.save();

    if (ch && ch.isTextBased()) {
      try {
        const msg = await ch.messages.fetch(gv.messageId);
        const winnerMentions =
          winners.length > 0 ? winners.map((id) => `<@${id}>`).join(', ') : 'Aucun participant';

        const endedEmbed = new EmbedBuilder()
          .setColor(winners.length > 0 ? 0x23a55a : 0xda373c)
          .setTitle(`🏁 GIVEAWAY TERMINÉ — ${gv.prize}`)
          .setDescription(
            `🏆 **Gagnant(s) :** ${winnerMentions}\n` +
              `👥 **Total participants :** \`${gv.participants.length}\`\n` +
              `👤 **Organisé par :** <@${gv.hostId}>`
          )
          .setFooter({ text: `ID: ${gv.messageId} · Terminé` })
          .setTimestamp();

        const disabledBtn = new ButtonBuilder()
          .setCustomId('gv_enter')
          .setLabel(`Terminé (${gv.participants.length})`)
          .setEmoji('🏁')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true);

        await msg.edit({
          embeds: [endedEmbed],
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(disabledBtn)],
        });

        if (winners.length > 0) {
          await ch.send(
            `🎉 Félicitations ${winnerMentions} ! Vous avez gagné **${gv.prize}** ! (Organisé par <@${gv.hostId}>)`
          );
        } else {
          await ch.send(`😔 Le giveaway **${gv.prize}** est terminé sans aucun participant.`);
        }
      } catch {
        // message may be deleted
      }
    }

    await this.recordLog(
      {
        category: 'giveaways',
        action: 'Giveaway terminé (.gvend)',
        actorTag,
        actorId,
        guildId: gv.guildId,
        guildName: guild?.name ?? 'Serveur',
        details: `Prix : **${gv.prize}** · Gagnant(s) : ${
          winners.length > 0 ? winners.map((w) => `<@${w}>`).join(', ') : 'Aucun'
        }`,
        color: '#23A55A',
      },
      guild
    );

    return gv;
  }

  public async rerollGiveaway(
    messageId: string,
    winnerCount?: number,
    actorTag = 'Dashboard',
    actorId = '0'
  ): Promise<string[]> {
    const gv = store.get().giveaways.find((g) => g.messageId === messageId);
    if (!gv) throw new Error('Giveaway introuvable.');
    if (gv.participants.length === 0) throw new Error('Aucun participant à retirer au sort.');

    const pool = [...gv.participants];
    const targetCount = Math.min(winnerCount ?? gv.winnerCount, pool.length);
    const winners: string[] = [];
    for (let i = 0; i < targetCount; i++) {
      const idx = Math.floor(Math.random() * pool.length);
      winners.push(pool.splice(idx, 1)[0]);
    }
    gv.winners = winners;
    gv.ended = true;
    store.save();

    const guild = this.client?.guilds.cache.get(gv.guildId) ?? null;
    const ch = guild?.channels.cache.get(gv.channelId);
    const mentions = winners.map((id) => `<@${id}>`).join(', ');
    if (ch && ch.isTextBased()) {
      await ch.send(`🔄 **REROLL GIVEAWAY** — Nouveau(x) gagnant(s) pour **${gv.prize}** : ${mentions} !`);
    }

    await this.recordLog(
      {
        category: 'giveaways',
        action: 'Giveaway reroll (.gvreroll)',
        actorTag,
        actorId,
        guildId: gv.guildId,
        guildName: guild?.name ?? 'Serveur',
        details: `Prix : **${gv.prize}** · Nouveau(x) gagnant(s) : ${mentions}`,
        color: '#5865F2',
      },
      guild
    );

    return winners;
  }

  public async deleteGiveaway(messageId: string, actorTag = 'Dashboard', actorId = '0'): Promise<void> {
    const data = store.get();
    const idx = data.giveaways.findIndex((g) => g.messageId === messageId);
    if (idx === -1) throw new Error('Giveaway introuvable.');
    const gv = data.giveaways[idx];
    data.giveaways.splice(idx, 1);
    store.save();

    const guild = this.client?.guilds.cache.get(gv.guildId) ?? null;
    const ch = guild?.channels.cache.get(gv.channelId);
    if (ch && ch.isTextBased()) {
      ch.messages
        .fetch(gv.messageId)
        .then((m) => m.delete())
        .catch(() => {});
    }

    await this.recordLog(
      {
        category: 'giveaways',
        action: 'Giveaway supprimé (.gvdelete)',
        actorTag,
        actorId,
        guildId: gv.guildId,
        guildName: guild?.name ?? 'Serveur',
        details: `Giveaway "${gv.prize}" supprimé.`,
        color: '#DA373C',
      },
      guild
    );
  }

  private async checkGiveaways(): Promise<void> {
    if (!this.client?.isReady()) return;
    const now = Date.now();
    const due = store.get().giveaways.filter((g) => !g.ended && !g.paused && g.endsAt <= now);
    for (const gv of due) {
      try {
        await this.endGiveaway(gv.messageId, 'Auto-Timer 24/7', this.client.user?.id ?? '0');
      } catch (err) {
        console.error('Failed ending giveaway:', err);
      }
    }
  }

  // ==================== DISCORD COMMAND HANDLER ====================

  private async handleMessage(msg: Message): Promise<void> {
    if (msg.author.bot || !msg.guild) return;
    if (this.isDuplicateEvent(this.processedMessageIds, msg.id)) return;
    const prefix = store.get().prefix || '.';
    if (!msg.content.startsWith(prefix)) return;

    const rawBody = msg.content.slice(prefix.length).trim();
    if (!rawBody) return;

    const parts = rawBody.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1);
    const restText = rawBody.slice(parts[0].length).trim();
    const member = msg.member;
    const isPA = this.hasPA(member);

    // Log command usage in commands category for audit trail (except silent helpers)
    switch (cmd) {
      case 'help':
      case 'aide': {
        await this.cmdHelp(msg);
        break;
      }
      case 'ping': {
        const ping = Math.round(this.client?.ws.ping ?? 0);
        const uptime = this.connectedAt ? formatDurationFr(Date.now() - this.connectedAt) : '0s';
        await msg.reply(`🏓 **Pong !** Latence Gateway : \`${ping} ms\` · En ligne depuis \`${uptime}\` (24/7)`);
        break;
      }
      case 'botinfo': {
        const status = this.getStatus(false, false);
        const embed = new EmbedBuilder()
          .setColor(0x5865f2)
          .setTitle(`🤖 ${status.username} — Informations`)
          .setThumbnail(status.avatarUrl)
          .addFields(
            { name: 'Serveurs', value: `\`${status.guildCount}\``, inline: true },
            { name: 'Salons', value: `\`${status.channelCount}\``, inline: true },
            { name: 'Latence', value: `\`${status.ping} ms\``, inline: true },
            { name: 'Temps en ligne', value: `\`${formatDurationFr(status.uptimeMs)}\``, inline: true },
            { name: 'Mode', value: '`24h/24 · 7j/7`', inline: true },
            { name: 'Préfixe', value: `\`${prefix}\``, inline: true }
          )
          .setTimestamp();
        await msg.reply({ embeds: [embed] });
        break;
      }

      // ---- .say & .embed ----
      case 'say': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageMessages)) {
          await msg.reply('❌ Vous devez avoir la permission **PA** ou **Gérer les messages** pour `.say`.');
          return;
        }
        let targetChannel: TextChannel = msg.channel as TextChannel;
        let text = restText;
        const mentionedCh = msg.mentions.channels.first();
        if (mentionedCh && args[0]?.includes(mentionedCh.id) && mentionedCh.isTextBased()) {
          targetChannel = mentionedCh as TextChannel;
          text = restText.replace(args[0], '').trim();
        }
        if (!text) {
          await msg.reply(`Utilisation : \`${prefix}say [#salon] <message>\``);
          return;
        }
        await msg.delete().catch(() => {});
        await targetChannel.send({ content: text });
        await this.recordLog(
          {
            category: 'commands',
            action: 'Commande .say',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Salon <#${targetChannel.id}> : ${text.slice(0, 250)}`,
            color: '#5865F2',
          },
          msg.guild
        );
        break;
      }

      case 'embed': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageMessages)) {
          await msg.reply('❌ Vous devez avoir la permission **PA** ou **Gérer les messages** pour `.embed`.');
          return;
        }
        let targetChannel: TextChannel = msg.channel as TextChannel;
        let payload = restText;
        const mentionedCh = msg.mentions.channels.first();
        if (mentionedCh && args[0]?.includes(mentionedCh.id) && mentionedCh.isTextBased()) {
          targetChannel = mentionedCh as TextChannel;
          payload = restText.replace(args[0], '').trim();
        }
        if (!payload) {
          await msg.reply(
            `Utilisation : \`${prefix}embed [#salon] <titre> | <description> | [#couleur]\``
          );
          return;
        }
        const segments = payload.split('|').map((s) => s.trim());
        const title = segments.length >= 2 ? segments[0] : '';
        const description = segments.length >= 2 ? segments[1] : segments[0];
        const color = segments[2] || '#5865F2';

        const embed = new EmbedBuilder()
          .setColor(parseHexColor(color, 0x5865f2))
          .setDescription(description || '\u200b')
          .setTimestamp();
        if (title) embed.setTitle(title);

        await msg.delete().catch(() => {});
        await targetChannel.send({ embeds: [embed] });
        await this.recordLog(
          {
            category: 'commands',
            action: 'Commande .embed',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Salon <#${targetChannel.id}> · Titre : "${title || 'Sans titre'}"`,
            color,
          },
          msg.guild
        );
        break;
      }

      // ---- SHOP COMMANDS ----
      case 'shop':
      case 'boutique': {
        const payload = this.buildShopPayload(restText || undefined);
        await msg.reply(payload);
        await this.recordLog(
          {
            category: 'shop',
            action: 'Consultation .shop',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: restText ? `Catégorie filtrée : ${restText}` : 'Affichage complet du shop',
            color: '#5865F2',
          },
          msg.guild
        );
        break;
      }

      case 'prix':
      case 'price': {
        if (!restText) {
          await msg.reply(`Utilisation : \`${prefix}prix <nom de l'article>\``);
          return;
        }
        const q = restText.toLowerCase();
        const matches = store
          .get()
          .shop.items.filter(
            (i) => i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
          );
        if (matches.length === 0) {
          await msg.reply(`❌ Aucun article trouvé pour \`${restText}\`.`);
          return;
        }
        const embed = new EmbedBuilder()
          .setColor(parseHexColor(store.get().shop.color))
          .setTitle(`🏷️ Résultats de prix pour "${restText}"`)
          .setDescription(
            matches
              .slice(0, 10)
              .map(
                (i) =>
                  `${i.emoji || '🛍️'} **${i.name}** (${i.category})\n💰 Prix : **${i.price}** · 📦 Stock : **${i.stock}**\n*${i.description}*`
              )
              .join('\n\n')
          );
        await msg.reply({ embeds: [embed] });
        break;
      }

      case 'stock': {
        const items = store.get().shop.items;
        const embed = new EmbedBuilder()
          .setColor(parseHexColor(store.get().shop.color))
          .setTitle('📦 État des Stocks — Boutique')
          .setDescription(
            items.length === 0
              ? 'Aucun article configuré.'
              : items
                  .map(
                    (i) =>
                      `${i.available ? '🟢' : '🔴'} ${i.emoji || '•'} **${i.name}** — \`${i.stock}\` (**${i.price}**)`
                  )
                  .join('\n')
          )
          .setTimestamp();
        await msg.reply({ embeds: [embed] });
        break;
      }

      case 'pay':
      case 'paiement': {
        const methods = store.get().shop.paymentMethods;
        const embed = new EmbedBuilder()
          .setColor(0x23a55a)
          .setTitle('💳 Moyens de Paiement Acceptés')
          .setDescription(
            methods.length === 0
              ? 'Aucun moyen de paiement configuré.'
              : methods.map((m) => `✅ **${m}**`).join('\n')
          )
          .setFooter({ text: 'Ouvrez un ticket pour finaliser votre commande.' });
        await msg.reply({ embeds: [embed] });
        break;
      }

      case 'vouch':
      case 'avis': {
        const target = msg.mentions.users.first();
        if (!target || args.length < 2) {
          await msg.reply(`Utilisation : \`${prefix}vouch @vendeur <note/5> <commentaire>\``);
          return;
        }
        const comment = args.slice(1).join(' ');
        const embed = new EmbedBuilder()
          .setColor(0x23a55a)
          .setTitle('⭐ Nouvel Avis Client (Vouch)')
          .setDescription(comment)
          .addFields(
            { name: 'Client', value: `<@${msg.author.id}>`, inline: true },
            { name: 'Vendeur', value: `<@${target.id}>`, inline: true }
          )
          .setTimestamp();
        const vouchChId = store.get().shop.vouchChannelId;
        const vouchCh = vouchChId ? msg.guild.channels.cache.get(vouchChId) : null;
        if (vouchCh && vouchCh.isTextBased()) {
          await vouchCh.send({ embeds: [embed] });
          await msg.reply(`✅ Votre avis pour <@${target.id}> a bien été publié dans <#${vouchCh.id}> !`);
        } else {
          await msg.reply({ embeds: [embed] });
        }
        await this.recordLog(
          {
            category: 'shop',
            action: 'Avis client (.vouch)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Vendeur <@${target.id}> : ${comment}`,
            color: '#23A55A',
          },
          msg.guild
        );
        break;
      }

      case 'mshop': {
        if (!isPA) {
          await msg.reply('🔒 Accès refusé : la commande `.mshop` est réservée aux membres ayant la **PA**.');
          return;
        }
        await this.cmdMshop(msg, args, restText);
        break;
      }

      case 'setpa': {
        if (!member?.permissions.has(PermissionFlagsBits.Administrator) && msg.guild.ownerId !== msg.author.id && !isPA) {
          await msg.reply('🔒 Réservé aux Administrateurs / PA.');
          return;
        }
        const role = msg.mentions.roles.first();
        if (!role) {
          await msg.reply(`Utilisation : \`${prefix}setpa @RôlePA\``);
          return;
        }
        const paIds = store.get().shop.paRoleIds;
        if (!paIds.includes(role.id)) {
          paIds.push(role.id);
          store.save();
        }
        await msg.reply(`✅ Le rôle <@&${role.id}> dispose maintenant de la **PA** (édition du shop & commandes admin).`);
        await this.recordLog(
          {
            category: 'shop',
            action: 'Rôle PA configuré (.setpa)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Rôle PA ajouté : @${role.name} (${role.id})`,
            color: '#5865F2',
          },
          msg.guild
        );
        break;
      }

      // ---- TICKETS COMMANDS ----
      case 'setup-tickets':
      case 'setuptickets': {
        if (!isPA) {
          await msg.reply('🔒 Réservé aux membres ayant la **PA**.');
          return;
        }
        const results = await this.setupTicketCategoriesOnGuild(msg.guild.id);
        await msg.reply(
          `✅ **7 catégories de tickets créées/liées sur le serveur :**\n${results
            .map((r) => `• ${r}`)
            .join('\n')}`
        );
        break;
      }

      case 'ticketpanel':
      case 'panel': {
        if (!isPA) {
          await msg.reply('🔒 Réservé aux membres ayant la **PA**.');
          return;
        }
        const targetCh = msg.mentions.channels.first();
        const channelId =
          targetCh && targetCh.isTextBased() ? targetCh.id : msg.channel.id;
        await this.sendTicketPanel(msg.guild.id, channelId);
        if (channelId !== msg.channel.id) {
          await msg.reply(`✅ Panel de tickets envoyé dans <#${channelId}>.`);
        } else {
          await msg.delete().catch(() => {});
        }
        break;
      }

      case 'close': {
        await this.closeTicketChannel(msg.channel as TextChannel, msg.author.tag, msg.author.id, restText);
        break;
      }

      case 'claim': {
        const ticket = store.get().activeTickets.find((t) => t.channelId === msg.channel.id);
        if (!ticket) {
          await msg.reply('❌ Ce salon n’est pas un ticket actif.');
          return;
        }
        ticket.claimedById = msg.author.id;
        ticket.claimedByTag = msg.author.tag;
        store.save();
        await msg.reply(`🙋 Ticket pris en charge par <@${msg.author.id}>.`);
        await this.recordLog(
          {
            category: 'tickets',
            action: 'Ticket pris en charge (.claim)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Ticket <#${msg.channel.id}> (${ticket.categoryLabel}) pris en charge.`,
            color: '#5865F2',
          },
          msg.guild
        );
        break;
      }

      case 'add': {
        const ticket = store.get().activeTickets.find((t) => t.channelId === msg.channel.id);
        if (!ticket) {
          await msg.reply('❌ Utilisez cette commande dans un salon de ticket.');
          return;
        }
        const target = msg.mentions.members?.first();
        if (!target) {
          await msg.reply(`Utilisation : \`${prefix}add @utilisateur\``);
          return;
        }
        await (msg.channel as TextChannel).permissionOverwrites.edit(target.id, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
        });
        await msg.reply(`✅ <@${target.id}> a été ajouté au ticket.`);
        await this.recordLog(
          {
            category: 'tickets',
            action: 'Membre ajouté au ticket (.add)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `<@${target.id}> ajouté dans <#${msg.channel.id}>`,
            color: '#23A55A',
          },
          msg.guild
        );
        break;
      }

      case 'remove': {
        const ticket = store.get().activeTickets.find((t) => t.channelId === msg.channel.id);
        if (!ticket) {
          await msg.reply('❌ Utilisez cette commande dans un salon de ticket.');
          return;
        }
        const target = msg.mentions.members?.first();
        if (!target) {
          await msg.reply(`Utilisation : \`${prefix}remove @utilisateur\``);
          return;
        }
        await (msg.channel as TextChannel).permissionOverwrites.delete(target.id);
        await msg.reply(`✅ <@${target.id}> a été retiré du ticket.`);
        await this.recordLog(
          {
            category: 'tickets',
            action: 'Membre retiré du ticket (.remove)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `<@${target.id}> retiré de <#${msg.channel.id}>`,
            color: '#F0B232',
          },
          msg.guild
        );
        break;
      }

      case 'rename': {
        const ticket = store.get().activeTickets.find((t) => t.channelId === msg.channel.id);
        if (!ticket) {
          await msg.reply('❌ Utilisez cette commande dans un salon de ticket.');
          return;
        }
        if (!restText) {
          await msg.reply(`Utilisation : \`${prefix}rename <nouveau-nom>\``);
          return;
        }
        const safeName = restText.toLowerCase().replace(/[^a-z0-9-_]/g, '-').slice(0, 90);
        await (msg.channel as TextChannel).setName(safeName);
        await msg.reply(`✏️ Ticket renommé en \`${safeName}\`.`);
        break;
      }

      case 'transcript': {
        await this.sendTranscript(msg.channel as TextChannel, msg.author.tag, msg.author.id);
        await msg.reply('📄 Transcript généré et envoyé dans les logs !');
        break;
      }

      case 'pingstaff':
      case 'staffping': {
        const ticket = store.get().activeTickets.find((t) => t.channelId === msg.channel.id);
        if (!ticket) {
          await msg.reply('❌ Utilisez cette commande dans un salon de ticket.');
          return;
        }
        const res = await this.pingStaffInTicket(
          msg.channel as TextChannel,
          msg.guild,
          msg.author.id,
          msg.author.tag
        );
        if (!res.ok) {
          await msg.reply(res.message);
        }
        break;
      }

      // ---- LOGS SETUP ----
      case 'setup-logs':
      case 'setuplogs': {
        if (!isPA) {
          await msg.reply('🔒 Réservé aux membres ayant la **PA**.');
          return;
        }
        const cfg = await this.setupLogChannelsOnGuild(msg.guild.id);
        await msg.reply(
          `✅ **Système de logs complet configuré :**\n` +
            `• Shop : <#${cfg.shop}>\n` +
            `• Tickets : <#${cfg.tickets}>\n` +
            `• Modération : <#${cfg.moderation}>\n` +
            `• Giveaways : <#${cfg.giveaways}>\n` +
            `• Commandes : <#${cfg.commands}>`
        );
        break;
      }

      case 'setlogs': {
        if (!isPA) {
          await msg.reply('🔒 Réservé aux membres ayant la **PA**.');
          return;
        }
        const cat = (args[0] || '').toLowerCase();
        const ch = msg.mentions.channels.first() ?? msg.channel;
        const valid = ['global', 'shop', 'tickets', 'moderation', 'giveaways', 'commands'];
        if (!valid.includes(cat)) {
          await msg.reply(
            `Utilisation : \`${prefix}setlogs <${valid.join('|')}> [#salon]\``
          );
          return;
        }
        const cfg = store.getGuildLogChannels(msg.guild.id);
        cfg[cat as keyof typeof cfg] = ch.id;
        store.save();
        await msg.reply(`✅ Logs **${cat}** définis sur <#${ch.id}>.`);
        break;
      }

      // ---- MODERATION COMMANDS ----
      case 'ban': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.BanMembers)) {
          await msg.reply('❌ Permission `Bannir des membres` requise.');
          return;
        }
        const target = await this.resolveTargetMemberOrId(msg, args[0]);
        if (!target) {
          await msg.reply(`Utilisation : \`${prefix}ban <@membre|ID> [raison]\``);
          return;
        }
        const reason = args.slice(1).join(' ') || 'Aucune raison précisée';
        await msg.guild.members.ban(target.id, { reason: `${msg.author.tag} : ${reason}` });
        await msg.reply(`🔨 **${target.tag}** (\`${target.id}\`) a été banni.\n📝 Raison : ${reason}`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Bannissement (.ban)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Membre : **${target.tag}** (\`${target.id}\`)\nRaison : ${reason}`,
            color: '#DA373C',
          },
          msg.guild
        );
        break;
      }

      case 'unban': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.BanMembers)) {
          await msg.reply('❌ Permission `Bannir des membres` requise.');
          return;
        }
        const userId = args[0]?.replace(/[<@!>]/g, '');
        if (!userId || !/^\d{15,22}$/.test(userId)) {
          await msg.reply(`Utilisation : \`${prefix}unban <ID_utilisateur> [raison]\``);
          return;
        }
        const reason = args.slice(1).join(' ') || 'Débannissement';
        await msg.guild.members.unban(userId, `${msg.author.tag} : ${reason}`);
        await msg.reply(`✅ L'utilisateur \`${userId}\` a été débanni.`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Débannissement (.unban)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `ID débanni : \`${userId}\`\nRaison : ${reason}`,
            color: '#23A55A',
          },
          msg.guild
        );
        break;
      }

      case 'kick': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.KickMembers)) {
          await msg.reply('❌ Permission `Expulser des membres` requise.');
          return;
        }
        const target = msg.mentions.members?.first() || (args[0] ? await msg.guild.members.fetch(args[0]).catch(() => null) : null);
        if (!target) {
          await msg.reply(`Utilisation : \`${prefix}kick <@membre|ID> [raison]\``);
          return;
        }
        const reason = args.slice(1).join(' ') || 'Aucune raison précisée';
        await target.kick(`${msg.author.tag} : ${reason}`);
        await msg.reply(`👢 **${target.user.tag}** a été expulsé.\n📝 Raison : ${reason}`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Expulsion (.kick)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Membre : **${target.user.tag}** (\`${target.id}\`)\nRaison : ${reason}`,
            color: '#F0B232',
          },
          msg.guild
        );
        break;
      }

      case 'mute':
      case 'timeout': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ModerateMembers)) {
          await msg.reply('❌ Permission `Exclure temporairement des membres` requise.');
          return;
        }
        const target = msg.mentions.members?.first() || (args[0] ? await msg.guild.members.fetch(args[0]).catch(() => null) : null);
        const durMs = args[1] ? parseDurationMs(args[1]) : 10 * 60_000;
        if (!target || !durMs) {
          await msg.reply(`Utilisation : \`${prefix}mute @membre <durée ex: 10m, 1h, 1d> [raison]\``);
          return;
        }
        const capped = Math.min(durMs, 28 * 86_400_000);
        const reason = args.slice(2).join(' ') || 'Aucune raison précisée';
        await target.timeout(capped, `${msg.author.tag} : ${reason}`);
        await msg.reply(`🔇 **${target.user.tag}** a été rendu muet pour \`${formatDurationFr(capped)}\`.\n📝 Raison : ${reason}`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Mute / Timeout (.mute)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Membre : **${target.user.tag}** · Durée : ${formatDurationFr(capped)}\nRaison : ${reason}`,
            color: '#F0B232',
          },
          msg.guild
        );
        break;
      }

      case 'unmute':
      case 'untimeout': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ModerateMembers)) {
          await msg.reply('❌ Permission `Exclure temporairement des membres` requise.');
          return;
        }
        const target = msg.mentions.members?.first() || (args[0] ? await msg.guild.members.fetch(args[0]).catch(() => null) : null);
        if (!target) {
          await msg.reply(`Utilisation : \`${prefix}unmute @membre\``);
          return;
        }
        await target.timeout(null, `Unmute par ${msg.author.tag}`);
        await msg.reply(`🔊 **${target.user.tag}** peut de nouveau parler.`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Unmute (.unmute)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Membre démute : **${target.user.tag}** (\`${target.id}\`)`,
            color: '#23A55A',
          },
          msg.guild
        );
        break;
      }

      case 'warn': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ModerateMembers)) {
          await msg.reply('❌ Permission modération requise.');
          return;
        }
        const target = msg.mentions.users.first();
        const reason = args.slice(1).join(' ');
        if (!target || !reason) {
          await msg.reply(`Utilisation : \`${prefix}warn @membre <raison>\``);
          return;
        }
        store.get().warnings.unshift({
          id: `warn-${Date.now()}`,
          guildId: msg.guild.id,
          userId: target.id,
          userTag: target.tag,
          moderatorId: msg.author.id,
          moderatorTag: msg.author.tag,
          reason,
          createdAt: Date.now(),
        });
        store.save();
        const total = store.get().warnings.filter(
          (w) => w.guildId === msg.guild!.id && w.userId === target.id
        ).length;
        await msg.reply(`⚠️ **${target.tag}** a reçu un avertissement (#${total}).\n📝 Raison : ${reason}`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Avertissement (.warn)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Membre : **${target.tag}** (Total: ${total})\nRaison : ${reason}`,
            color: '#F0B232',
          },
          msg.guild
        );
        break;
      }

      case 'warnings':
      case 'warns': {
        const target = msg.mentions.users.first() ?? msg.author;
        const list = store
          .get()
          .warnings.filter((w) => w.guildId === msg.guild!.id && w.userId === target.id);
        const embed = new EmbedBuilder()
          .setColor(0xf0b232)
          .setTitle(`⚠️ Avertissements de ${target.tag} (${list.length})`)
          .setDescription(
            list.length === 0
              ? 'Aucun avertissement enregistré.'
              : list
                  .slice(0, 15)
                  .map(
                    (w, i) =>
                      `**${i + 1}.** ${w.reason} — *par ${w.moderatorTag} (<t:${Math.floor(
                        w.createdAt / 1000
                      )}:d>)*`
                  )
                  .join('\n')
          );
        await msg.reply({ embeds: [embed] });
        break;
      }

      case 'clear':
      case 'purge': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageMessages)) {
          await msg.reply('❌ Permission `Gérer les messages` requise.');
          return;
        }
        const amount = parseInt(args[0] || '', 10);
        if (!Number.isFinite(amount) || amount < 1 || amount > 100) {
          await msg.reply(`Utilisation : \`${prefix}clear <1 à 100>\``);
          return;
        }
        await msg.delete().catch(() => {});
        const deleted = await (msg.channel as TextChannel).bulkDelete(amount, true);
        const confirm = await (msg.channel as TextChannel).send(
          `🧹 **${deleted.size}** message(s) supprimé(s).`
        );
        setTimeout(() => confirm.delete().catch(() => {}), 4000);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Nettoyage messages (.clear)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `${deleted.size} message(s) supprimé(s) dans <#${msg.channel.id}>.`,
            color: '#5865F2',
          },
          msg.guild
        );
        break;
      }

      case 'lock': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageChannels)) {
          await msg.reply('❌ Permission `Gérer les salons` requise.');
          return;
        }
        const ch = (msg.mentions.channels.first() ?? msg.channel) as TextChannel;
        await ch.permissionOverwrites.edit(msg.guild.id, { SendMessages: false });
        await msg.reply(`🔒 Le salon <#${ch.id}> a été verrouillé.`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Salon verrouillé (.lock)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Salon <#${ch.id}> verrouillé pour @everyone.`,
            color: '#DA373C',
          },
          msg.guild
        );
        break;
      }

      case 'unlock': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageChannels)) {
          await msg.reply('❌ Permission `Gérer les salons` requise.');
          return;
        }
        const ch = (msg.mentions.channels.first() ?? msg.channel) as TextChannel;
        await ch.permissionOverwrites.edit(msg.guild.id, { SendMessages: null });
        await msg.reply(`🔓 Le salon <#${ch.id}> a été déverrouillé.`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Salon déverrouillé (.unlock)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Salon <#${ch.id}> déverrouillé.`,
            color: '#23A55A',
          },
          msg.guild
        );
        break;
      }

      case 'slowmode': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageChannels)) {
          await msg.reply('❌ Permission `Gérer les salons` requise.');
          return;
        }
        const secs = parseInt(args[0] || '', 10);
        if (!Number.isFinite(secs) || secs < 0 || secs > 21600) {
          await msg.reply(`Utilisation : \`${prefix}slowmode <secondes 0-21600>\``);
          return;
        }
        await (msg.channel as TextChannel).setRateLimitPerUser(secs);
        await msg.reply(`⏱️ Mode lent défini à \`${secs}s\` dans <#${msg.channel.id}>.`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Slowmode modifié (.slowmode)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Slowmode de <#${msg.channel.id}> réglé sur ${secs}s.`,
            color: '#5865F2',
          },
          msg.guild
        );
        break;
      }

      case 'nuke': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageChannels)) {
          await msg.reply('❌ Réservé aux PA / Gérer les salons.');
          return;
        }
        const oldCh = msg.channel as TextChannel;
        const pos = oldCh.position;
        const cloned = await oldCh.clone({ reason: `Nuke par ${msg.author.tag}` });
        await cloned.setPosition(pos);
        await oldCh.delete(`Nuke par ${msg.author.tag}`);
        await cloned.send(`💥 Ce salon a été réinitialisé par <@${msg.author.id}>.`);
        await this.recordLog(
          {
            category: 'moderation',
            action: 'Salon réinitialisé (.nuke)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Salon #${oldCh.name} cloné et purgé.`,
            color: '#DA373C',
          },
          msg.guild
        );
        break;
      }

      // ---- GIVEAWAY (GV) COMMANDS ----
      case 'gvstart':
      case 'gstart':
      case 'gv': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageEvents)) {
          await msg.reply('❌ Permission **PA** ou **Gérer les événements** requise pour lancer un giveaway.');
          return;
        }
        const durMs = args[0] ? parseDurationMs(args[0]) : null;
        const winnerCount = args[1] ? parseInt(args[1].replace(/[^0-9]/g, ''), 10) : NaN;
        const prize = args.slice(2).join(' ').trim();
        if (!durMs || !Number.isFinite(winnerCount) || winnerCount < 1 || !prize) {
          await msg.reply(
            `Utilisation : \`${prefix}gvstart <durée ex: 10m, 2h, 1j> <gagnants> <récompense>\``
          );
          return;
        }
        await msg.delete().catch(() => {});
        await this.createGiveaway({
          guildId: msg.guild.id,
          channelId: msg.channel.id,
          durationMs: durMs,
          winnerCount,
          prize,
          hostId: msg.author.id,
          hostTag: msg.author.tag,
        });
        break;
      }

      case 'gvend':
      case 'gend': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageEvents)) {
          await msg.reply('❌ Permission requise.');
          return;
        }
        const id = args[0];
        if (!id) {
          await msg.reply(`Utilisation : \`${prefix}gvend <message_id>\``);
          return;
        }
        try {
          await this.endGiveaway(id, msg.author.tag, msg.author.id);
          await msg.reply('✅ Giveaway terminé avec succès.');
        } catch (err) {
          await msg.reply(`❌ ${(err as Error).message}`);
        }
        break;
      }

      case 'gvreroll':
      case 'greroll': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageEvents)) {
          await msg.reply('❌ Permission requise.');
          return;
        }
        const id = args[0];
        const count = args[1] ? parseInt(args[1], 10) : undefined;
        if (!id) {
          await msg.reply(`Utilisation : \`${prefix}gvreroll <message_id> [gagnants]\``);
          return;
        }
        try {
          await this.rerollGiveaway(id, count, msg.author.tag, msg.author.id);
          await msg.reply('🔄 Reroll effectué !');
        } catch (err) {
          await msg.reply(`❌ ${(err as Error).message}`);
        }
        break;
      }

      case 'gvlist':
      case 'glist': {
        const active = store
          .get()
          .giveaways.filter((g) => g.guildId === msg.guild!.id && !g.ended);
        const embed = new EmbedBuilder()
          .setColor(0xf0b232)
          .setTitle(`🎉 Giveaways en cours (${active.length})`)
          .setDescription(
            active.length === 0
              ? 'Aucun giveaway actif sur ce serveur.'
              : active
                  .map(
                    (g) =>
                      `• **${g.prize}** — \`${g.winnerCount}\` gagnant(s) · <#${g.channelId}> · Fin <t:${Math.floor(
                        g.endsAt / 1000
                      )}:R> · ID : \`${g.messageId}\``
                  )
                  .join('\n')
          );
        await msg.reply({ embeds: [embed] });
        break;
      }

      case 'gvdelete':
      case 'gdelete': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageEvents)) {
          await msg.reply('❌ Permission requise.');
          return;
        }
        const id = args[0];
        if (!id) {
          await msg.reply(`Utilisation : \`${prefix}gvdelete <message_id>\``);
          return;
        }
        try {
          await this.deleteGiveaway(id, msg.author.tag, msg.author.id);
          await msg.reply('🗑️ Giveaway supprimé.');
        } catch (err) {
          await msg.reply(`❌ ${(err as Error).message}`);
        }
        break;
      }

      case 'gvpause':
      case 'gpause': {
        if (!isPA && !member?.permissions.has(PermissionFlagsBits.ManageEvents)) {
          await msg.reply('❌ Permission requise.');
          return;
        }
        const id = args[0];
        const gv = store.get().giveaways.find((g) => g.messageId === id);
        if (!gv || gv.ended) {
          await msg.reply('❌ Giveaway actif introuvable.');
          return;
        }
        if (!gv.paused) {
          gv.paused = true;
          gv.remainingMsWhenPaused = Math.max(1000, gv.endsAt - Date.now());
          store.save();
          await msg.reply(`⏸️ Giveaway **${gv.prize}** mis en pause.`);
        } else {
          gv.paused = false;
          gv.endsAt = Date.now() + (gv.remainingMsWhenPaused ?? 60_000);
          store.save();
          await msg.reply(`▶️ Giveaway **${gv.prize}** repris !`);
        }
        await this.recordLog(
          {
            category: 'giveaways',
            action: gv.paused ? 'Giveaway en pause (.gvpause)' : 'Giveaway repris (.gvpause)',
            actorTag: msg.author.tag,
            actorId: msg.author.id,
            guildId: msg.guild.id,
            guildName: msg.guild.name,
            details: `Giveaway : **${gv.prize}** (\`${gv.messageId}\`)`,
            color: '#F0B232',
          },
          msg.guild
        );
        break;
      }

      default:
        break;
    }
  }

  private async resolveTargetMemberOrId(
    msg: Message,
    arg?: string
  ): Promise<{ id: string; tag: string } | null> {
    const mentioned = msg.mentions.users.first();
    if (mentioned) return { id: mentioned.id, tag: mentioned.tag };
    if (!arg) return null;
    const cleanId = arg.replace(/[<@!>]/g, '');
    if (!/^\d{15,22}$/.test(cleanId)) return null;
    const user = await this.client?.users.fetch(cleanId).catch(() => null);
    return { id: cleanId, tag: user?.tag ?? cleanId };
  }

  private async cmdHelp(msg: Message): Promise<void> {
    const p = store.get().prefix || '.';
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('📖 Liste complète des commandes')
      .setDescription(`Préfixe du bot : \`${p}\` · Toutes les actions sont enregistrées dans les logs.`)
      .addFields(
        {
          name: '🛒 Commandes Shop',
          value: [
            `\`${p}shop [catégorie]\` — Afficher le menu de la boutique`,
            `\`${p}prix <article>\` — Voir le prix et le stock d'un article`,
            `\`${p}stock\` — Voir tous les stocks disponibles`,
            `\`${p}pay\` / \`${p}paiement\` — Moyens de paiement acceptés`,
            `\`${p}vouch @vendeur <avis>\` — Laisser un avis client`,
          ].join('\n'),
        },
        {
          name: '🛠️ Gestion Shop — PA Uniquement (.mshop)',
          value: [
            `\`${p}mshop\` — Ouvrir le panneau interactif (tout modifier sur le menu shop)`,
            `\`${p}mshop add <cat> | <nom> | <prix> | <stock> | <desc>\` — Ajouter un article`,
            `\`${p}mshop price <nom> | <nouveau_prix>\` — Modifier un prix`,
            `\`${p}mshop stock <nom> | <stock>\` — Modifier le stock`,
            `\`${p}mshop remove <nom>\` — Supprimer un article`,
            `\`${p}mshop title / desc / color / footer / pay <valeur>\` — Modifier le menu`,
            `\`${p}setpa @rôle\` — Attribuer la permission PA à un rôle`,
          ].join('\n'),
        },
        {
          name: '🎫 Commandes Tickets & Catégories',
          value: [
            `\`${p}setup-tickets\` — Créer les 7 catégories sur le serveur`,
            `\`${p}ticketpanel [#salon]\` — Envoyer le panel d'ouverture de tickets`,
            `\`${p}claim\` — Prendre en charge le ticket`,
            `\`${p}pingstaff\` — Notifier le staff dans le ticket`,
            `\`${p}close [raison]\` — Fermer le ticket avec transcript`,
            `\`${p}add @membre\` / \`${p}remove @membre\` — Ajouter ou retirer quelqu'un`,
            `\`${p}rename <nom>\` / \`${p}transcript\` — Renommer ou sauvegarder le ticket`,
          ].join('\n'),
        },
        {
          name: '🎉 Commandes Giveaways (GV)',
          value: [
            `\`${p}gvstart <durée> <gagnants> <prix>\` — Lancer un giveaway (ex: \`${p}gvstart 1h 1 Nitro\`)`,
            `\`${p}gvend <message_id>\` — Terminer un giveaway immédiatement`,
            `\`${p}gvreroll <message_id> [nb]\` — Tirer de nouveaux gagnants`,
            `\`${p}gvpause <message_id>\` — Mettre en pause / reprendre`,
            `\`${p}gvlist\` — Lister les giveaways actifs`,
            `\`${p}gvdelete <message_id>\` — Supprimer un giveaway`,
          ].join('\n'),
        },
        {
          name: '🛡️ Commandes Modération',
          value: [
            `\`${p}ban @membre [raison]\` / \`${p}unban <ID>\` — Bannir / Débannir`,
            `\`${p}kick @membre [raison]\` — Expulser un membre`,
            `\`${p}mute @membre <durée> [raison]\` / \`${p}unmute @membre\` — Timeout`,
            `\`${p}warn @membre <raison>\` / \`${p}warnings [@membre]\` — Avertissements`,
            `\`${p}clear <1-100>\` — Supprimer des messages`,
            `\`${p}lock [#salon]\` / \`${p}unlock [#salon]\` — Verrouiller / Déverrouiller`,
            `\`${p}slowmode <sec>\` / \`${p}nuke\` — Mode lent ou réinitialisation salon`,
          ].join('\n'),
        },
        {
          name: '💬 Utilitaires & Logs',
          value: [
            `\`${p}say [#salon] <message>\` — Envoyer un message via le bot`,
            `\`${p}embed [#salon] <titre> | <desc> | [#hex]\` — Envoyer un embed`,
            `\`${p}setup-logs\` — Créer automatiquement les salons de logs`,
            `\`${p}setlogs <global|shop|tickets|moderation|giveaways|commands> [#salon]\``,
            `\`${p}ping\` / \`${p}botinfo\` — Latence et statut 24/7`,
          ].join('\n'),
        }
      )
      .setFooter({ text: 'CheapVent Bot · En ligne 24h/24 & 7j/7' })
      .setTimestamp();

    await msg.reply({ embeds: [embed] });
  }

  private async cmdMshop(msg: Message, args: string[], restText: string): Promise<void> {
    const sub = (args[0] || '').toLowerCase();
    const p = store.get().prefix || '.';
    const shop = store.get().shop;

    // Interactive Discord Menu when called with just `.mshop`
    if (!sub) {
      const embed = new EmbedBuilder()
        .setColor(parseHexColor(shop.color))
        .setTitle('🛠️ Panneau de Modification du Shop (.mshop)')
        .setDescription(
          `Modifiez **tout** sur le menu du shop directement depuis Discord !\n\n` +
            `• **Titre actuel :** ${shop.title}\n` +
            `• **Articles :** \`${shop.items.length}\`\n` +
            `• **Paiements :** ${shop.paymentMethods.join(', ') || 'Aucun'}`
        )
        .setFooter({ text: 'Accès PA vérifié · Modifications instantanées' });

      const select = new StringSelectMenuBuilder()
        .setCustomId('mshop_action_select')
        .setPlaceholder('Choisissez une modification à effectuer...')
        .addOptions([
          new StringSelectMenuOptionBuilder()
            .setLabel('Ajouter un article')
            .setValue('add_item')
            .setEmoji('➕')
            .setDescription('Créer un nouveau produit dans le shop'),
          new StringSelectMenuOptionBuilder()
            .setLabel("Modifier le prix d'un article")
            .setValue('edit_price')
            .setEmoji('💰')
            .setDescription('Changer rapidement le tarif d’un produit'),
          new StringSelectMenuOptionBuilder()
            .setLabel("Modifier le stock d'un article")
            .setValue('edit_stock')
            .setEmoji('📦')
            .setDescription('Mettre à jour la disponibilité'),
          new StringSelectMenuOptionBuilder()
            .setLabel('Modifier un article complet')
            .setValue('edit_item')
            .setEmoji('✏️')
            .setDescription('Modifier nom, catégorie, prix, description, emoji'),
          new StringSelectMenuOptionBuilder()
            .setLabel('Supprimer un article')
            .setValue('remove_item')
            .setEmoji('🗑️')
            .setDescription('Retirer un produit du menu shop'),
          new StringSelectMenuOptionBuilder()
            .setLabel('Modifier apparence du menu Shop')
            .setValue('edit_appearance')
            .setEmoji('🎨')
            .setDescription('Titre, description, couleur hex, footer'),
          new StringSelectMenuOptionBuilder()
            .setLabel('Modifier moyens de paiement')
            .setValue('edit_payments')
            .setEmoji('💳')
            .setDescription('PayPal, Crypto, Paysafecard, etc.'),
        ]);

      await msg.reply({
        embeds: [embed],
        components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
      });
      return;
    }

    const argTail = restText.slice(sub.length).trim();

    if (sub === 'add') {
      const segs = argTail.split('|').map((s) => s.trim());
      if (segs.length < 3) {
        await msg.reply(
          `Format : \`${p}mshop add <catégorie> | <nom> | <prix> | [stock] | [description]\``
        );
        return;
      }
      const newItem: ShopItem = {
        id: `item-${Date.now()}`,
        category: segs[0] || 'Autres',
        name: segs[1],
        price: segs[2],
        stock: segs[3] || 'En stock',
        description: segs[4] || 'Disponible via ticket.',
        emoji: segs[5] || '🛍️',
        available: true,
      };
      shop.items.push(newItem);
      store.save();
      this.emit('store', store.get());
      await msg.reply(`✅ Article ajouté : **${newItem.name}** (${newItem.price}) dans **${newItem.category}**.`);
      await this.recordLog(
        {
          category: 'shop',
          action: 'Article ajouté (.mshop add)',
          actorTag: msg.author.tag,
          actorId: msg.author.id,
          guildId: msg.guild!.id,
          guildName: msg.guild!.name,
          details: `${newItem.name} · Prix : ${newItem.price} · Stock : ${newItem.stock}`,
          color: '#23A55A',
        },
        msg.guild
      );
      return;
    }

    if (sub === 'price' || sub === 'prix') {
      const segs = argTail.includes('|')
        ? argTail.split('|').map((s) => s.trim())
        : (() => {
            const parts = argTail.split(/\s+/);
            if (parts.length < 2) return [argTail];
            const price = parts.pop()!;
            return [parts.join(' '), price];
          })();
      if (segs.length < 2 || !segs[0] || !segs[1]) {
        await msg.reply(`Format : \`${p}mshop price <nom article> | <nouveau prix>\``);
        return;
      }
      const item = shop.items.find((i) => i.name.toLowerCase().includes(segs[0].toLowerCase()));
      if (!item) {
        await msg.reply(`❌ Article introuvable pour \`${segs[0]}\`.`);
        return;
      }
      const oldPrice = item.price;
      item.price = segs[1];
      store.save();
      this.emit('store', store.get());
      await msg.reply(`✅ Prix de **${item.name}** modifié : \`${oldPrice}\` ➔ **${item.price}**`);
      await this.recordLog(
        {
          category: 'shop',
          action: 'Prix modifié (.mshop price)',
          actorTag: msg.author.tag,
          actorId: msg.author.id,
          guildId: msg.guild!.id,
          guildName: msg.guild!.name,
          details: `${item.name} : ${oldPrice} ➔ ${item.price}`,
          color: '#F0B232',
        },
        msg.guild
      );
      return;
    }

    if (sub === 'stock') {
      const segs = argTail.split('|').map((s) => s.trim());
      if (segs.length < 2) {
        await msg.reply(`Format : \`${p}mshop stock <nom article> | <nouveau stock>\``);
        return;
      }
      const item = shop.items.find((i) => i.name.toLowerCase().includes(segs[0].toLowerCase()));
      if (!item) {
        await msg.reply(`❌ Article introuvable pour \`${segs[0]}\`.`);
        return;
      }
      item.stock = segs[1];
      item.available = !['0', 'rupture', 'indisponible', 'out'].includes(segs[1].toLowerCase());
      store.save();
      this.emit('store', store.get());
      await msg.reply(`✅ Stock de **${item.name}** mis à jour : **${item.stock}**`);
      await this.recordLog(
        {
          category: 'shop',
          action: 'Stock modifié (.mshop stock)',
          actorTag: msg.author.tag,
          actorId: msg.author.id,
          guildId: msg.guild!.id,
          guildName: msg.guild!.name,
          details: `${item.name} ➔ ${item.stock}`,
          color: '#5865F2',
        },
        msg.guild
      );
      return;
    }

    if (sub === 'remove' || sub === 'delete' || sub === 'del') {
      if (!argTail) {
        await msg.reply(`Format : \`${p}mshop remove <nom article>\``);
        return;
      }
      const idx = shop.items.findIndex((i) =>
        i.name.toLowerCase().includes(argTail.toLowerCase())
      );
      if (idx === -1) {
        await msg.reply(`❌ Article introuvable pour \`${argTail}\`.`);
        return;
      }
      const removed = shop.items.splice(idx, 1)[0];
      store.save();
      this.emit('store', store.get());
      await msg.reply(`🗑️ Article **${removed.name}** supprimé du shop.`);
      await this.recordLog(
        {
          category: 'shop',
          action: 'Article supprimé (.mshop remove)',
          actorTag: msg.author.tag,
          actorId: msg.author.id,
          guildId: msg.guild!.id,
          guildName: msg.guild!.name,
          details: `Supprimé : ${removed.name} (${removed.price})`,
          color: '#DA373C',
        },
        msg.guild
      );
      return;
    }

    if (sub === 'title' || sub === 'titre') {
      if (!argTail) return;
      shop.title = argTail;
      store.save();
      this.emit('store', store.get());
      await msg.reply(`✅ Titre du shop modifié : **${shop.title}**`);
      return;
    }

    if (sub === 'desc' || sub === 'description') {
      if (!argTail) return;
      shop.description = argTail;
      store.save();
      this.emit('store', store.get());
      await msg.reply(`✅ Description du shop mise à jour.`);
      return;
    }

    if (sub === 'color' || sub === 'couleur') {
      if (!argTail) return;
      shop.color = argTail;
      store.save();
      this.emit('store', store.get());
      await msg.reply(`✅ Couleur du shop définie sur \`${shop.color}\`.`);
      return;
    }

    if (sub === 'footer') {
      if (!argTail) return;
      shop.footer = argTail;
      store.save();
      this.emit('store', store.get());
      await msg.reply(`✅ Footer du shop mis à jour.`);
      return;
    }

    if (sub === 'pay' || sub === 'paiement') {
      if (!argTail) return;
      shop.paymentMethods = argTail
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      store.save();
      this.emit('store', store.get());
      await msg.reply(`✅ Moyens de paiement mis à jour : ${shop.paymentMethods.join(' · ')}`);
      return;
    }

    if (sub === 'pa') {
      const role = msg.mentions.roles.first();
      if (!role) return;
      if (!shop.paRoleIds.includes(role.id)) shop.paRoleIds.push(role.id);
      store.save();
      this.emit('store', store.get());
      await msg.reply(`✅ Rôle PA ajouté : <@&${role.id}>`);
      return;
    }

    await msg.reply(`Sous-commande inconnue. Tapez \`${p}mshop\` pour ouvrir le menu interactif.`);
  }

  // ==================== INTERACTION HANDLER ====================

  private async handleInteraction(interaction: Interaction): Promise<void> {
    if (this.isDuplicateEvent(this.processedInteractionIds, interaction.id)) return;
    if (interaction.isStringSelectMenu()) {
      if (interaction.customId === 'ticket_open_select') {
        await this.handleTicketOpenSelect(interaction);
        return;
      }
      if (interaction.customId === 'shop_category_select') {
        const selected = interaction.values[0];
        const payload = this.buildShopPayload(selected);
        await interaction.update(payload);
        return;
      }
      if (interaction.customId === 'mshop_action_select') {
        await this.handleMshopSelect(interaction);
        return;
      }
      if (interaction.customId.startsWith('mshop_pick_')) {
        await this.handleMshopItemPick(interaction);
        return;
      }
    }

    if (interaction.isButton()) {
      if (interaction.customId === 'gv_enter') {
        await this.handleGiveawayButton(interaction);
        return;
      }
      if (interaction.customId === 'ticket_claim') {
        await this.handleTicketClaimButton(interaction);
        return;
      }
      if (interaction.customId === 'ticket_ping_staff') {
        await this.handleTicketPingStaffButton(interaction);
        return;
      }
      if (interaction.customId === 'ticket_close') {
        if (!interaction.replied && !interaction.deferred) {
          await interaction.reply({ content: '🔒 Fermeture du ticket en cours...', ephemeral: true });
        }
        await this.closeTicketChannel(
          interaction.channel as TextChannel,
          interaction.user.tag,
          interaction.user.id,
          'Fermé via bouton'
        );
        return;
      }
      if (interaction.customId === 'ticket_transcript') {
        if (!interaction.replied && !interaction.deferred) {
          await interaction.deferReply({ ephemeral: true });
        }
        await this.sendTranscript(
          interaction.channel as TextChannel,
          interaction.user.tag,
          interaction.user.id
        );
        await interaction.editReply({ content: '📄 Transcript envoyé dans les logs !' });
        return;
      }
    }

    if (interaction.isModalSubmit()) {
      await this.handleModalSubmit(interaction);
    }
  }

  private async handleTicketOpenSelect(interaction: any): Promise<void> {
    const guild = interaction.guild as Guild | null;
    if (!guild) return;

    await interaction.deferReply({ ephemeral: true });

    const catId = interaction.values[0];
    const data = store.get();
    const cat = data.ticketCategories.find((c) => c.id === catId);
    if (!cat) {
      await interaction.editReply('❌ Catégorie de ticket introuvable.');
      return;
    }

    // Ensure Discord Category exists on the guild
    let discordCatId = cat.discordCategoryIds[guild.id];
    let discordCat = discordCatId ? guild.channels.cache.get(discordCatId) : null;
    if (!discordCat || discordCat.type !== ChannelType.GuildCategory) {
      await this.setupTicketCategoriesOnGuild(guild.id);
      discordCatId = cat.discordCategoryIds[guild.id];
    }

    data.ticketPanel.counter += 1;
    const ticketNumber = data.ticketPanel.counter;
    const safeUser = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'client';
    const channelName = `ticket-${String(ticketNumber).padStart(3, '0')}-${safeUser}`;

    const permissionOverwrites: any[] = [
      {
        id: guild.id,
        type: OverwriteType.Role,
        deny: [PermissionFlagsBits.ViewChannel],
      },
      {
        id: interaction.user.id,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      },
      {
        id: this.client!.user!.id,
        type: OverwriteType.Member,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ReadMessageHistory,
        ],
      },
    ];

    const staffAndPaRoles = new Set<string>([
      ...data.shop.paRoleIds,
      ...data.ticketPanel.staffRoleIds,
    ]);
    for (const rId of staffAndPaRoles) {
      if (guild.roles.cache.has(rId)) {
        permissionOverwrites.push({
          id: rId,
          type: OverwriteType.Role,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
          ],
        });
      }
    }

    const ch = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: discordCatId || undefined,
      permissionOverwrites,
      reason: `Ticket ${cat.label} ouvert par ${interaction.user.tag}`,
    });

    const ticketRecord: ActiveTicket = {
      channelId: ch.id,
      guildId: guild.id,
      userId: interaction.user.id,
      userTag: interaction.user.tag,
      categoryId: cat.id,
      categoryLabel: cat.label,
      claimedById: null,
      claimedByTag: null,
      createdAt: Date.now(),
      ticketNumber,
    };
    data.activeTickets.unshift(ticketRecord);
    store.save();

    const welcomeEmbed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`${cat.emoji} Ticket #${String(ticketNumber).padStart(3, '0')} — ${cat.label}`)
      .setDescription(
        `Bonjour <@${interaction.user.id}> !\n` +
          `Vous avez ouvert un ticket dans la catégorie **${cat.label}**.\n` +
          `Décrivez votre demande en détail, un membre de l'équipe va vous répondre rapidement.`
      )
      .addFields(
        { name: 'Client', value: `<@${interaction.user.id}>`, inline: true },
        { name: 'Catégorie', value: `${cat.emoji} ${cat.label}`, inline: true }
      )
      .setTimestamp();

    const controls = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('ticket_claim')
        .setLabel('Prendre en charge')
        .setEmoji('🙋')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('ticket_ping_staff')
        .setLabel('Ping Staff')
        .setEmoji('🔔')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('ticket_transcript')
        .setLabel('Transcript')
        .setEmoji('📄')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('ticket_close')
        .setLabel('Fermer le ticket')
        .setEmoji('🔒')
        .setStyle(ButtonStyle.Danger)
    );

    await ch.send({
      content: `<@${interaction.user.id}>`,
      embeds: [welcomeEmbed],
      components: [controls],
    });

    await interaction.editReply(`✅ Votre ticket **${cat.label}** a été créé : <#${ch.id}>`);

    await this.recordLog(
      {
        category: 'tickets',
        action: `Ticket ouvert (${cat.label})`,
        actorTag: interaction.user.tag,
        actorId: interaction.user.id,
        guildId: guild.id,
        guildName: guild.name,
        details: `Salon <#${ch.id}> créé dans la catégorie **${cat.discordCategoryName}**.`,
        color: '#23A55A',
      },
      guild
    );
  }

  private async handleTicketPingStaffButton(interaction: any): Promise<void> {
    const guild = interaction.guild as Guild | null;
    const channel = interaction.channel as TextChannel | null;
    if (!guild || !channel) return;

    const res = await this.pingStaffInTicket(
      channel,
      guild,
      interaction.user.id,
      interaction.user.tag
    );
    await interaction.reply({ content: res.message, ephemeral: true });
  }

  private async pingStaffInTicket(
    channel: TextChannel,
    guild: Guild,
    userId: string,
    userTag: string
  ): Promise<{ ok: boolean; message: string }> {
    const COOLDOWN_MS = 120_000;
    const lastPing = this.ticketPingCooldowns.get(channel.id) ?? 0;
    const elapsed = Date.now() - lastPing;
    if (elapsed < COOLDOWN_MS) {
      const remaining = Math.ceil((COOLDOWN_MS - elapsed) / 1000);
      return {
        ok: false,
        message: `⏳ Veuillez patienter encore **${remaining}s** avant de ping le staff à nouveau.`,
      };
    }

    const data = store.get();
    const configuredRoleIds = Array.from(
      new Set([...data.ticketPanel.staffRoleIds, ...data.shop.paRoleIds])
    ).filter((id) => guild.roles.cache.has(id));

    let roleIdsToPing = configuredRoleIds;
    if (roleIdsToPing.length === 0) {
      roleIdsToPing = guild.roles.cache
        .filter((r) => {
          if (r.id === guild.id || r.managed) return false;
          const n = r.name.toLowerCase();
          return (
            n === 'pa' ||
            n.includes('staff') ||
            n.includes('support') ||
            n.includes('vendeur') ||
            n.includes('seller') ||
            n.includes('admin') ||
            n.includes('mod')
          );
        })
        .map((r) => r.id)
        .slice(0, 5);
    }

    this.ticketPingCooldowns.set(channel.id, Date.now());

    const mentions =
      roleIdsToPing.length > 0
        ? roleIdsToPing.map((id) => `<@&${id}>`).join(' ')
        : '**@Staff**';

    await channel.send({
      content: `🔔 ${mentions} — <@${userId}> demande l'intervention du staff dans ce ticket !`,
      allowedMentions: {
        roles: roleIdsToPing,
        users: [userId],
      },
    });

    await this.recordLog(
      {
        category: 'tickets',
        action: 'Staff ping sur ticket',
        actorTag: userTag,
        actorId: userId,
        guildId: guild.id,
        guildName: guild.name,
        details: `Salon <#${channel.id}> · Rôles notifiés : ${
          roleIdsToPing.length > 0 ? `${roleIdsToPing.length} rôle(s)` : 'Aucun rôle staff configuré'
        }`,
        color: '#F0B232',
      },
      guild
    );

    return {
      ok: true,
      message:
        roleIdsToPing.length > 0
          ? '🔔 Le staff a été notifié dans le ticket !'
          : '🔔 Alerte envoyée (pensez à définir un rôle Staff dans Tickets & Catégories pour une mention directe).',
    };
  }

  private async handleTicketClaimButton(interaction: any): Promise<void> {
    const member = interaction.member as GuildMember | null;
    if (!this.hasPA(member) && !member?.permissions.has(PermissionFlagsBits.ManageMessages)) {
      await interaction.reply({ content: '🔒 Réservé au staff / PA.', ephemeral: true });
      return;
    }
    const ticket = store.get().activeTickets.find((t) => t.channelId === interaction.channel.id);
    if (ticket) {
      ticket.claimedById = interaction.user.id;
      ticket.claimedByTag = interaction.user.tag;
      store.save();
    }
    await interaction.reply(`🙋 Ce ticket est maintenant pris en charge par <@${interaction.user.id}>.`);
    await this.recordLog(
      {
        category: 'tickets',
        action: 'Ticket pris en charge',
        actorTag: interaction.user.tag,
        actorId: interaction.user.id,
        guildId: interaction.guild.id,
        guildName: interaction.guild.name,
        details: `Salon <#${interaction.channel.id}> pris en charge par ${interaction.user.tag}.`,
        color: '#5865F2',
      },
      interaction.guild
    );
  }

  private async sendTranscript(
    channel: TextChannel,
    actorTag: string,
    actorId: string
  ): Promise<void> {
    const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    const lines = messages
      ? Array.from(messages.values())
          .reverse()
          .map(
            (m) =>
              `[${new Date(m.createdTimestamp).toLocaleString('fr-FR')}] ${m.author.tag}: ${
                m.content || (m.embeds.length ? '[Embed]' : '[Pièce jointe]')
              }`
          )
      : ['Aucun message récupéré.'];

    const content = lines.join('\n');
    const buffer = Buffer.from(content, 'utf8');
    const attachment = new AttachmentBuilder(buffer, { name: `transcript-${channel.name}.txt` });

    const cfg = store.getGuildLogChannels(channel.guild.id);
    const targetLogId = cfg.tickets || cfg.global;
    if (targetLogId) {
      const logCh = channel.guild.channels.cache.get(targetLogId);
      if (logCh && logCh.isTextBased()) {
        await logCh.send({
          content: `📄 **Transcript du ticket \`#${channel.name}\`** (demandé par ${actorTag})`,
          files: [attachment],
        });
      }
    }

    await this.recordLog(
      {
        category: 'tickets',
        action: 'Transcript généré',
        actorTag,
        actorId,
        guildId: channel.guild.id,
        guildName: channel.guild.name,
        details: `Transcript de \`#${channel.name}\` (${lines.length} messages).`,
        color: '#5865F2',
      },
      channel.guild
    );
  }

  private async closeTicketChannel(
    channel: TextChannel,
    actorTag: string,
    actorId: string,
    reason?: string
  ): Promise<void> {
    const data = store.get();
    const idx = data.activeTickets.findIndex((t) => t.channelId === channel.id);
    if (idx === -1) {
      await channel.send('❌ Ce salon ne semble pas être un ticket enregistré.').catch(() => {});
      return;
    }
    const ticket = data.activeTickets[idx];
    await this.sendTranscript(channel, actorTag, actorId).catch(() => {});
    data.activeTickets.splice(idx, 1);
    store.save();

    await this.recordLog(
      {
        category: 'tickets',
        action: `Ticket fermé (${ticket.categoryLabel})`,
        actorTag,
        actorId,
        guildId: channel.guild.id,
        guildName: channel.guild.name,
        details: `Ticket #${ticket.ticketNumber} (${ticket.userTag}) fermé. Raison : ${
          reason || 'Aucune'
        }`,
        color: '#DA373C',
      },
      channel.guild
    );

    await channel.send('🔒 Ce ticket va être supprimé dans 3 secondes...').catch(() => {});
    setTimeout(() => {
      channel.delete(`Ticket fermé par ${actorTag}`).catch(() => {});
    }, 3000);
  }

  private async handleGiveawayButton(interaction: any): Promise<void> {
    if (!interaction.replied && !interaction.deferred) {
      await interaction.deferReply({ ephemeral: true });
    }
    const gv = store.get().giveaways.find((g) => g.messageId === interaction.message.id);
    if (!gv) {
      await interaction.editReply({ content: '❌ Giveaway introuvable.' });
      return;
    }
    if (gv.ended) {
      await interaction.editReply({ content: '🏁 Ce giveaway est déjà terminé.' });
      return;
    }

    const userId = interaction.user.id;
    const already = gv.participants.includes(userId);
    if (already) {
      gv.participants = gv.participants.filter((id) => id !== userId);
    } else {
      gv.participants.push(userId);
    }
    store.save();

    const endTs = Math.floor(gv.endsAt / 1000);
    const updatedEmbed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(`🎉 GIVEAWAY — ${gv.prize}`)
      .setDescription(
        `Cliquez sur le bouton **🎉 Participer** ci-dessous pour tenter de gagner !\n\n` +
          `🏆 **Gagnant(s) :** ${gv.winnerCount}\n` +
          `⏰ **Fin :** <t:${endTs}:R> (<t:${endTs}:f>)\n` +
          `👤 **Organisé par :** <@${gv.hostId}>\n` +
          `👥 **Participants :** \`${gv.participants.length}\``
      )
      .setFooter({ text: 'CheapVent Giveaways · Bonne chance !' })
      .setTimestamp(new Date(gv.endsAt));

    const btn = new ButtonBuilder()
      .setCustomId('gv_enter')
      .setLabel(`Participer (${gv.participants.length})`)
      .setEmoji('🎉')
      .setStyle(ButtonStyle.Primary);

    await interaction.message.edit({
      embeds: [updatedEmbed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(btn)],
    });

    await interaction.editReply({
      content: already
        ? '❌ Vous avez retiré votre participation au giveaway.'
        : '🎉 Participation enregistrée ! Bonne chance !',
    });
  }

  private async handleMshopSelect(interaction: any): Promise<void> {
    if (!this.hasPA(interaction.member)) {
      await interaction.reply({ content: '🔒 Réservé aux membres ayant la **PA**.', ephemeral: true });
      return;
    }
    const action = interaction.values[0];
    const shop = store.get().shop;

    if (action === 'add_item') {
      const modal = new ModalBuilder()
        .setCustomId('mshop_modal_add')
        .setTitle('Ajouter un article au Shop');

      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('category')
            .setLabel('Catégorie (ex: Nitro Boost)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('name')
            .setLabel("Nom de l'article")
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('price')
            .setLabel('Prix (ex: 4.50 €)')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('stock')
            .setLabel('Stock (ex: En stock, 10, Rupture)')
            .setStyle(TextInputStyle.Short)
            .setValue('En stock')
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('description')
            .setLabel('Description')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
        )
      );

      await interaction.showModal(modal);
      return;
    }

    if (action === 'edit_appearance') {
      const modal = new ModalBuilder()
        .setCustomId('mshop_modal_appearance')
        .setTitle('Apparence du Menu Shop');

      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('title')
            .setLabel('Titre du Shop')
            .setStyle(TextInputStyle.Short)
            .setValue(shop.title.slice(0, 100))
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('description')
            .setLabel('Description du Shop')
            .setStyle(TextInputStyle.Paragraph)
            .setValue(shop.description.slice(0, 1000))
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('color')
            .setLabel('Couleur Hex (ex: #5865F2)')
            .setStyle(TextInputStyle.Short)
            .setValue(shop.color)
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('footer')
            .setLabel('Texte du Footer')
            .setStyle(TextInputStyle.Short)
            .setValue(shop.footer.slice(0, 100))
            .setRequired(false)
        )
      );

      await interaction.showModal(modal);
      return;
    }

    if (action === 'edit_payments') {
      const modal = new ModalBuilder()
        .setCustomId('mshop_modal_payments')
        .setTitle('Moyens de Paiement');

      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('methods')
            .setLabel('Séparés par des virgules')
            .setStyle(TextInputStyle.Paragraph)
            .setValue(shop.paymentMethods.join(', '))
            .setRequired(true)
        )
      );

      await interaction.showModal(modal);
      return;
    }

    // Actions requiring item selection
    if (shop.items.length === 0) {
      await interaction.reply({ content: '❌ Le shop ne contient aucun article.', ephemeral: true });
      return;
    }

    const itemMenu = new StringSelectMenuBuilder()
      .setCustomId(`mshop_pick_${action}`)
      .setPlaceholder('Sélectionnez un article...')
      .addOptions(
        shop.items.slice(0, 25).map((item) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(`${item.name} (${item.price})`.slice(0, 100))
            .setValue(item.id)
            .setDescription(`${item.category} · ${item.stock}`.slice(0, 100))
        )
      );

    await interaction.reply({
      content: 'Sélectionnez l’article concerné :',
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(itemMenu)],
      ephemeral: true,
    });
  }

  private async handleMshopItemPick(interaction: any): Promise<void> {
    if (!this.hasPA(interaction.member)) {
      await interaction.reply({ content: '🔒 Réservé aux PA.', ephemeral: true });
      return;
    }
    const mode = interaction.customId.replace('mshop_pick_', '');
    const itemId = interaction.values[0];
    const shop = store.get().shop;
    const item = shop.items.find((i) => i.id === itemId);
    if (!item) {
      await interaction.reply({ content: '❌ Article introuvable.', ephemeral: true });
      return;
    }

    if (mode === 'remove_item') {
      shop.items = shop.items.filter((i) => i.id !== itemId);
      store.save();
      this.emit('store', store.get());
      await interaction.update({
        content: `🗑️ Article **${item.name}** supprimé.`,
        components: [],
      });
      await this.recordLog(
        {
          category: 'shop',
          action: 'Article supprimé (.mshop)',
          actorTag: interaction.user.tag,
          actorId: interaction.user.id,
          guildId: interaction.guild.id,
          guildName: interaction.guild.name,
          details: `Supprimé : ${item.name}`,
          color: '#DA373C',
        },
        interaction.guild
      );
      return;
    }

    if (mode === 'edit_price') {
      const modal = new ModalBuilder()
        .setCustomId(`mshop_modal_price_${item.id}`)
        .setTitle(`Prix : ${item.name.slice(0, 32)}`);
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('price')
            .setLabel('Nouveau prix')
            .setStyle(TextInputStyle.Short)
            .setValue(item.price)
            .setRequired(true)
        )
      );
      await interaction.showModal(modal);
      return;
    }

    if (mode === 'edit_stock') {
      const modal = new ModalBuilder()
        .setCustomId(`mshop_modal_stock_${item.id}`)
        .setTitle(`Stock : ${item.name.slice(0, 32)}`);
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('stock')
            .setLabel('Nouveau stock (ex: En stock, 5, Rupture)')
            .setStyle(TextInputStyle.Short)
            .setValue(item.stock)
            .setRequired(true)
        )
      );
      await interaction.showModal(modal);
      return;
    }

    if (mode === 'edit_item') {
      const modal = new ModalBuilder()
        .setCustomId(`mshop_modal_full_${item.id}`)
        .setTitle(`Modifier : ${item.name.slice(0, 30)}`);
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('name')
            .setLabel('Nom')
            .setStyle(TextInputStyle.Short)
            .setValue(item.name)
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('category')
            .setLabel('Catégorie')
            .setStyle(TextInputStyle.Short)
            .setValue(item.category)
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('price')
            .setLabel('Prix')
            .setStyle(TextInputStyle.Short)
            .setValue(item.price)
            .setRequired(true)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('emoji')
            .setLabel('Emoji')
            .setStyle(TextInputStyle.Short)
            .setValue(item.emoji || '🛍️')
            .setRequired(false)
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('description')
            .setLabel('Description')
            .setStyle(TextInputStyle.Paragraph)
            .setValue(item.description)
            .setRequired(true)
        )
      );
      await interaction.showModal(modal);
    }
  }

  private async handleModalSubmit(interaction: any): Promise<void> {
    if (!this.hasPA(interaction.member)) {
      await interaction.reply({ content: '🔒 Réservé aux PA.', ephemeral: true });
      return;
    }
    const id: string = interaction.customId;
    const shop = store.get().shop;

    if (id === 'mshop_modal_add') {
      const category = interaction.fields.getTextInputValue('category').trim();
      const name = interaction.fields.getTextInputValue('name').trim();
      const price = interaction.fields.getTextInputValue('price').trim();
      const stock = interaction.fields.getTextInputValue('stock').trim();
      const description = interaction.fields.getTextInputValue('description').trim();

      const item: ShopItem = {
        id: `item-${Date.now()}`,
        category,
        name,
        price,
        stock,
        description,
        emoji: '🛍️',
        available: !['0', 'rupture', 'indisponible'].includes(stock.toLowerCase()),
      };
      shop.items.push(item);
      store.save();
      this.emit('store', store.get());
      await interaction.reply({ content: `✅ **${name}** (${price}) ajouté au shop !`, ephemeral: true });
      await this.recordLog(
        {
          category: 'shop',
          action: 'Article ajouté (.mshop)',
          actorTag: interaction.user.tag,
          actorId: interaction.user.id,
          guildId: interaction.guild.id,
          guildName: interaction.guild.name,
          details: `${name} · ${price} · ${category}`,
          color: '#23A55A',
        },
        interaction.guild
      );
      return;
    }

    if (id === 'mshop_modal_appearance') {
      shop.title = interaction.fields.getTextInputValue('title').trim();
      shop.description = interaction.fields.getTextInputValue('description').trim();
      shop.color = interaction.fields.getTextInputValue('color').trim() || '#5865F2';
      shop.footer = interaction.fields.getTextInputValue('footer').trim();
      store.save();
      this.emit('store', store.get());
      await interaction.reply({ content: '🎨 Apparence du menu Shop mise à jour !', ephemeral: true });
      await this.recordLog(
        {
          category: 'shop',
          action: 'Menu Shop modifié (.mshop)',
          actorTag: interaction.user.tag,
          actorId: interaction.user.id,
          guildId: interaction.guild.id,
          guildName: interaction.guild.name,
          details: `Titre : "${shop.title}" · Couleur : ${shop.color}`,
          color: shop.color,
        },
        interaction.guild
      );
      return;
    }

    if (id === 'mshop_modal_payments') {
      const raw = interaction.fields.getTextInputValue('methods');
      shop.paymentMethods = raw
        .split(',')
        .map((s: string) => s.trim())
        .filter(Boolean);
      store.save();
      this.emit('store', store.get());
      await interaction.reply({
        content: `💳 Paiements mis à jour : ${shop.paymentMethods.join(' · ')}`,
        ephemeral: true,
      });
      return;
    }

    if (id.startsWith('mshop_modal_price_')) {
      const itemId = id.replace('mshop_modal_price_', '');
      const item = shop.items.find((i) => i.id === itemId);
      if (!item) return;
      const oldPrice = item.price;
      item.price = interaction.fields.getTextInputValue('price').trim();
      store.save();
      this.emit('store', store.get());
      await interaction.reply({
        content: `💰 Prix de **${item.name}** modifié : \`${oldPrice}\` ➔ **${item.price}**`,
        ephemeral: true,
      });
      await this.recordLog(
        {
          category: 'shop',
          action: 'Prix modifié (.mshop)',
          actorTag: interaction.user.tag,
          actorId: interaction.user.id,
          guildId: interaction.guild.id,
          guildName: interaction.guild.name,
          details: `${item.name} : ${oldPrice} ➔ ${item.price}`,
          color: '#F0B232',
        },
        interaction.guild
      );
      return;
    }

    if (id.startsWith('mshop_modal_stock_')) {
      const itemId = id.replace('mshop_modal_stock_', '');
      const item = shop.items.find((i) => i.id === itemId);
      if (!item) return;
      item.stock = interaction.fields.getTextInputValue('stock').trim();
      item.available = !['0', 'rupture', 'indisponible'].includes(item.stock.toLowerCase());
      store.save();
      this.emit('store', store.get());
      await interaction.reply({
        content: `📦 Stock de **${item.name}** mis à jour : **${item.stock}**`,
        ephemeral: true,
      });
      return;
    }

    if (id.startsWith('mshop_modal_full_')) {
      const itemId = id.replace('mshop_modal_full_', '');
      const item = shop.items.find((i) => i.id === itemId);
      if (!item) return;
      item.name = interaction.fields.getTextInputValue('name').trim();
      item.category = interaction.fields.getTextInputValue('category').trim();
      item.price = interaction.fields.getTextInputValue('price').trim();
      item.emoji = interaction.fields.getTextInputValue('emoji').trim() || '🛍️';
      item.description = interaction.fields.getTextInputValue('description').trim();
      store.save();
      this.emit('store', store.get());
      await interaction.reply({ content: `✏️ Article **${item.name}** mis à jour !`, ephemeral: true });
      await this.recordLog(
        {
          category: 'shop',
          action: 'Article modifié (.mshop)',
          actorTag: interaction.user.tag,
          actorId: interaction.user.id,
          guildId: interaction.guild.id,
          guildName: interaction.guild.name,
          details: `${item.name} (${item.price}) · ${item.category}`,
          color: '#5865F2',
        },
        interaction.guild
      );
    }
  }
}

export const botManager = new DiscordBotManager();
