import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";

const DEFAULT_GUILD_CONFIG = Object.freeze({
  channels: {
    welcome: null,
    farewell: null,
    logs: null,
    suggestions: null,
    reports: null,
    announcements: null,
    staff: null,
    rules: null,
  },
  categories: {
    tickets: null,
    reports: null,
    staff: null,
    events: null,
  },
  verificationRoleId: null,
  moderatorRoleIds: [],
  staffRoleIds: [],
  features: {
    welcome: true,
    farewell: true,
    roleLogs: true,
    messageMetadataLogs: true,
    suspiciousActivityAlerts: true,
    suggestions: true,
    reports: true,
    polls: true,
    announcements: true,
    staffNotifications: true,
    rules: true,
    verification: true,
  },
  lockSnapshots: {},
});

export function createStore({ dataDir = "./data", channelDefaults = {} } = {}) {
  const root = resolve(dataDir);
  let mutationQueue = Promise.resolve();

  const file = (name) => resolve(root, name);

  function mergeChannels(savedChannels = {}) {
    const channels = {
      ...DEFAULT_GUILD_CONFIG.channels,
      ...channelDefaults,
      ...savedChannels,
    };
    for (const [key, fallback] of Object.entries(channelDefaults)) {
      if (channels[key] == null && fallback) channels[key] = fallback;
    }
    return channels;
  }

  async function ensureDirectory() {
    await mkdir(root, { recursive: true, mode: 0o700 });
  }

  async function readJson(name, fallback) {
    await ensureDirectory();
    try {
      return JSON.parse(await readFile(file(name), "utf8"));
    } catch (error) {
      if (error?.code === "ENOENT") return structuredClone(fallback);
      throw new Error(`Could not read ${name}: ${error.message}`, { cause: error });
    }
  }

  async function writeJson(name, value) {
    await ensureDirectory();
    const destination = file(name);
    const temporary = `${destination}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, destination);
  }

  function mutateJson(name, fallback, update) {
    const operation = mutationQueue.then(async () => {
      const current = await readJson(name, fallback);
      const next = await update(current);
      await writeJson(name, next);
      return next;
    });
    mutationQueue = operation.catch(() => undefined);
    return operation;
  }

  async function getGuildConfig(guildId) {
    const all = await readJson("guild-config.json", {});
    const saved = all[guildId] ?? {};
    return {
      ...structuredClone(DEFAULT_GUILD_CONFIG),
      ...saved,
      channels: mergeChannels(saved.channels),
      categories: { ...DEFAULT_GUILD_CONFIG.categories, ...saved.categories },
      features: { ...DEFAULT_GUILD_CONFIG.features, ...saved.features },
      moderatorRoleIds: [...(saved.moderatorRoleIds ?? [])],
      staffRoleIds: [...(saved.staffRoleIds ?? [])],
      lockSnapshots: { ...(saved.lockSnapshots ?? {}) },
    };
  }

  async function updateGuildConfig(guildId, updater) {
    const all = await mutateJson("guild-config.json", {}, async (current) => {
      const existing = current[guildId] ?? {};
      const merged = {
        ...structuredClone(DEFAULT_GUILD_CONFIG),
        ...existing,
        channels: mergeChannels(existing.channels),
        categories: { ...DEFAULT_GUILD_CONFIG.categories, ...existing.categories },
        features: { ...DEFAULT_GUILD_CONFIG.features, ...existing.features },
        moderatorRoleIds: [...(existing.moderatorRoleIds ?? [])],
        staffRoleIds: [...(existing.staffRoleIds ?? [])],
        lockSnapshots: { ...(existing.lockSnapshots ?? {}) },
      };
      current[guildId] = await updater(merged);
      return current;
    });
    return all[guildId];
  }

  async function addWarning(warning) {
    await mutateJson("warnings.json", [], (warnings) => {
      warnings.push(warning);
      return warnings.slice(-5000);
    });
  }

  async function getWarnings(guildId, userId, limit = 10) {
    const warnings = await readJson("warnings.json", []);
    return warnings
      .filter((warning) => warning.guildId === guildId && warning.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async function addAuditEvent(event) {
    await mutateJson("audit-events.json", [], (events) => {
      events.push(event);
      return events.slice(-5000);
    });
  }

  async function getAuditEvents(guildId, userId, limit = 10) {
    const events = await readJson("audit-events.json", []);
    return events
      .filter((event) => event.guildId === guildId && (!userId || event.targetId === userId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async function hasCentralNotification(key) {
    const notifications = await readJson("central-notifications.json", {});
    return notifications[key] === true;
  }

  async function markCentralNotification(key) {
    await mutateJson("central-notifications.json", {}, async (notifications) => {
      notifications[key] = true;
      const keys = Object.keys(notifications);
      for (const oldKey of keys.slice(0, Math.max(0, keys.length - 5000))) delete notifications[oldKey];
      return notifications;
    });
  }

  return {
    root,
    ensureDirectory,
    getGuildConfig,
    updateGuildConfig,
    addWarning,
    getWarnings,
    addAuditEvent,
    getAuditEvents,
    hasCentralNotification,
    markCentralNotification,
  };
}
