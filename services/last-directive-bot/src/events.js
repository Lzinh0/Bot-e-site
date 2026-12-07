import { AuditLogEvent, EmbedBuilder } from "discord.js";

function safeErrorText(error) {
  return error instanceof Error ? error.message : "Erro desconhecido";
}

function consumeExpectedPunishmentEvent(client, targetId, type, action) {
  const key = `${targetId}:${type}:${action}`;
  const expiresAt = client.expectedPunishmentEvents?.get(key);
  if (!expiresAt) return false;
  client.expectedPunishmentEvents.delete(key);
  return expiresAt > Date.now();
}

async function findRecentAuditEntry(guild, type, targetId) {
  try {
    const logs = await guild.fetchAuditLogs({ type, limit: 10 });
    return logs.entries.find((entry) =>
      entry.targetId === targetId && Date.now() - entry.createdTimestamp < 30_000,
    ) ?? null;
  } catch {
    return null;
  }
}

async function recordExternalPunishment(client, guild, target, type, fallbackReason, durationMinutes) {
  if (!client.controlApi?.enabled) return;
  const entry = await findRecentAuditEntry(
    guild,
    type === "ban" ? AuditLogEvent.MemberBanAdd : type === "kick" ? AuditLogEvent.MemberKick : AuditLogEvent.MemberUpdate,
    target.id,
  );
  const payload = {
    target: target.tag ?? target.username ?? target.id,
    type: type === "timeout" ? "mute" : type,
    reason: entry?.reason?.slice(0, 500) || fallbackReason,
    moderator: entry?.executor?.tag || "Equipe do Discord",
    discord_id: target.id,
    ...(durationMinutes ? { duration_minutes: durationMinutes } : {}),
  };
  let recentRecords = null;
  try {
    recentRecords = await client.controlApi.list("punishments", {
      discord_id: target.id,
      type: payload.type,
      limit: 50,
    });
  } catch {
    // Read scope is useful for duplicate protection but is not required to write the punishment.
  }
  const alreadyRecorded = (recentRecords?.punishments ?? []).some((record) => {
    if (record?.discord_id !== target.id || record?.type !== payload.type) return false;
    const createdAt = Date.parse(record.created_date);
    return Number.isFinite(createdAt) && Date.now() - createdAt >= 0 && Date.now() - createdAt < 60_000;
  });
  if (alreadyRecorded) return;
  await client.controlApi.createPunishment(payload);
}

