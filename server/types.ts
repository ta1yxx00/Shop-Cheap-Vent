export type PresenceStatus = 'online' | 'idle' | 'dnd' | 'invisible';

export type ActivityTypeName =
  | 'Playing'
  | 'Watching'
  | 'Listening'
  | 'Streaming'
  | 'Competing';

export interface PresenceConfig {
  status: PresenceStatus;
  activityType: ActivityTypeName;
  activityText: string;
}

export interface ShopItem {
  id: string;
  name: string;
  category: string;
  price: string;
  stock: string;
  description: string;
  emoji: string;
  available: boolean;
}

export interface ShopConfig {
  title: string;
  description: string;
  color: string;
  footer: string;
  bannerUrl: string;
  paymentMethods: string[];
  paRoleIds: string[];
  vouchChannelId: string;
  items: ShopItem[];
}

export interface TicketCategoryConfig {
  id: string;
  label: string;
  emoji: string;
  description: string;
  discordCategoryName: string;
  discordCategoryIds: Record<string, string>; // guildId -> categoryChannelId
}

export interface TicketPanelConfig {
  title: string;
  description: string;
  color: string;
  footer: string;
  staffRoleIds: string[];
  counter: number;
}

export interface ActiveTicket {
  channelId: string;
  guildId: string;
  userId: string;
  userTag: string;
  categoryId: string;
  categoryLabel: string;
  claimedById: string | null;
  claimedByTag: string | null;
  createdAt: number;
  ticketNumber: number;
}

export interface GiveawayRecord {
  id: string;
  messageId: string;
  channelId: string;
  guildId: string;
  prize: string;
  winnerCount: number;
  endsAt: number;
  createdAt: number;
  ended: boolean;
  paused: boolean;
  remainingMsWhenPaused?: number;
  hostId: string;
  hostTag: string;
  participants: string[];
  winners: string[];
}

export interface WarningRecord {
  id: string;
  guildId: string;
  userId: string;
  userTag: string;
  moderatorId: string;
  moderatorTag: string;
  reason: string;
  createdAt: number;
}

export type LogCategory =
  | 'shop'
  | 'tickets'
  | 'moderation'
  | 'giveaways'
  | 'commands'
  | 'system';

export interface LogEntry {
  id: string;
  timestamp: number;
  category: LogCategory;
  action: string;
  actorTag: string;
  actorId: string;
  guildId: string;
  guildName: string;
  details: string;
  color: string;
}

export interface LogChannelsConfig {
  global: string;
  shop: string;
  tickets: string;
  moderation: string;
  giveaways: string;
  commands: string;
}

export interface BotStoreData {
  prefix: string;
  presence: PresenceConfig;
  shop: ShopConfig;
  ticketCategories: TicketCategoryConfig[];
  ticketPanel: TicketPanelConfig;
  activeTickets: ActiveTicket[];
  giveaways: GiveawayRecord[];
  warnings: WarningRecord[];
  logs: LogEntry[];
  logChannels: Record<string, LogChannelsConfig>; // guildId -> log channels
}

export interface GuildSummary {
  id: string;
  name: string;
  memberCount: number;
  iconUrl: string | null;
  textChannels: { id: string; name: string; parentName: string | null }[];
  categories: { id: string; name: string }[];
  roles: { id: string; name: string; color: string }[];
}

export interface BotRuntimeStatus {
  connected: boolean;
  connecting: boolean;
  hasToken: boolean;
  maskedToken: string;
  username: string | null;
  discriminator: string | null;
  tag: string | null;
  botId: string | null;
  avatarUrl: string | null;
  createdAt: string | null;
  ping: number;
  connectedAt: number | null;
  uptimeMs: number;
  guildCount: number;
  channelCount: number;
  reconnectAttempts: number;
  lastError: string | null;
  guilds: GuildSummary[];
  authEnabled: boolean;
  adminClaimed: boolean;
  envTokenConfigured: boolean;
}
