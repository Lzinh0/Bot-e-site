import { EmbedBuilder } from "discord.js";

function safeErrorText(error) {
  return error instanceof Error ? error.message : "Erro desconhecido";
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
    run("guildBanAdd", () =>
      audit.record({
        guildId: ban.guild.id,
        type: "member.banned",
        targetId: ban.user.id,
        details: { source: "discord_gateway" },
      }),
    ),
  );

  client.on("guildBanRemove", (ban) =>
    run("guildBanRemove", () =>
      audit.record({
        guildId: ban.guild.id,
        type: "member.unbanned",
        targetId: ban.user.id,
        details: { source: "discord_gateway" },
      }),
    ),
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