export function registerEvents(client, { store, audit, logger = console }) {
  const messageBursts = new Map();

  async function run(label, work) {
    try {
      await work();
    } catch (error) {
      logger.error(`[event:${label}] ${safeErrorText(error)}`);
    }
  }

  client.once("clientReady", (readyClient) => {
    logger.info(
      `[discord] conectado como ${readyClient.user.tag}, applicationId=${readyClient.application.id} (${readyClient.guilds.cache.size} servidores)`,
    );
  });

  client.on("guildCreate", (guild) =>
    run("guildCreate", () =>
      audit.record({
        guildId: guild.id,
        type: "bot.joined_guild",
        details: { guildName: guild.name },
      }),
    ),
  );

  client.on("guildDelete", (guild) =>
    run("guildDelete", () =>
      audit.record({
        guildId: guild.id,
        type: "bot.left_guild",
        details: { guildName: guild.name },
      }),
    ),
  );

  client.on("guildMemberAdd", (member) =>
    run("guildMemberAdd", async () => {
      const guildConfig = await store.getGuildConfig(member.guild.id);
      if (guildConfig.features.welcome && guildConfig.channels.welcome) {
        const channel = await member.guild.channels.fetch(guildConfig.channels.welcome);
        if (channel?.isTextBased()) {
          await channel.send({
            content: `Bem-vindo(a), <@${member.id}>!`,
            allowedMentions: { users: [member.id], parse: [] },
          });
        }
      }
      await audit.record({
        guildId: member.guild.id,
        type: "member.joined",
        targetId: member.id,
        details: { accountCreatedAt: member.user.createdAt.toISOString() },
      });
    }),
  );

  client.on("guildMemberRemove", (member) =>
    run("guildMemberRemove", async () => {
      const guildConfig = await store.getGuildConfig(member.guild.id);
      if (guildConfig.features.farewell && guildConfig.channels.farewell) {
        const channel = await member.guild.channels.fetch(guildConfig.channels.farewell);
        if (channel?.isTextBased()) {
          await channel.send({
            content: `${member.user.tag} saiu do servidor.`,
            allowedMentions: { parse: [] },
          });
        }
      }
      await audit.record({
        guildId: member.guild.id,
        type: "member.left",
        targetId: member.id,
      });
      if (consumeExpectedPunishmentEvent(client, member.id, "kick", "remove")) return;
      const kickEntry = await findRecentAuditEntry(member.guild, AuditLogEvent.MemberKick, member.id);
      if (kickEntry) {
        await recordExternalPunishment(
          client,
          member.guild,
          member.user,
          "kick",
          "Expulsão aplicada diretamente no Discord.",
        );
      }
    }),
  );

  client.on("guildMemberUpdate", (oldMember, newMember) =>
    run("guildMemberUpdate", async () => {
      const oldRoles = new Set(oldMember.roles.cache.keys());
      const newRoles = new Set(newMember.roles.cache.keys());
      const added = [...newRoles].filter((roleId) => !oldRoles.has(roleId));
      const removed = [...oldRoles].filter((roleId) => !newRoles.has(roleId));
      if (!added.length && !removed.length) return;
      const guildConfig = await store.getGuildConfig(newMember.guild.id);
      if (!guildConfig.features.roleLogs) return;
      await audit.record({
        guildId: newMember.guild.id,
        type: "member.roles_changed",
        targetId: newMember.id,
        details: { addedRoleIds: added, removedRoleIds: removed },
      });
    }),
  );

  client.on("guildBanAdd", (ban) =>
    run("guildBanAdd", async () => {
      await audit.record({
        guildId: ban.guild.id,
        type: "member.banned",
        targetId: ban.user.id,
        details: { source: "discord_gateway" },
      });
      if (consumeExpectedPunishmentEvent(client, ban.user.id, "ban", "add")) return;
      await recordExternalPunishment(client, ban.guild, ban.user, "ban", "Banimento aplicado diretamente no Discord.");
    }),
  );

  client.on("guildBanRemove", (ban) =>
    run("guildBanRemove", async () => {
      await audit.record({
        guildId: ban.guild.id,
        type: "member.unbanned",
        targetId: ban.user.id,
        details: { source: "discord_gateway" },
      });
      if (consumeExpectedPunishmentEvent(client, ban.user.id, "ban", "remove")) return;
      if (client.controlApi?.enabled) {
        await client.controlApi.revokeLatestActivePunishment({
          discordId: ban.user.id,
          type: "ban",
          reason: "Banimento removido diretamente no Discord.",
          responsible: "Equipe do Discord",
        });
      }
    }),
  );

  client.on("guildMemberUpdate", (oldMember, newMember) =>
    run("guildMemberTimeout", async () => {
      const oldUntil = oldMember.communicationDisabledUntilTimestamp ?? 0;
      const newUntil = newMember.communicationDisabledUntilTimestamp ?? 0;
      const now = Date.now();
      const hadActiveTimeout = oldUntil > now;
      const hasActiveTimeout = newUntil > now;
      if (!hadActiveTimeout && hasActiveTimeout) {
        await audit.record({
          guildId: newMember.guild.id,
          type: "member.timed_out_external",
          targetId: newMember.id,
          details: { until: new Date(newUntil).toISOString() },
        });
        if (consumeExpectedPunishmentEvent(client, newMember.id, "mute", "add")) return;
        const minutes = Math.max(1, Math.ceil((newUntil - now) / 60_000));
        await recordExternalPunishment(client, newMember.guild, newMember.user, "timeout", "Silenciamento aplicado diretamente no Discord.", minutes);
        return;
      }
      if (hadActiveTimeout && !hasActiveTimeout) {
        await audit.record({
          guildId: newMember.guild.id,
          type: "member.timeout_removed_external",
          targetId: newMember.id,
        });
        if (consumeExpectedPunishmentEvent(client, newMember.id, "mute", "remove")) return;
        if (oldUntil > now && client.controlApi?.enabled) {
          await client.controlApi.revokeLatestActivePunishment({
            discordId: newMember.id,
            type: "mute",
            reason: "Silenciamento removido diretamente no Discord.",
            responsible: "Equipe do Discord",
          });
        }
      }
    }),
  );

  client.on("messageDelete", (message) =>
    run("messageDelete", async () => {
      if (!message.guildId || message.author?.bot) return;
      const guildConfig = await store.getGuildConfig(message.guildId);
      if (!guildConfig.features.messageMetadataLogs) return;
      await audit.record({
        guildId: message.guildId,
        type: "message.deleted",
        actorId: null,
        targetId: message.author?.id ?? null,
        channelId: message.channelId,
        details: {
          messageId: message.id,
          authorId: message.author?.id ?? null,
          cachedContentLength: message.content ? message.content.length : null,
        },
      });
    }),
  );

  client.on("messageUpdate", (oldMessage, newMessage) =>
    run("messageUpdate", async () => {
      if (!newMessage.guildId || newMessage.author?.bot) return;
      const guildConfig = await store.getGuildConfig(newMessage.guildId);
      if (!guildConfig.features.messageMetadataLogs) return;
      await audit.record({
        guildId: newMessage.guildId,
        type: "message.edited",
        targetId: newMessage.author?.id ?? null,
        channelId: newMessage.channelId,
        details: {
          messageId: newMessage.id,
          authorId: newMessage.author?.id ?? null,
          cachedBeforeLength: oldMessage.content ? oldMessage.content.length : null,
          cachedAfterLength: newMessage.content ? newMessage.content.length : null,
        },
      });
    }),
  );

  client.on("messageCreate", (message) =>
    run("messageCreate", async () => {
      if (!message.guildId || message.author.bot) return;
      const guildConfig = await store.getGuildConfig(message.guildId);
      if (!guildConfig.features.suspiciousActivityAlerts || !guildConfig.channels.logs) return;

      const now = Date.now();
      const key = `${message.guildId}:${message.author.id}`;
      const recent = (messageBursts.get(key) ?? []).filter((timestamp) => now - timestamp < 8000);
      recent.push(now);
      messageBursts.set(key, recent);
      if (recent.length !== 12) return;

      const channel = await message.guild.channels.fetch(guildConfig.channels.logs);
      if (!channel?.isTextBased()) return;
      await channel.send({
        embeds: [
          new EmbedBuilder()
            .setColor(0xf59e0b)
            .setTitle("Alerta de atividade")
            .setDescription(
              `<@${message.author.id}> enviou pelo menos 12 mensagens em 8 segundos em <#${message.channelId}>. Revise manualmente antes de agir.`,
            )
            .setTimestamp(new Date()),
        ],
        allowedMentions: { parse: [] },
      });
      await audit.record({
        guildId: message.guildId,
        type: "activity.message_burst",
        targetId: message.author.id,
        channelId: message.channelId,
        details: { count: recent.length, windowSeconds: 8 },
      });
    }),
  );

  client.on("interactionCreate", (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    void run("interactionCreate", async () => {
      await interaction.deferReply({ ephemeral: true });
      try {
        await contextCommand(interaction);
      } catch (error) {
        logger.warn(`[command:${interaction.commandName}] ${safeErrorText(error)}`);
        if (interaction.guildId) {
          await audit.record({
            guildId: interaction.guildId,
            type: "bot.command_failed",
            actorId: interaction.user.id,
            channelId: interaction.channelId,
            details: {
              commandName: interaction.commandName,
              error: safeErrorText(error).slice(0, 300),
            },
          }).catch((auditError) => logger.error(`[command:audit] ${safeErrorText(auditError)}`));
        }
        await interaction.editReply({ content: safeErrorText(error) });
      }
    });
  });

  async function contextCommand(interaction) {
    const { handleChatCommand } = await import("./commands.js");
    await handleChatCommand(interaction, { store, audit, controlApi: client.controlApi, client });
  }
}
