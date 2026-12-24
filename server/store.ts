import fs from 'fs';
import path from 'path';
import type { BotStoreData, LogChannelsConfig, TicketCategoryConfig } from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

export const DEFAULT_TICKET_CATEGORIES: TicketCategoryConfig[] = [
  {
    id: 'nitro-boost',
    label: 'Nitro Boost',
    emoji: '🚀',
    description: 'Achat de Nitro Boost & Server Boosts',
    discordCategoryName: '🚀・Nitro Boost',
    discordCategoryIds: {},
  },
  {
    id: 'decoration',
    label: 'Décoration',
    emoji: '🎨',
    description: 'Décorations de profil, effets & bannières',
    discordCategoryName: '🎨・Décoration',
    discordCategoryIds: {},
  },
  {
    id: 'bot-perso',
    label: 'Bot Perso',
    emoji: '🤖',
    description: 'Création & configuration de bot Discord sur mesure',
    discordCategoryName: '🤖・Bot Perso',
    discordCategoryIds: {},
  },
  {
    id: 'echange',
    label: 'Échange',
    emoji: '🔄',
    description: 'Échanges sécurisés & demande de middleman',
    discordCategoryName: '🔄・Échange',
    discordCategoryIds: {},
  },
  {
    id: 'devenir-seller',
    label: 'Devenir seller',
    emoji: '💼',
    description: 'Candidature pour devenir vendeur dans le shop',
    discordCategoryName: '💼・Devenir seller',
    discordCategoryIds: {},
  },
  {
    id: 'refund',
    label: 'Refund',
    emoji: '💸',
    description: 'Demande de remboursement ou service après-vente',
    discordCategoryName: '💸・Refund',
    discordCategoryIds: {},
  },
  {
    id: 'autres',
    label: 'Autres…',
    emoji: '📩',
    description: 'Toute autre demande ou question générale',
    discordCategoryName: '📩・Autres',
    discordCategoryIds: {},
  },
];

export const DEFAULT_STORE: BotStoreData = {
  prefix: '.',
  presence: {
    status: 'online',
    activityType: 'Playing',
    activityText: 'CheapVent Shop · .help',
  },
  shop: {
    title: '🛒 Boutique Officielle — CheapVent Shop',
    description:
      'Bienvenue dans notre boutique ! Utilisez le menu ci-dessous ou `.prix <article>` pour voir nos offres. Ouvrez un ticket pour commander.',
    color: '#5865F2',
    footer: 'Livraison rapide · Paiement sécurisé · Support 24/7',
    bannerUrl: '',
    paymentMethods: ['PayPal (F&F)', 'Crypto (LTC / BTC / USDT)', 'Paysafecard (+10%)'],
    paRoleIds: [],
    vouchChannelId: '',
    items: [
      {
        id: 'item-nitro-boost-1m',
        name: 'Nitro Boost 1 Mois',
        category: 'Nitro Boost',
        price: '4.50 €',
        stock: 'En stock',
        description: 'Abonnement Nitro Boost officiel 1 mois (lien ou claim).',
        emoji: '🚀',
        available: true,
      },
      {
        id: 'item-server-boost-14',
        name: '14x Server Boosts (3 Mois)',
        category: 'Nitro Boost',
        price: '12.00 €',
        stock: 'En stock',
        description: 'Propulsez votre serveur au Niveau 3 pendant 3 mois.',
        emoji: '⚡',
        available: true,
      },
      {
        id: 'item-deco-avatar',
        name: 'Décoration Avatar Discord',
        category: 'Décoration',
        price: '3.50 €',
        stock: 'En stock',
        description: 'Décoration de profil ou effet de profil au choix.',
        emoji: '🎨',
        available: true,
      },
      {
        id: 'item-bot-perso',
        name: 'Bot Discord Perso 24/7',
        category: 'Bot Perso',
        price: '15.00 €',
        stock: 'Sur commande',
        description: 'Bot sur mesure (Shop, Tickets, Modération, Logs) hébergé 24/7.',
        emoji: '🤖',
        available: true,
      },
    ],
  },
  ticketCategories: DEFAULT_TICKET_CATEGORIES,
  ticketPanel: {
    title: '🎫 Centre de Support & Commandes',
    description:
      'Sélectionnez la catégorie correspondant à votre demande dans le menu déroulant ci-dessous.\nUn salon privé sera automatiquement créé pour vous.',
    color: '#5865F2',
    footer: 'Merci de rester patient, un membre du staff va vous répondre.',
    staffRoleIds: [],
    counter: 0,
  },
  activeTickets: [],
  giveaways: [],
  warnings: [],
  logs: [],
  logChannels: {},
};

function cloneDefaults(): BotStoreData {
  return JSON.parse(JSON.stringify(DEFAULT_STORE)) as BotStoreData;
}

class StoreManager {
  private data: BotStoreData;
  private listeners: Set<() => void> = new Set();

  constructor() {
    this.data = this.load();
  }

  private load(): BotStoreData {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (!fs.existsSync(STORE_PATH)) {
        const initial = cloneDefaults();
        fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
        return initial;
      }
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<BotStoreData>;
      const defaults = cloneDefaults();
      return {
        ...defaults,
        ...parsed,
        presence: { ...defaults.presence, ...(parsed.presence ?? {}) },
        shop: {
          ...defaults.shop,
          ...(parsed.shop ?? {}),
          items: Array.isArray(parsed.shop?.items) ? parsed.shop.items : defaults.shop.items,
          paymentMethods: Array.isArray(parsed.shop?.paymentMethods)
            ? parsed.shop.paymentMethods
            : defaults.shop.paymentMethods,
          paRoleIds: Array.isArray(parsed.shop?.paRoleIds) ? parsed.shop.paRoleIds : [],
        },
        ticketCategories:
          Array.isArray(parsed.ticketCategories) && parsed.ticketCategories.length > 0
            ? parsed.ticketCategories
            : defaults.ticketCategories,
        ticketPanel: { ...defaults.ticketPanel, ...(parsed.ticketPanel ?? {}) },
        activeTickets: Array.isArray(parsed.activeTickets) ? parsed.activeTickets : [],
        giveaways: Array.isArray(parsed.giveaways) ? parsed.giveaways : [],
        warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
        logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 500) : [],
        logChannels: parsed.logChannels ?? {},
      };
    } catch {
      return cloneDefaults();
    }
  }

  public get(): BotStoreData {
    return this.data;
  }

  public save(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      this.data.logs = this.data.logs.slice(0, 500);
      const tmpPath = `${STORE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmpPath, STORE_PATH);
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
    this.notify();
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // ignore listener failure
      }
    }
  }

  public getGuildLogChannels(guildId: string): LogChannelsConfig {
    if (!this.data.logChannels[guildId]) {
      this.data.logChannels[guildId] = {
        global: '',
        shop: '',
        tickets: '',
        moderation: '',
        giveaways: '',
        commands: '',
      };
    }
    return this.data.logChannels[guildId];
  }
}

export const store = new StoreManager();
