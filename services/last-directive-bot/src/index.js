import http from 'http';

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Last Directive Bot esta online!');
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Servidor HTTP rodando na porta ${PORT}`);
});

import { Client, GatewayIntentBits } from "discord.js";
import { config, assertRequiredConfig } from "./config.js";
import { getCommandPayloads } from "./commands.js";
import { registerEvents } from "./events.js";
import { createAuditService } from "./services/audit.js";
import { createControlApi } from "./services/control-api.js";
import { createCentralNotifications } from "./services/central-notifications.js";
import { createPublishDueScheduler } from "./services/publish-due-scheduler.js";
import { createStore } from "./services/store.js";

const logger = console;
assertRequiredConfig();

const store = createStore({
  dataDir: config.dataDir,
  channelDefaults: {
    announcements: config.announcementsChannel,
    reports: config.moderationChannel,
  },
});
const controlApi = createControlApi({ logger });
const audit = createAuditService({ store, logger });
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
  ],
});

client.controlApi = controlApi;
const centralNotifications = createCentralNotifications({ client, store, controlApi, logger });
const publishDueScheduler = createPublishDueScheduler({
  controlApi,
  logger,
  dataDir: config.dataDir,
  pollCentral: () => centralNotifications.poll(),
});
registerEvents(client, { store, audit, logger });

client.once("clientReady", async (readyClient) => {
  publishDueScheduler.start();
  try {
    const payloads = getCommandPayloads();
    const manager = readyClient.application.commands;
    const guildId = config.guildId ?? undefined;
    const existing = await manager.fetch({
      ...(guildId ? { guildId } : {}),
      force: true,
    });
    const registered = [];
    for (const payload of payloads) {
      const current = existing.find((command) => command.name === payload.name);
      registered.push(
        current
          ? await manager.edit(current.id, payload, guildId)
          : await manager.create(payload, guildId),
      );
    }
    logger.info(
      `[discord] ${registered.length} grupos de comandos registrados ${
        config.guildId ? `no servidor ${config.guildId}` : "globalmente"
      }.`,
    );
  } catch (error) {
    logger.error(`[discord] não foi possível registrar comandos: ${error.message}`);
  }

  if (!controlApi.enabled) {
    logger.info("[central-api] integração de leitura desativada; configure CENTRAL_API_URL e CENTRAL_API_TOKEN.");
    return;
  }

  const overview = await controlApi.getOverview();
  if (!overview.reachable) {
    logger.warn(`[central-api] API configurada, mas indisponível: ${overview.error ?? "falha sem detalhes"}`);
    return;
  }
  logger.info(
    `[central-api] conectada; permissões informadas: ${
      overview.permissions.length ? overview.permissions.join(", ") : "não informadas"
    }; totais recebidos: ${Object.keys(overview.counts).length}.`,
  );
  if (overview.syncError) {
    logger.warn(`[central-api] não foi possível ler os totais: ${overview.syncError}`);
  }
});

client.on("error", (error) => logger.error(`[discord] ${error.message}`));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    logger.info(`[process] recebida ${signal}; encerrando o bot.`);
    publishDueScheduler.stop();
    client.destroy();
    process.exit(0);
  });
}

await store.ensureDirectory();
await client.login(config.token);
