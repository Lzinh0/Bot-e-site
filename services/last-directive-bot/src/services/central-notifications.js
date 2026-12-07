import { EmbedBuilder, PermissionFlagsBits } from "discord.js";

function safeLabel(value, fallback, max = 120) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : fallback;
}

export function createCentralNotifications({ client, store, controlApi, logger = console }) {
  async function notifyResource(resource, status, records) {
    if (!Array.isArray(records) || !records.length) return;
    for (const guild of client.guilds.cache.values()) {
      try {
        const guildConfig = await store.getGuildConfig(guild.id);
        const channelId = guildConfig.channels.reports;
        if (!channelId) continue;
        const channel = await guild.channels.fetch(channelId).catch(() => null);
        if (!channel?.isTextBased()) continue;
        if (channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) {
          logger.warn(`[central-notifications] refusing to post private Central records to a public channel in guild ${guild.id}.`);
          continue;
        }
        const botMember = guild.members.me ?? await guild.members.fetchMe();
        const permissions = channel.permissionsFor(botMember);
        if (!permissions?.has(PermissionFlagsBits.SendMessages) || !permissions?.has(PermissionFlagsBits.EmbedLinks)) {
          logger.warn(`[central-notifications] missing send/embed permission in guild ${guild.id}.`);
          continue;
        }
        for (const record of records) {
          if (typeof record?.id !== "string" || !record.id) continue;
          const key = `${guild.id}:${resource}:${record.id}`;
          if (await store.hasCentralNotification(key)) continue;
          const title = resource === "cases"
            ? "Nova denúncia na Central"
            : "Anúncio aguardando revisão";
          const summary = resource === "cases"
            ? `Caso **${safeLabel(record.id, "sem ID", 64)}** sobre **${safeLabel(record.target, "membro não informado")}** está pendente.`
            : `O anúncio **${safeLabel(record.title, "sem título")}** está aguardando revisão. ID: ${safeLabel(record.id, "sem ID", 64)}.`;
          await channel.send({
            embeds: [new EmbedBuilder().setColor(resource === "cases" ? 0xdc2626 : 0xf59e0b).setTitle(title).setDescription(summary).setTimestamp(new Date())],
            allowedMentions: { parse: [] },
          });
          await store.markCentralNotification(key);
        }
      } catch (error) {
        logger.warn(`[central-notifications] ${resource} notification failed in guild ${guild.id}: ${error.message}`);
      }
    }
  }

  async function poll() {
    if (!controlApi?.enabled) return;
    const results = await Promise.allSettled([
      controlApi.list("cases", { status: "pendente", limit: 50 }),
      controlApi.list("announcements", { status: "em_revisao", limit: 50 }),
    ]);
    if (results[0].status === "fulfilled") {
      await notifyResource("cases", "pendente", results[0].value?.cases);
    } else {
      logger.warn(`[central-notifications] cases poll failed: ${results[0].reason?.message ?? "unknown error"}`);
    }
    if (results[1].status === "fulfilled") {
      await notifyResource("announcements", "em_revisao", results[1].value?.announcements);
    } else {
      logger.warn(`[central-notifications] announcements poll failed: ${results[1].reason?.message ?? "unknown error"}`);
    }
  }

  return { poll };
}
