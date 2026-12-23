import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { botManager } from './server/bot.ts';
import { store } from './server/store.ts';
import type { PresenceConfig, ShopConfig, TicketCategoryConfig, TicketPanelConfig } from './server/types.ts';

dotenv.config();

const PORT = parseInt(process.env.PORT || '3000', 10);
const IS_PROD =
  process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start';

// Optional server-side admin protection (in-memory session tokens, scrypt-verified)
let claimedPasscodeHash: string | null = null;
const activeSessions = new Set<string>();

function hashPasscode(passcode: string, salt?: string): string {
  const s = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, s, 32).toString('hex');
  return `${s}:${derived}`;
}

function verifyPasscode(passcode: string, storedHash: string): boolean {
  const [salt, hashHex] = storedHash.split(':');
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(passcode, salt, 32);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function isAuthActive(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE?.trim() || claimedPasscodeHash);
}

function requireAdminIfConfigured(req: Request, res: Response, next: NextFunction): void {
  if (!isAuthActive()) {
    next();
    return;
  }
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || !activeSessions.has(token)) {
    res.status(401).json({ error: 'Authentification administrateur requise.' });
    return;
  }
  next();
}

// Keep 24/7 server resilient against transient Discord socket rejections
process.on('unhandledRejection', (err) => {
  console.error('[UnhandledRejection]', err);
});
process.on('uncaughtException', (err) => {
  console.error('[UncaughtException]', err);
});

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // 24/7 Healthcheck endpoint (GET & HEAD for UptimeRobot / external monitors)
  app.head('/api/health', (_req, res) => {
    res.status(200).end();
  });
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      uptime: process.uptime(),
      botConnected: botManager.getStatus(isAuthActive(), Boolean(claimedPasscodeHash)).connected,
    });
  });

  // Auth routes (when user chooses to lock dashboard or sets ADMIN_PASSCODE)
  app.post('/api/auth/claim', (req, res) => {
    if (process.env.ADMIN_PASSCODE?.trim()) {
      res.status(400).json({ error: 'ADMIN_PASSCODE est déjà configuré dans les Secrets.' });
      return;
    }
    if (claimedPasscodeHash) {
      res.status(400).json({ error: 'Un mot de passe administrateur est déjà défini.' });
      return;
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 4 || passcode.length > 128) {
      res.status(400).json({ error: 'Le code doit contenir entre 4 et 128 caractères.' });
      return;
    }
    claimedPasscodeHash = hashPasscode(passcode);
    const session = crypto.randomBytes(32).toString('hex');
    activeSessions.add(session);
    res.json({ token: session });
  });

  app.post('/api/auth/login', (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const envPass = process.env.ADMIN_PASSCODE?.trim();
    let valid = false;

    if (envPass) {
      const a = Buffer.from(passcode);
      const b = Buffer.from(envPass);
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (claimedPasscodeHash) {
      valid = verifyPasscode(passcode, claimedPasscodeHash);
    } else {
      valid = true;
    }

    if (!valid) {
      res.status(401).json({ error: 'Code administrateur incorrect.' });
      return;
    }
    const session = crypto.randomBytes(32).toString('hex');
    activeSessions.add(session);
    res.json({ token: session });
  });

  // Bot status & store snapshot
  app.get('/api/bot/status', (_req, res) => {
    res.json(botManager.getStatus(isAuthActive(), Boolean(claimedPasscodeHash)));
  });

  app.get('/api/store', (_req, res) => {
    res.json(store.get());
  });

  // Real-time SSE stream
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('status', botManager.getStatus(isAuthActive(), Boolean(claimedPasscodeHash)));

    const unsubBot = botManager.onEvent((event, payload) => {
      sendEvent(event, payload);
    });
    const unsubStore = store.subscribe(() => {
      sendEvent('store', store.get());
    });

    const pingInterval = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 20_000);

    req.on('close', () => {
      clearInterval(pingInterval);
      unsubBot();
      unsubStore();
    });
  });

  // Connect / Disconnect
  app.post('/api/bot/connect', requireAdminIfConfigured, async (req, res) => {
    try {
      const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      if (!token) {
        res.status(400).json({ error: 'Veuillez fournir un token Discord.' });
        return;
      }
      const status = await botManager.connect(token);
      res.json(status);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/bot/disconnect', requireAdminIfConfigured, async (_req, res) => {
    const status = await botManager.disconnect();
    res.json(status);
  });

  // Presence update
  app.post('/api/bot/presence', requireAdminIfConfigured, async (req, res) => {
    const body = req.body as Partial<PresenceConfig>;
    const validStatuses = ['online', 'idle', 'dnd', 'invisible'];
    const validTypes = ['Playing', 'Watching', 'Listening', 'Streaming', 'Competing'];
    const presence: PresenceConfig = {
      status: validStatuses.includes(body.status || '') ? (body.status as PresenceConfig['status']) : 'online',
      activityType: validTypes.includes(body.activityType || '')
        ? (body.activityType as PresenceConfig['activityType'])
        : 'Playing',
      activityText: typeof body.activityText === 'string' ? body.activityText.slice(0, 128) : '',
    };
    await botManager.applyPresence(presence);
    res.json({ ok: true, presence });
  });

  // Shop configuration & .mshop sync
  app.put('/api/shop', requireAdminIfConfigured, async (req, res) => {
    const incoming = req.body as Partial<ShopConfig>;
    const current = store.get().shop;

    if (typeof incoming.title === 'string') current.title = incoming.title.slice(0, 200);
    if (typeof incoming.description === 'string') current.description = incoming.description.slice(0, 2000);
    if (typeof incoming.color === 'string') current.color = incoming.color.slice(0, 20);
    if (typeof incoming.footer === 'string') current.footer = incoming.footer.slice(0, 200);
    if (typeof incoming.bannerUrl === 'string') current.bannerUrl = incoming.bannerUrl.slice(0, 500);
    if (typeof incoming.vouchChannelId === 'string') current.vouchChannelId = incoming.vouchChannelId;
    if (Array.isArray(incoming.paymentMethods)) {
      current.paymentMethods = incoming.paymentMethods.map((m) => String(m).slice(0, 80)).filter(Boolean);
    }
    if (Array.isArray(incoming.paRoleIds)) {
      current.paRoleIds = incoming.paRoleIds.map((r) => String(r)).filter(Boolean);
    }
    if (Array.isArray(incoming.items)) {
      current.items = incoming.items.map((item) => ({
        id: String(item.id || `item-${Date.now()}`),
        name: String(item.name || 'Article').slice(0, 100),
        category: String(item.category || 'Autres').slice(0, 60),
        price: String(item.price || '0 €').slice(0, 40),
        stock: String(item.stock || 'En stock').slice(0, 40),
        description: String(item.description || '').slice(0, 300),
        emoji: String(item.emoji || '🛍️').slice(0, 64),
        available: Boolean(item.available ?? true),
      }));
    }

    store.save();
    await botManager.recordLog({
      category: 'shop',
      action: 'Shop mis à jour (Dashboard)',
      actorTag: 'Dashboard Admin',
      actorId: 'dashboard',
      guildId: 'global',
      guildName: 'Dashboard',
      details: `${current.items.length} article(s) configuré(s) · Titre : "${current.title}"`,
      color: '#5865F2',
    });
    res.json(current);
  });

  app.post('/api/shop/send', requireAdminIfConfigured, async (req, res) => {
    try {
      const { guildId, channelId, category } = req.body as {
        guildId: string;
        channelId: string;
        category?: string;
      };
      await botManager.sendShopPanel(guildId, channelId, category);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Tickets config & panel deployment
  app.put('/api/tickets/config', requireAdminIfConfigured, (req, res) => {
    const body = req.body as {
      ticketCategories?: TicketCategoryConfig[];
      ticketPanel?: Partial<TicketPanelConfig>;
    };
    const data = store.get();

    if (Array.isArray(body.ticketCategories)) {
      data.ticketCategories = body.ticketCategories.map((c) => ({
        id: String(c.id),
        label: String(c.label).slice(0, 60),
        emoji: String(c.emoji || '📩').slice(0, 64),
        description: String(c.description || '').slice(0, 100),
        discordCategoryName: String(c.discordCategoryName || c.label).slice(0, 80),
        discordCategoryIds: c.discordCategoryIds ?? {},
      }));
    }
    if (body.ticketPanel) {
      if (typeof body.ticketPanel.title === 'string') {
        data.ticketPanel.title = body.ticketPanel.title.slice(0, 150);
      }
      if (typeof body.ticketPanel.description === 'string') {
        data.ticketPanel.description = body.ticketPanel.description.slice(0, 2000);
      }
      if (typeof body.ticketPanel.color === 'string') {
        data.ticketPanel.color = body.ticketPanel.color.slice(0, 20);
      }
      if (typeof body.ticketPanel.footer === 'string') {
        data.ticketPanel.footer = body.ticketPanel.footer.slice(0, 150);
      }
      if (Array.isArray(body.ticketPanel.staffRoleIds)) {
        data.ticketPanel.staffRoleIds = body.ticketPanel.staffRoleIds.map(String);
      }
    }

    store.save();
    res.json({ ticketCategories: data.ticketCategories, ticketPanel: data.ticketPanel });
  });

  app.post('/api/tickets/setup-categories', requireAdminIfConfigured, async (req, res) => {
    try {
      const { guildId } = req.body as { guildId: string };
      const results = await botManager.setupTicketCategoriesOnGuild(guildId);
      res.json({ ok: true, results });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/tickets/send-panel', requireAdminIfConfigured, async (req, res) => {
    try {
      const { guildId, channelId } = req.body as { guildId: string; channelId: string };
      await botManager.sendTicketPanel(guildId, channelId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // .say & .embed from Dashboard
  app.post('/api/commands/say', requireAdminIfConfigured, async (req, res) => {
    try {
      const { guildId, channelId, content } = req.body as {
        guildId: string;
        channelId: string;
        content: string;
      };
      if (!content?.trim()) {
        res.status(400).json({ error: 'Le message ne peut pas être vide.' });
        return;
      }
      await botManager.sendMessageToChannel(guildId, channelId, content.trim());
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/commands/embed', requireAdminIfConfigured, async (req, res) => {
    try {
      const { guildId, channelId, title, description, color, footer } = req.body as {
        guildId: string;
        channelId: string;
        title: string;
        description: string;
        color?: string;
        footer?: string;
      };
      await botManager.sendEmbedToChannel(guildId, channelId, { title, description, color, footer });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Giveaways (gv) from Dashboard
  app.post('/api/giveaways/create', requireAdminIfConfigured, async (req, res) => {
    try {
      const { guildId, channelId, durationMinutes, winnerCount, prize } = req.body as {
        guildId: string;
        channelId: string;
        durationMinutes: number;
        winnerCount: number;
        prize: string;
      };
      const mins = Math.max(1, Number(durationMinutes) || 10);
      const winners = Math.max(1, Math.min(20, Number(winnerCount) || 1));
      if (!prize?.trim()) {
        res.status(400).json({ error: 'Veuillez indiquer une récompense.' });
        return;
      }
      const status = botManager.getStatus(false, false);
      const gv = await botManager.createGiveaway({
        guildId,
        channelId,
        durationMs: mins * 60_000,
        winnerCount: winners,
        prize: prize.trim(),
        hostId: status.botId ?? '0',
        hostTag: status.tag ?? 'Dashboard Admin',
      });
      res.json(gv);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/giveaways/:id/end', requireAdminIfConfigured, async (req, res) => {
    try {
      const gv = await botManager.endGiveaway(req.params.id, 'Dashboard Admin', 'dashboard');
      res.json(gv);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/giveaways/:id/reroll', requireAdminIfConfigured, async (req, res) => {
    try {
      const winners = await botManager.rerollGiveaway(req.params.id, undefined, 'Dashboard Admin', 'dashboard');
      res.json({ ok: true, winners });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/giveaways/:id', requireAdminIfConfigured, async (req, res) => {
    try {
      await botManager.deleteGiveaway(req.params.id, 'Dashboard Admin', 'dashboard');
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Logs setup & channels
  app.post('/api/logs/setup', requireAdminIfConfigured, async (req, res) => {
    try {
      const { guildId } = req.body as { guildId: string };
      const cfg = await botManager.setupLogChannelsOnGuild(guildId);
      res.json({ ok: true, logChannels: cfg });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/logs/channels', requireAdminIfConfigured, (req, res) => {
    const { guildId, channels } = req.body as {
      guildId: string;
      channels: Record<string, string>;
    };
    if (!guildId) {
      res.status(400).json({ error: 'guildId manquant.' });
      return;
    }
    const cfg = store.getGuildLogChannels(guildId);
    cfg.global = String(channels?.global || '');
    cfg.shop = String(channels?.shop || '');
    cfg.tickets = String(channels?.tickets || '');
    cfg.moderation = String(channels?.moderation || '');
    cfg.giveaways = String(channels?.giveaways || '');
    cfg.commands = String(channels?.commands || '');
    store.save();
    res.json({ ok: true, logChannels: cfg });
  });

  app.delete('/api/logs', requireAdminIfConfigured, (_req, res) => {
    store.get().logs = [];
    store.save();
    res.json({ ok: true });
  });

  // Prefix update
  app.put('/api/settings/prefix', requireAdminIfConfigured, (req, res) => {
    const prefix = typeof req.body?.prefix === 'string' ? req.body.prefix.trim().slice(0, 5) : '.';
    store.get().prefix = prefix || '.';
    store.save();
    res.json({ prefix: store.get().prefix });
  });

  // Mount Vite middleware in dev or serve dist in prod
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
    void botManager.autoConnectFromEnv();

    // Periodic Discord watchdog verification every 30 seconds
    setInterval(() => {
      botManager.ensureConnected();
    }, 30_000);
  });
}

void startServer();
