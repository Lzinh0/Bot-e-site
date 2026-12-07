import {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { randomUUID } from "node:crypto";
import {
  assertTargetManageable,
  formatDuration,
  hasConfiguredRole,
  parseDuration,
  requireGuildAdmin,
  requireBotChannelPermissions,
  requireBotGuildPermission,
  requirePermissionOrModerator,
} from "./services/permissions.js";

const commandDefinitions = [
  new SlashCommandBuilder()
    .setName("moderation")
    .setDescription("Ferramentas de moderação do servidor.")
    .addSubcommand((command) =>
      command
        .setName("ban")
        .setDescription("Bane um membro do servidor.")
        .addUserOption((option) => option.setName("membro").setDescription("Membro a banir.").setRequired(true))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo registrado.").setRequired(true).setMaxLength(500))
        .addIntegerOption((option) =>
          option
            .setName("dias")
            .setDescription("Dias de mensagens recentes a apagar, de 0 a 7.")
            .setMinValue(0)
            .setMaxValue(7),
        )
        .addStringOption((option) => option.setName("evidencia").setDescription("Link HTTPS da evidência.").setMaxLength(300))
        .addStringOption((option) => option.setName("case_id").setDescription("ID do caso na Central.").setMaxLength(64)),
    )
    .addSubcommand((command) =>
      command
        .setName("unban")
        .setDescription("Remove um banimento pelo ID do usuário.")
        .addStringOption((option) => option.setName("usuario_id").setDescription("ID numérico do usuário.").setRequired(true).setMinLength(17).setMaxLength(20))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo registrado.").setRequired(true).setMaxLength(500)),
    )
    .addSubcommand((command) =>
      command
        .setName("kick")
        .setDescription("Expulsa um membro do servidor.")
        .addUserOption((option) => option.setName("membro").setDescription("Membro a expulsar.").setRequired(true))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo registrado.").setRequired(true).setMaxLength(500))
        .addStringOption((option) => option.setName("evidencia").setDescription("Link HTTPS da evidência.").setMaxLength(300))
        .addStringOption((option) => option.setName("case_id").setDescription("ID do caso na Central.").setMaxLength(64)),
    )
    .addSubcommand((command) =>
      command
        .setName("timeout")
        .setDescription("Aplica um silenciamento temporário.")
        .addUserOption((option) => option.setName("membro").setDescription("Membro a silenciar.").setRequired(true))
        .addStringOption((option) => option.setName("duracao").setDescription("Minutos inteiros: 30m, 2h ou 7d.").setRequired(true).setMaxLength(50))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo registrado.").setRequired(true).setMaxLength(500))
        .addStringOption((option) => option.setName("evidencia").setDescription("Link HTTPS da evidência.").setMaxLength(300))
        .addStringOption((option) => option.setName("case_id").setDescription("ID do caso na Central.").setMaxLength(64)),
    )
    .addSubcommand((command) =>
      command
        .setName("untimeout")
        .setDescription("Retira o silenciamento de um membro.")
        .addUserOption((option) => option.setName("membro").setDescription("Membro a liberar.").setRequired(true))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo registrado.").setRequired(true).setMaxLength(500)),
    )
    .addSubcommand((command) =>
      command
        .setName("warn")
        .setDescription("Registra uma advertência para um membro.")
        .addUserOption((option) => option.setName("membro").setDescription("Membro advertido.").setRequired(true))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo registrado.").setRequired(true).setMaxLength(500))
        .addStringOption((option) => option.setName("evidencia").setDescription("Link HTTPS da evidência.").setMaxLength(300))
        .addStringOption((option) => option.setName("case_id").setDescription("ID do caso na Central.").setMaxLength(64)),
    )
    .addSubcommand((command) =>
      command
        .setName("warnings")
        .setDescription("Consulta as advertências recentes de um membro.")
        .addUserOption((option) => option.setName("membro").setDescription("Membro consultado.").setRequired(true)),
    )
    .addSubcommand((command) =>
      command
        .setName("history")
        .setDescription("Consulta as ações recentes de moderação.")
        .addUserOption((option) => option.setName("membro").setDescription("Filtra por membro.")),
    )
    .addSubcommand((command) =>
      command
        .setName("clear")
        .setDescription("Apaga de 1 a 100 mensagens recentes.")
        .addIntegerOption((option) => option.setName("quantidade").setDescription("Quantidade de mensagens.").setRequired(true).setMinValue(1).setMaxValue(100))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo registrado.").setMaxLength(500)),
    )
    .addSubcommand((command) =>
      command
        .setName("lock")
        .setDescription("Bloqueia mensagens no canal atual.")
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo registrado.").setMaxLength(500)),
    )
    .addSubcommand((command) =>
      command
        .setName("unlock")
        .setDescription("Restaura a permissão anterior do canal atual.")
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo registrado.").setMaxLength(500)),
    ),
  new SlashCommandBuilder()
    .setName("admin")
    .setDescription("Informações e configurações do bot.")
    .addSubcommand((command) => command.setName("server-info").setDescription("Mostra informações do servidor."))
    .addSubcommand((command) =>
      command
        .setName("member-info")
        .setDescription("Mostra informações públicas de um membro.")
        .addUserOption((option) => option.setName("membro").setDescription("Membro consultado.").setRequired(true)),
    )
    .addSubcommand((command) => command.setName("bot-status").setDescription("Mostra conexão e recursos do bot."))
    .addSubcommandGroup((group) =>
      group
        .setName("config")
        .setDescription("Configura canais, cargos e recursos.")
        .addSubcommand((command) =>
          command
            .setName("channel")
            .setDescription("Define um canal usado pelo bot.")
            .addStringOption((option) =>
              option
                .setName("funcao")
                .setDescription("Tipo de canal.")
                .setRequired(true)
                .addChoices(
                  { name: "Boas-vindas", value: "welcome" },
                  { name: "Despedidas", value: "farewell" },
                  { name: "Registros", value: "logs" },
                  { name: "Sugestões", value: "suggestions" },
                  { name: "Denúncias", value: "reports" },
                  { name: "Anúncios", value: "announcements" },
                  { name: "Equipe", value: "staff" },
                  { name: "Regras", value: "rules" },
                ),
            )
            .addChannelOption((option) =>
              option
                .setName("canal")
                .setDescription("Canal de texto ou vazio para remover.")
                .addChannelTypes(ChannelType.GuildText),
            ),
        )
        .addSubcommand((command) =>
          command
            .setName("category")
            .setDescription("Define uma categoria usada pelo bot.")
            .addStringOption((option) =>
              option
                .setName("funcao")
                .setDescription("Tipo de categoria.")
                .setRequired(true)
                .addChoices(
                  { name: "Tickets", value: "tickets" },
                  { name: "Denúncias", value: "reports" },
                  { name: "Equipe", value: "staff" },
                  { name: "Eventos", value: "events" },
                ),
            )
            .addChannelOption((option) =>
              option
                .setName("categoria")
                .setDescription("Categoria do servidor ou vazio para remover.")
                .addChannelTypes(ChannelType.GuildCategory),
            ),
        )
        .addSubcommand((command) =>
          command
            .setName("verification-role")
            .setDescription("Define o cargo concedido pelo comando de verificação.")
            .addRoleOption((option) =>
              option.setName("cargo").setDescription("Cargo de verificação ou vazio para remover."),
            ),
        )
        .addSubcommand((command) =>
          command
            .setName("moderator-role")
            .setDescription("Autoriza ou remove um cargo de moderação.")
            .addStringOption((option) =>
              option
                .setName("acao")
                .setDescription("Alteração a aplicar.")
                .setRequired(true)
                .addChoices(
                  { name: "Adicionar", value: "add" },
                  { name: "Remover", value: "remove" },
                ),
            )
            .addRoleOption((option) => option.setName("cargo").setDescription("Cargo de moderação.").setRequired(true)),
        )
        .addSubcommand((command) =>
          command
            .setName("staff-role")
            .setDescription("Adiciona ou remove um cargo listado como equipe.")
            .addStringOption((option) =>
              option
                .setName("acao")
                .setDescription("Alteração a aplicar.")
                .setRequired(true)
                .addChoices(
                  { name: "Adicionar", value: "add" },
                  { name: "Remover", value: "remove" },
                ),
            )
            .addRoleOption((option) => option.setName("cargo").setDescription("Cargo da equipe.").setRequired(true)),
        )
        .addSubcommand((command) =>
          command
            .setName("feature")
            .setDescription("Ativa ou desativa uma função automatizada.")
            .addStringOption((option) =>
              option
                .setName("funcao")
                .setDescription("Função automatizada.")
                .setRequired(true)
                .addChoices(
                  { name: "Boas-vindas", value: "welcome" },
                  { name: "Despedidas", value: "farewell" },
                  { name: "Registro de cargos", value: "roleLogs" },
                  { name: "Metadados de mensagens", value: "messageMetadataLogs" },
                  { name: "Alertas de atividade", value: "suspiciousActivityAlerts" },
                  { name: "Sugestões", value: "suggestions" },
                  { name: "Denúncias", value: "reports" },
                  { name: "Enquetes", value: "polls" },
                  { name: "Anúncios", value: "announcements" },
                  { name: "Avisos da equipe", value: "staffNotifications" },
                  { name: "Regras", value: "rules" },
                  { name: "Verificação", value: "verification" },
                ),
            )
            .addBooleanOption((option) => option.setName("ativa").setDescription("Ativa ou desativa.").setRequired(true)),
        ),
    )
    .addSubcommandGroup((group) =>
      group
        .setName("central")
        .setDescription("Consulta dados da Central de Controle.")
        .addSubcommand((command) =>
          command
            .setName("announcements")
            .setDescription("Consulta anúncios da Central.")
            .addStringOption((option) => option.setName("status").setDescription("Filtra pelo status.").setMaxLength(64))
            .addIntegerOption((option) => option.setName("limit").setDescription("Limite de registros.").setMinValue(1).setMaxValue(20))
            .addStringOption((option) => option.setName("id").setDescription("Filtra pelo ID.").setMaxLength(64)),
        )
        .addSubcommand((command) =>
          command
            .setName("cases")
            .setDescription("Consulta denúncias da Central.")
            .addStringOption((option) => option.setName("status").setDescription("Filtra pelo status.").setMaxLength(64))
            .addIntegerOption((option) => option.setName("limit").setDescription("Limite de registros.").setMinValue(1).setMaxValue(20)),
        )
        .addSubcommand((command) =>
          command
            .setName("punishments")
            .setDescription("Consulta punicoes da Central.")
            .addStringOption((option) => option.setName("discord_id").setDescription("ID Discord do membro.").setMinLength(17).setMaxLength(25))
            .addStringOption((option) => option.setName("target").setDescription("Nome exato registrado.").setMaxLength(90))
            .addStringOption((option) => option.setName("type").setDescription("Tipo da punicao.").addChoices(
              { name: "Advertencia", value: "advertencia" },
              { name: "Silenciamento", value: "mute" },
              { name: "Expulsao", value: "kick" },
              { name: "Banimento", value: "ban" },
            ))
            .addStringOption((option) => option.setName("status").setDescription("Status da punicao.").addChoices(
              { name: "Ativa", value: "ativo" },
              { name: "Expirada", value: "expirado" },
              { name: "Revogada", value: "revogado" },
              { name: "Cumprida", value: "cumprido" },
            ))
            .addIntegerOption((option) => option.setName("limit").setDescription("Quantidade de registros.").setMinValue(1).setMaxValue(50)),
        ),
    ),
  new SlashCommandBuilder()
    .setName("community")
    .setDescription("Ferramentas da comunidade.")
    .addSubcommand((command) =>
      command
        .setName("suggest")
        .setDescription("Envia uma sugestão para a equipe.")
        .addStringOption((option) => option.setName("titulo").setDescription("Título da sugestão.").setRequired(true).setMaxLength(120))
        .addStringOption((option) => option.setName("ideia").setDescription("Descreva a sugestão.").setRequired(true).setMaxLength(1500)),
    )
    .addSubcommand((command) =>
      command
        .setName("report")
        .setDescription("Envia uma denuncia privada para a equipe e para a Central.")
        .addUserOption((option) => option.setName("membro").setDescription("Membro denunciado.").setRequired(true))
        .addStringOption((option) => option.setName("motivo").setDescription("Resumo da denuncia.").setRequired(true).setMinLength(3).setMaxLength(160))
        .addStringOption((option) => option.setName("detalhes").setDescription("Descreva o que aconteceu.").setMaxLength(1500))
        .addStringOption((option) => option.setName("evidencia").setDescription("Link da evidencia.").setMaxLength(300))
        .addStringOption((option) => option.setName("gravidade").setDescription("Gravidade do caso.").addChoices(
          { name: "Baixa", value: "baixa" },
          { name: "Media", value: "media" },
          { name: "Alta", value: "alta" },
          { name: "Critica", value: "critica" },
        )),
    )
    .addSubcommand((command) =>
      command
        .setName("poll")
        .setDescription("Publica uma enquete com duas a quatro opções.")
        .addStringOption((option) => option.setName("pergunta").setDescription("Pergunta da enquete.").setRequired(true).setMaxLength(250))
        .addStringOption((option) => option.setName("opcao_1").setDescription("Primeira opção.").setRequired(true).setMaxLength(100))
        .addStringOption((option) => option.setName("opcao_2").setDescription("Segunda opção.").setRequired(true).setMaxLength(100))
        .addStringOption((option) => option.setName("opcao_3").setDescription("Terceira opção.").setMaxLength(100))
        .addStringOption((option) => option.setName("opcao_4").setDescription("Quarta opção.").setMaxLength(100)),
    )
    .addSubcommand((command) =>
      command
        .setName("announce")
        .setDescription("Cria um anúncio na Central; a Central cuida da publicação.")
        .addStringOption((option) => option.setName("titulo").setDescription("Título do anúncio.").setRequired(true).setMinLength(3).setMaxLength(140))
        .addStringOption((option) => option.setName("categoria").setDescription("Categoria do anúncio.").setRequired(true).setMaxLength(80).addChoices(
          { name: "Oficiais", value: "oficiais" },
          { name: "Atualizacoes", value: "atualizacoes" },
          { name: "Desenvolvimento", value: "desenvolvimento" },
          { name: "Gameplay", value: "gameplay" },
          { name: "Playtests", value: "playtests" },
          { name: "Eventos", value: "eventos" },
          { name: "Avisos", value: "avisos" },
        ))
        .addStringOption((option) => option.setName("mensagem").setDescription("Texto do anúncio.").setRequired(true).setMaxLength(1800))
        .addStringOption((option) =>
          option
            .setName("status")
            .setDescription("Status solicitado; omitir usa o padrão aprovado.")
            .addChoices(
              { name: "Rascunho", value: "rascunho" },
              { name: "Em revisão", value: "em_revisao" },
              { name: "Aprovado", value: "aprovado" },
            ),
        ),
    )
    .addSubcommand((command) =>
      command
        .setName("staff-notify")
        .setDescription("Envia uma notificação para os cargos de equipe configurados.")
        .addStringOption((option) => option.setName("mensagem").setDescription("Aviso interno.").setRequired(true).setMaxLength(1500)),
    )
    .addSubcommand((command) =>
      command
        .setName("rules")
        .setDescription("Publica as regras no canal configurado.")
        .addStringOption((option) => option.setName("texto").setDescription("Texto oficial das regras.").setRequired(true).setMaxLength(1800)),
    )
    .addSubcommand((command) => command.setName("verify").setDescription("Concede o cargo configurado de verificação."))
    .addSubcommand((command) => command.setName("team").setDescription("Lista membros dos cargos de equipe configurados.")),
];

export function getCommandPayloads() {
  return commandDefinitions.map((command) => command.toJSON());
}

function requiredText(value, label) {
  const cleaned = value?.trim();
  if (!cleaned) throw new Error(`${label} não pode ficar vazio.`);
  return cleaned;
}

function getReason(interaction) {
  return requiredText(interaction.options.getString("motivo"), "O motivo");
}

function buildSafeEmbed({ title, description, color = 0x334155 }) {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setTimestamp(new Date());
}

function safeApiValue(value) {
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return null;
  return String(value)
    .replace(/[\\`*_{}\[\]()#+\-.!|>~]/g, "\\$&")
    .slice(0, 80);
}

function formatCentralList(resource, payload) {
  const records = Array.isArray(payload?.[resource])
    ? payload[resource]
    : payload?.[resource.slice(0, -1)] && typeof payload[resource.slice(0, -1)] === "object"
      ? [payload[resource.slice(0, -1)]]
    : Array.isArray(payload)
      ? payload
      : null;
  if (!records) throw new Error(`A resposta da Central para ${resource} tem formato inesperado.`);
  const total = Number.isInteger(payload?.count) && payload.count >= 0 ? payload.count : records.length;
  if (!records.length) return `A Central não retornou registros para ${resource} (total: ${total}).`;

  const fieldsByResource = {
    announcements: [
      ["id", "ID"],
      ["status", "Status"],
      ["published_at", "Publicado"],
      ["discord_channel_id", "Canal Discord"],
    ],
    cases: [
      ["id", "ID"],
      ["status", "Status"],
    ],
    punishments: [
      ["id", "ID"],
      ["type", "Tipo"],
      ["status", "Status"],
      ["source", "Origem"],
      ["revoked_by", "Revogado por"],
      ["revoked_at", "Revogado em"],
      ["expires_at", "Expira em"],
    ],
  };
  const summaries = records.slice(0, 5).map((record, index) => {
    const fields = fieldsByResource[resource]
      .map(([key, label]) => {
        const value = safeApiValue(record?.[key]);
        return value === null ? null : `${label}: ${value}`;
      })
      .filter(Boolean);
    return `**${index + 1}.** ${fields.length ? fields.join(" · ") : "Registro sem campos de resumo conhecidos."}`;
  });
  return [
    `**${resource}: ${total} registro(s)**`,
    ...summaries,
    records.length > summaries.length ? "Lista limitada a 5 registros nesta resposta." : null,
  ].filter(Boolean).join("\n");
}

async function memberFor(interaction, optionName = "membro") {
  const user = interaction.options.getUser(optionName, true);
  return interaction.guild.members.fetch(user.id);
}

async function logModAction(audit, interaction, type, targetId, reason, details = {}) {
  await audit.record({
    guildId: interaction.guildId,
    type,
    actorId: interaction.user.id,
    targetId,
    channelId: interaction.channelId,
    details: { reason, ...details },
  });
}

async function tryLogModAction(audit, interaction, type, targetId, reason, details = {}) {
  try {
    await logModAction(audit, interaction, type, targetId, reason, details);
    return "";
  } catch {
    return " A ação foi aplicada, mas o histórico local não pôde ser salvo.";
  }
}

function makePunishmentPayload(interaction, target, type, reason, durationMinutes) {
  const payload = {
    target: target.user.tag,
    type,
    reason,
    moderator: interaction.user.tag,
    discord_id: target.id,
  };
  if (durationMinutes !== undefined) payload.duration_minutes = durationMinutes;
  const evidence = interaction.options.getString("evidencia")?.trim();
  if (evidence) payload.evidence = evidence;
  const caseId = interaction.options.getString("case_id")?.trim();
  if (caseId) payload.case_id = caseId;
  return payload;
}

async function prepareCentralPunishment(controlApi, payload) {
  if (!controlApi?.enabled) throw new Error("A integração com a Central de Controle não está disponível.");
  const validated = controlApi.validatePunishmentPayload(payload);
  await controlApi.assertScopes(["punishments:write"]);
  return validated;
}

async function saveCentralPunishment(controlApi, audit, interaction, target, payload) {
  let response = null;
  let syncError = null;
  try {
    response = await controlApi.createPunishment(payload);
  } catch (error) {
    syncError = error instanceof Error ? error.message : "Erro desconhecido";
  }
  try {
    await audit.record({
      guildId: interaction.guildId,
      type: syncError ? "central.punishment_record_failed" : "central.punishment_recorded",
      actorId: interaction.user.id,
      targetId: target.id,
      channelId: interaction.channelId,
      details: {
        punishmentId: response?.punishment?.id ?? null,
        punishmentType: payload.type,
        ...(syncError ? { error: syncError.slice(0, 250) } : {}),
      },
    });
  } catch {
    if (!syncError) return " A punição foi registrada na Central, mas não foi salva no histórico local.";
  }
  return syncError
    ? ` A ação foi aplicada no Discord, mas não foi registrada na Central (${syncError}). Não repita a punição.`
    : "";
}

async function syncCentralRevoke(controlApi, targetId, type, reason, responsible) {
  if (!controlApi?.enabled) return " A Central não está configurada; a reversão ficou somente no Discord e na auditoria local.";
  try {
    const result = await controlApi.revokeLatestActivePunishment({ discordId: targetId, type, reason, responsible });
    return result.found ? "" : " Não havia punição ativa correspondente na Central para revogar.";
  } catch (error) {
    return ` A reversão ocorreu no Discord, mas não foi sincronizada com a Central (${error.message}). Não repita a ação.`;
  }
}

function markExpectedPunishmentEvent(client, targetId, type, action) {
  client.expectedPunishmentEvents ??= new Map();
  const now = Date.now();
  for (const [key, expiresAt] of client.expectedPunishmentEvents) {
    if (expiresAt <= now) client.expectedPunishmentEvents.delete(key);
  }
  client.expectedPunishmentEvents.set(`${targetId}:${type}:${action}`, now + 30_000);
}

async function handleModeration(interaction, context) {
  const { store, audit, controlApi } = context;
  const guildConfig = await store.getGuildConfig(interaction.guildId);
  const action = interaction.options.getSubcommand();
  const actor = await interaction.guild.members.fetch(interaction.user.id);

  if (action === "ban") {
    requirePermissionOrModerator(interaction, "BanMembers", guildConfig, "Ban Members");
    await requireBotGuildPermission(interaction.guild, PermissionFlagsBits.BanMembers, "Ban Members");
    const target = await memberFor(interaction);
    assertTargetManageable(actor, target, interaction.guild);
    const reason = getReason(interaction);
    const centralPayload = makePunishmentPayload(interaction, target, "ban", reason);
    await prepareCentralPunishment(controlApi, centralPayload);
    const days = interaction.options.getInteger("dias") ?? 0;
    markExpectedPunishmentEvent(context.client, target.id, "ban", "add");
    await interaction.guild.members.ban(target, {
      deleteMessageSeconds: days * 86_400,
      reason: `${reason} | by ${interaction.user.id}`,
    });
    const auditWarning = await tryLogModAction(
      audit,
      interaction,
      "member.banned",
      target.id,
      reason,
      { deleteMessageDays: days },
    );
    const syncWarning = await saveCentralPunishment(controlApi, audit, interaction, target, centralPayload);
    return `${target.user.tag} foi banido.${auditWarning}${syncWarning}`;
  }

  if (action === "unban") {
    requirePermissionOrModerator(interaction, "BanMembers", guildConfig, "Ban Members");
    await requireBotGuildPermission(interaction.guild, PermissionFlagsBits.BanMembers, "Ban Members");
    const userId = interaction.options.getString("usuario_id", true);
    if (!/^\d{17,20}$/.test(userId)) throw new Error("O ID informado não parece ser um ID válido do Discord.");
    const reason = getReason(interaction);
    markExpectedPunishmentEvent(context.client, userId, "ban", "remove");
    const user = await interaction.guild.members.unban(userId, `${reason} | by ${interaction.user.id}`);
    const auditWarning = await tryLogModAction(audit, interaction, "member.unbanned", userId, reason);
    const centralWarning = await syncCentralRevoke(controlApi, userId, "ban", reason, interaction.user.tag);
    return `O banimento de ${user.tag} foi removido.${auditWarning}${centralWarning}`;
  }

  if (action === "kick") {
    requirePermissionOrModerator(interaction, "KickMembers", guildConfig, "Kick Members");
    await requireBotGuildPermission(interaction.guild, PermissionFlagsBits.KickMembers, "Kick Members");
    const target = await memberFor(interaction);
    assertTargetManageable(actor, target, interaction.guild);
    const reason = getReason(interaction);
    const centralPayload = makePunishmentPayload(interaction, target, "kick", reason);
    await prepareCentralPunishment(controlApi, centralPayload);
    markExpectedPunishmentEvent(context.client, target.id, "kick", "remove");
    await target.kick(`${reason} | by ${interaction.user.id}`);
    const auditWarning = await tryLogModAction(audit, interaction, "member.kicked", target.id, reason);
    const syncWarning = await saveCentralPunishment(controlApi, audit, interaction, target, centralPayload);
    return `${target.user.tag} foi expulso.${auditWarning}${syncWarning}`;
  }

  if (action === "timeout" || action === "untimeout") {
    requirePermissionOrModerator(interaction, "ModerateMembers", guildConfig, "Moderate Members");
    await requireBotGuildPermission(interaction.guild, PermissionFlagsBits.ModerateMembers, "Moderate Members");
    const target = await memberFor(interaction);
    assertTargetManageable(actor, target, interaction.guild);
    const reason = getReason(interaction);
    if (action === "timeout") {
      const milliseconds = parseDuration(interaction.options.getString("duracao", true));
      if (milliseconds % 60_000 !== 0) {
        throw new Error("A Central registra duração em minutos inteiros; use uma duração múltipla de 1 minuto.");
      }
      const centralPayload = makePunishmentPayload(interaction, target, "mute", reason, milliseconds / 60_000);
      await prepareCentralPunishment(controlApi, centralPayload);
      markExpectedPunishmentEvent(context.client, target.id, "mute", "add");
      await target.timeout(milliseconds, `${reason} | by ${interaction.user.id}`);
      const auditWarning = await tryLogModAction(audit, interaction, "member.timed_out", target.id, reason, {
        durationMs: milliseconds,
      });
      const syncWarning = await saveCentralPunishment(controlApi, audit, interaction, target, centralPayload);
      return `${target.user.tag} recebeu silenciamento por ${formatDuration(milliseconds)}.${auditWarning}${syncWarning}`;
    }
    const wasTimedOut = Boolean(target.communicationDisabledUntilTimestamp && target.communicationDisabledUntilTimestamp > Date.now());
    if (wasTimedOut) markExpectedPunishmentEvent(context.client, target.id, "mute", "remove");
    await target.timeout(null, `${reason} | by ${interaction.user.id}`);
    const auditWarning = await tryLogModAction(audit, interaction, "member.timeout_removed", target.id, reason);
    const centralWarning = wasTimedOut
      ? await syncCentralRevoke(controlApi, target.id, "mute", reason, interaction.user.tag)
      : " Não havia timeout ativo no Discord para sincronizar.";
    return `O silenciamento de ${target.user.tag} foi removido.${auditWarning}${centralWarning}`;
  }

  if (action === "warn") {
    requirePermissionOrModerator(interaction, "ModerateMembers", guildConfig, "Moderate Members");
    const target = await memberFor(interaction);
    assertTargetManageable(actor, target, interaction.guild);
    const reason = getReason(interaction);
    const centralPayload = makePunishmentPayload(interaction, target, "advertencia", reason);
    await prepareCentralPunishment(controlApi, centralPayload);
    const warning = {
      id: randomUUID(),
      guildId: interaction.guildId,
      userId: target.id,
      actorId: interaction.user.id,
      reason,
      createdAt: new Date().toISOString(),
    };
    await store.addWarning(warning);
    let dmWarning = "";
    try {
      await target.send({
        embeds: [buildSafeEmbed({ title: "Advertência do servidor", description: reason, color: 0xdc2626 })],
        allowedMentions: { parse: [] },
      });
    } catch {
      dmWarning = " Não foi possível enviar a advertência por mensagem privada.";
    }
    const auditWarning = await tryLogModAction(
      audit,
      interaction,
      "member.warned",
      target.id,
      reason,
      { warningId: warning.id },
    );
    const syncWarning = await saveCentralPunishment(controlApi, audit, interaction, target, centralPayload);
    return `Advertência registrada para ${target.user.tag}.${auditWarning}${syncWarning}${dmWarning}`;
  }

  if (action === "warnings") {
    requirePermissionOrModerator(interaction, "ModerateMembers", guildConfig, "Moderate Members");
    const target = interaction.options.getUser("membro", true);
    const warnings = await store.getWarnings(interaction.guildId, target.id, 10);
    if (!warnings.length) return `${target.tag} não tem advertências registradas.`;
    const lines = warnings.map(
      (warning, index) =>
        `**${index + 1}.** ${warning.reason.slice(0, 300)} — <@${warning.actorId}> — <t:${Math.floor(
          new Date(warning.createdAt).getTime() / 1000,
        )}:R>`,
    );
    await interaction.editReply({
      embeds: [buildSafeEmbed({ title: `Advertências de ${target.tag}`, description: lines.join("\n") })],
    });
    return null;
  }

  if (action === "history") {
    requirePermissionOrModerator(interaction, "ModerateMembers", guildConfig, "Moderate Members");
    const target = interaction.options.getUser("membro");
    const events = await store.getAuditEvents(interaction.guildId, target?.id, 10);
    if (!events.length) return "Não há ações recentes registradas para essa consulta.";
    const lines = events.map((event) => {
      const reason = event.details?.reason ? ` — ${event.details.reason.slice(0, 200)}` : "";
      return `• \`${event.type}\` — <t:${Math.floor(new Date(event.createdAt).getTime() / 1000)}:R>${
        event.targetId ? ` — <@${event.targetId}>` : ""
      }${reason}`;
    });
    await interaction.editReply({
      embeds: [buildSafeEmbed({ title: "Histórico de moderação", description: lines.join("\n") })],
    });
    return null;
  }

  if (action === "clear") {
    requirePermissionOrModerator(interaction, "ManageMessages", guildConfig, "Manage Messages");
    if (!interaction.channel?.isTextBased() || !("bulkDelete" in interaction.channel)) {
      throw new Error("Este comando só funciona em um canal de texto.");
    }
    const count = interaction.options.getInteger("quantidade", true);
    const reason = interaction.options.getString("motivo")?.trim() || "Limpeza solicitada pela moderação.";
    const deleted = await interaction.channel.bulkDelete(count, true);
    await logModAction(audit, interaction, "messages.bulk_deleted", null, reason, {
      requestedCount: count,
      deletedCount: deleted.size,
    });
    return `${deleted.size} mensagens apagadas. Mensagens com mais de 14 dias são ignoradas pelo Discord.`;
  }

  if (action === "lock" || action === "unlock") {
    requirePermissionOrModerator(interaction, "ManageChannels", guildConfig, "Manage Channels");
    const channel = interaction.channel;
    if (!channel?.isTextBased() || !("permissionOverwrites" in channel)) {
      throw new Error("Este comando só funciona em um canal de texto.");
    }
    const reason = interaction.options.getString("motivo")?.trim() || "Alteração solicitada pela moderação.";
    const currentConfig = await store.getGuildConfig(interaction.guildId);
    if (action === "lock") {
      if (Object.hasOwn(currentConfig.lockSnapshots, channel.id)) {
        throw new Error("Este canal já está bloqueado pelo bot.");
      }
      const everyoneOverwrite = channel.permissionOverwrites.cache.get(interaction.guild.roles.everyone.id);
      const previous = everyoneOverwrite?.deny.has(PermissionFlagsBits.SendMessages)
        ? false
        : everyoneOverwrite?.allow.has(PermissionFlagsBits.SendMessages)
          ? true
          : null;
      await channel.permissionOverwrites.edit(interaction.guild.roles.everyone, { SendMessages: false }, { reason });
      await store.updateGuildConfig(interaction.guildId, (value) => {
        value.lockSnapshots[channel.id] = previous;
        return value;
      });
      await logModAction(audit, interaction, "channel.locked", null, reason, { channelId: channel.id });
      return `#${channel.name} foi bloqueado.`;
    }
    if (!Object.hasOwn(currentConfig.lockSnapshots, channel.id)) {
      throw new Error("Não encontrei um estado anterior salvo para este canal.");
    }
    const previous = currentConfig.lockSnapshots[channel.id];
    await channel.permissionOverwrites.edit(
      interaction.guild.roles.everyone,
      { SendMessages: previous },
      { reason },
    );
    await store.updateGuildConfig(interaction.guildId, (value) => {
      delete value.lockSnapshots[channel.id];
      return value;
    });
    await logModAction(audit, interaction, "channel.unlocked", null, reason, { channelId: channel.id });
    return `A permissão anterior de #${channel.name} foi restaurada.`;
  }

  throw new Error("Subcomando de moderação desconhecido.");
}

async function handleAdmin(interaction, context) {
  const { client, store, controlApi, audit } = context;
  const group = interaction.options.getSubcommandGroup(false);
  const action = interaction.options.getSubcommand();
  const guild = interaction.guild;
  const guildConfig = await store.getGuildConfig(interaction.guildId);

  if (group === "central") {
    requireGuildAdmin(interaction);
    if (!controlApi?.enabled) throw new Error("Configure a Central de Controle antes de consultar os registros.");
    let resource;
    const filters = {};
    if (action === "announcements") {
      resource = "announcements";
      filters.status = interaction.options.getString("status") ?? undefined;
      filters.limit = interaction.options.getInteger("limit") ?? undefined;
      filters.id = interaction.options.getString("id") ?? undefined;
    } else if (action === "cases") {
      resource = "cases";
      filters.status = interaction.options.getString("status") ?? undefined;
      filters.limit = interaction.options.getInteger("limit") ?? undefined;
    } else if (action === "punishments") {
      resource = "punishments";
      filters.discord_id = interaction.options.getString("discord_id") ?? undefined;
      filters.target = interaction.options.getString("target") ?? undefined;
      filters.type = interaction.options.getString("type") ?? undefined;
      filters.status = interaction.options.getString("status") ?? undefined;
      filters.limit = interaction.options.getInteger("limit") ?? undefined;
    } else {
      throw new Error("Consulta da Central desconhecida.");
    }
    const result = await controlApi.list(resource, filters);
    await interaction.editReply({
      content: formatCentralList(resource, result),
      allowedMentions: { parse: [] },
    });
    return null;
  }

  if (group === "config") {
    requireGuildAdmin(interaction);
    if (action === "channel") {
      const key = interaction.options.getString("funcao", true);
      const channel = interaction.options.getChannel("canal");
      await store.updateGuildConfig(interaction.guildId, (value) => {
        value.channels[key] = channel?.id ?? null;
        return value;
      });
      await audit.record({
        guildId: interaction.guildId,
        type: "guild.configuration_changed",
        actorId: interaction.user.id,
        channelId: channel?.id ?? interaction.channelId,
        details: { key: `channels.${key}`, value: channel?.id ?? null },
      });
      return channel ? `Canal ${key} definido como #${channel.name}.` : `Canal ${key} removido.`;
    }

    if (action === "category") {
      const key = interaction.options.getString("funcao", true);
      const category = interaction.options.getChannel("categoria");
      await store.updateGuildConfig(interaction.guildId, (value) => {
        value.categories[key] = category?.id ?? null;
        return value;
      });
      await audit.record({
        guildId: interaction.guildId,
        type: "guild.configuration_changed",
        actorId: interaction.user.id,
        channelId: category?.id ?? interaction.channelId,
        details: { key: `categories.${key}`, value: category?.id ?? null },
      });
      return category ? `Categoria ${key} definida como ${category.name}.` : `Categoria ${key} removida.`;
    }

    if (action === "verification-role") {
      const role = interaction.options.getRole("cargo");
      await store.updateGuildConfig(interaction.guildId, (value) => {
        value.verificationRoleId = role?.id ?? null;
        return value;
      });
      await audit.record({
        guildId: interaction.guildId,
        type: "guild.configuration_changed",
        actorId: interaction.user.id,
        details: { key: "verificationRoleId", roleId: role?.id ?? null },
      });
      return role ? `Cargo de verificação definido como @${role.name}.` : "Cargo de verificação removido.";
    }

    if (action === "moderator-role" || action === "staff-role") {
      const role = interaction.options.getRole("cargo", true);
      const operation = interaction.options.getString("acao", true);
      const listKey = action === "moderator-role" ? "moderatorRoleIds" : "staffRoleIds";
      await store.updateGuildConfig(interaction.guildId, (value) => {
        const ids = new Set(value[listKey]);
        if (operation === "add") ids.add(role.id);
        else ids.delete(role.id);
        value[listKey] = [...ids];
        return value;
      });
      await audit.record({
        guildId: interaction.guildId,
        type: "guild.configuration_changed",
        actorId: interaction.user.id,
        details: { key: listKey, roleId: role.id, action: operation },
      });
      return operation === "add"
        ? `O cargo @${role.name} foi adicionado à lista ${action === "moderator-role" ? "de moderação" : "da equipe"}.`
        : `O cargo @${role.name} foi removido da lista.`;
    }

    if (action === "feature") {
      const key = interaction.options.getString("funcao", true);
      const enabled = interaction.options.getBoolean("ativa", true);
      await store.updateGuildConfig(interaction.guildId, (value) => {
        value.features[key] = enabled;
        return value;
      });
      await audit.record({
        guildId: interaction.guildId,
        type: "guild.configuration_changed",
        actorId: interaction.user.id,
        details: { key: `features.${key}`, value: enabled },
      });
      return `A função ${key} foi ${enabled ? "ativada" : "desativada"}.`;
    }
  }

  if (action === "server-info") {
    const owner = await guild.fetchOwner();
    return [
      `**Servidor:** ${guild.name}`,
      `**ID:** ${guild.id}`,
      `**Proprietário:** ${owner.user.tag}`,
      `**Membros:** ${guild.memberCount}`,
      `**Canais:** ${guild.channels.cache.size}`,
      `**Cargos:** ${guild.roles.cache.size}`,
      `**Criado:** <t:${Math.floor(guild.createdTimestamp / 1000)}:D>`,
    ].join("\n");
  }

  if (action === "member-info") {
    const user = interaction.options.getUser("membro", true);
    const member = await guild.members.fetch(user.id).catch(() => null);
    if (!member) throw new Error("Esse usuário não é membro deste servidor.");
    const roles = member.roles.cache
      .filter((role) => role.id !== guild.id)
      .sort((a, b) => b.position - a.position)
      .map((role) => role.name)
      .slice(0, 15);
    return [
      `**Usuário:** ${member.user.tag}`,
      `**ID:** ${member.id}`,
      `**Conta criada:** <t:${Math.floor(member.user.createdTimestamp / 1000)}:D>`,
      `**Entrou no servidor:** ${member.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:D>` : "desconhecido"}`,
      `**Cargos:** ${roles.length ? roles.map((name) => `\`${name}\``).join(", ") : "nenhum"}`,
    ].join("\n");
  }

  if (action === "bot-status") {
    const centralApi = await controlApi.getOverview();
    const status = {
      online: client.isReady(),
      guilds: client.guilds.cache.size,
      guildMemberCount: guild.memberCount,
      uptimeSeconds: Math.floor((client.uptime ?? 0) / 1000),
      centralApi,
    };
    const apiState = !status.centralApi.configured
      ? "não configurada"
      : status.centralApi.reachable
        ? status.centralApi.syncError
          ? "conectada; leitura de totais indisponível"
          : "conectada"
        : status.centralApi.error?.includes("HTTP 401")
          ? "credenciais ou endereço rejeitados (401)"
        : "sem resposta";
    const apiDetails = [
      `**Central de Controle:** ${apiState}`,
      status.centralApi.permissions.length
        ? `**Permissões da API:** ${status.centralApi.permissions.join(", ")}`
        : null,
      Object.keys(status.centralApi.counts).length
        ? `**Totais sincronizados:** ${Object.entries(status.centralApi.counts)
            .map(([key, count]) => `${key}: ${count}`)
            .join(" · ")}`
        : null,
    ].filter(Boolean);
    await interaction.editReply({
      embeds: [
        buildSafeEmbed({
          title: "Status do bot",
          description: [
            `**Conexão Discord:** ${status.online ? "online" : "desconectado"}`,
            `**Servidores:** ${status.guilds}`,
            `**Membros neste servidor:** ${status.guildMemberCount}`,
            `**Tempo ativo:** ${formatDuration(status.uptimeSeconds * 1000)}`,
            ...apiDetails,
          ].join("\n"),
        }),
      ],
    });
    return null;
  }

  throw new Error("Subcomando administrativo desconhecido.");
}

async function handleCommunity(interaction, context) {
  const { store, audit, controlApi } = context;
  const guildConfig = await store.getGuildConfig(interaction.guildId);
  const action = interaction.options.getSubcommand();

  if (action === "suggest") {
    if (!guildConfig.channels.suggestions) throw new Error("Configure o canal de sugestões com `/admin config channel`.");
    if (guildConfig.features.suggestions === false) throw new Error("O sistema de sugestões está desativado.");
    const title = requiredText(interaction.options.getString("titulo", true), "O título");
    const body = requiredText(interaction.options.getString("ideia", true), "A sugestão");
    const channel = await interaction.guild.channels.fetch(guildConfig.channels.suggestions);
    if (!channel?.isTextBased()) throw new Error("O canal de sugestões configurado não está disponível.");
    const message = await channel.send({
      embeds: [buildSafeEmbed({ title: `Sugestão: ${title}`, description: body, color: 0x2563eb }).setFooter({ text: `Enviada por ${interaction.user.tag}` })],
      allowedMentions: { parse: [] },
    });
    await message.react("👍");
    await message.react("👎");
    await audit.record({
      guildId: interaction.guildId,
      type: "community.suggestion_created",
      actorId: interaction.user.id,
      channelId: channel.id,
      details: { messageId: message.id },
    });
    return "Sua sugestão foi enviada à equipe.";
  }

  if (action === "report") {
    if (!guildConfig.channels.reports) throw new Error("Configure o canal de denúncias com `/admin config channel`.");
    if (guildConfig.features.reports === false) throw new Error("O sistema de denúncias está desativado.");
    const target = interaction.options.getUser("membro", true);
    const reason = requiredText(interaction.options.getString("motivo", true), "O motivo");
    const details = interaction.options.getString("detalhes")?.trim() || "";
    const evidence = interaction.options.getString("evidencia")?.trim() || "";
    const severity = interaction.options.getString("gravidade") ?? "media";
    const channel = await interaction.guild.channels.fetch(guildConfig.channels.reports);
    if (!channel?.isTextBased()) throw new Error("O canal de denúncias configurado não está disponível.");
    await requireBotChannelPermissions(interaction.guild, channel, "moderação");
    if (
      channel.permissionsFor(interaction.guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)
    ) {
      throw new Error("O canal de denúncias precisa ser privado para @everyone antes de receber relatos.");
    }
    let centralCase = null;
    let centralError = null;
    if (controlApi?.enabled) {
      try {
        const created = await controlApi.createCase({
          target: target.tag,
          reason,
          reporter: interaction.user.tag,
          ...(details ? { details } : {}),
          ...(evidence ? { evidence } : {}),
          severity,
        });
        centralCase = created.case;
      } catch (error) {
        centralError = error.message;
      }
    } else {
      centralError = "integração não configurada";
    }
    let message;
    try {
      message = await channel.send({
        embeds: [buildSafeEmbed({
          title: "Nova denuncia",
          description: "**Denunciado:** <@" + target.id + "> (`" + target.id + "`)\n**Motivo:** " + reason + (details ? "\n**Relato:** " + details : "") + (evidence ? "\n**Evidencia:** " + evidence : "") + "\n**Gravidade:** " + severity + (centralCase?.id ? "\n**Caso Central:** " + safeApiValue(centralCase.id) : ""),
          color: 0xdc2626,
        }).setFooter({ text: "Enviada por " + interaction.user.tag + " (" + interaction.user.id + ")" })],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      if (!centralCase?.id) throw error;
      await audit.record({
        guildId: interaction.guildId,
        type: "community.report_created",
        actorId: interaction.user.id,
        targetId: target.id,
        details: { centralCaseId: centralCase.id, severity, discordChannelDeliveryFailed: true },
      });
      return "Denuncia registrada na Central (caso " + safeApiValue(centralCase.id) + "), mas nao consegui publica-la no canal de moderacao.";
    }
    await audit.record({
      guildId: interaction.guildId,
      type: "community.report_created",
      actorId: interaction.user.id,
      targetId: target.id,
      channelId: channel.id,
      details: { messageId: message.id, centralCaseId: centralCase?.id ?? null, severity },
    });
    if (centralCase?.id) {
      await store.markCentralNotification(`${interaction.guildId}:cases:${centralCase.id}`);
    }
    return centralError
      ? `Sua denúncia foi enviada à equipe no Discord, mas não foi registrada na Central (${centralError}).`
      : `Sua denúncia foi enviada à equipe e registrada na Central (caso ${safeApiValue(centralCase.id)}).`;
  }

  if (action === "poll") {
    if (guildConfig.features.polls === false) throw new Error("O sistema de enquetes está desativado.");
    if (!interaction.channel?.isTextBased()) throw new Error("Este comando só funciona em um canal de texto.");
    const question = requiredText(interaction.options.getString("pergunta", true), "A pergunta");
    const choices = [1, 2, 3, 4]
      .map((number) => interaction.options.getString(`opcao_${number}`))
      .filter(Boolean)
      .map((choice) => choice.trim());
    if (new Set(choices.map((choice) => choice.toLocaleLowerCase())).size !== choices.length) {
      throw new Error("As opções da enquete precisam ser diferentes.");
    }
    const reactions = ["1️⃣", "2️⃣", "3️⃣", "4️⃣"];
    const message = await interaction.channel.send({
      embeds: [
        buildSafeEmbed({
          title: question,
          description: choices.map((choice, index) => `${reactions[index]} ${choice}`).join("\n\n"),
          color: 0x7c3aed,
        }).setFooter({ text: `Enquete de ${interaction.user.tag}` }),
      ],
      allowedMentions: { parse: [] },
    });
    for (let index = 0; index < choices.length; index += 1) await message.react(reactions[index]);
    await audit.record({
      guildId: interaction.guildId,
      type: "community.poll_created",
      actorId: interaction.user.id,
      channelId: message.channelId,
      details: { messageId: message.id, optionCount: choices.length },
    });
    return "Enquete publicada.";
  }

  if (action === "announce") {
    requireGuildAdmin(interaction);
    if (guildConfig.features.announcements === false) throw new Error("O sistema de anúncios está desativado.");
    const title = requiredText(interaction.options.getString("titulo", true), "O título");
    const category = requiredText(interaction.options.getString("categoria", true), "A categoria");
    const body = requiredText(interaction.options.getString("mensagem", true), "A mensagem");
    const requestedStatus = interaction.options.getString("status") ?? undefined;
    const channelId = guildConfig.channels.announcements;
    if (channelId) {
      const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
      if (!channel?.isTextBased()) throw new Error("O canal de anúncios configurado não está disponível.");
      await requireBotChannelPermissions(interaction.guild, channel, "anúncios");
    }
    if (!controlApi?.enabled) throw new Error("A integração com a Central de Controle não está disponível.");
    const response = await controlApi.createAnnouncement({
      title,
      category,
      body,
      ...(channelId ? { channel: channelId } : {}),
      ...(requestedStatus ? { status: requestedStatus } : {}),
      responsible: interaction.user.tag,
    });
    const announcement = response.announcement;
    await audit.record({
      guildId: interaction.guildId,
      type: "community.announcement_created",
      actorId: interaction.user.id,
      channelId: announcement.discord_channel_id ?? channelId ?? interaction.channelId,
      details: {
        announcementId: announcement.id ?? null,
        status: announcement.status ?? requestedStatus ?? "aprovado",
        published: response.published === true,
      },
    });
    if (response.published === true) return "Anúncio criado e publicado pela Central de Controle.";
    if (response.publish_error) {
      return "Anúncio salvo na Central, mas não foi publicado. Verifique o canal configurado no painel.";
    }
    return `Anúncio enviado à Central com status ${safeApiValue(announcement.status ?? requestedStatus ?? "aprovado")}.`;
  }

  if (action === "staff-notify") {
    requirePermissionOrModerator(interaction, "ModerateMembers", guildConfig, "Moderate Members");
    if (guildConfig.features.staffNotifications === false) throw new Error("Os avisos da equipe estão desativados.");
    if (!guildConfig.channels.staff) throw new Error("Configure o canal da equipe com `/admin config channel`.");
    const body = requiredText(interaction.options.getString("mensagem", true), "A mensagem");
    const channel = await interaction.guild.channels.fetch(guildConfig.channels.staff);
    if (!channel?.isTextBased()) throw new Error("O canal da equipe configurado não está disponível.");
    const mentions = guildConfig.staffRoleIds.map((roleId) => `<@&${roleId}>`).join(" ");
    await channel.send({
      content: [mentions, body].filter(Boolean).join("\n"),
      allowedMentions: { roles: guildConfig.staffRoleIds, parse: [] },
    });
    await audit.record({
      guildId: interaction.guildId,
      type: "staff.notification_sent",
      actorId: interaction.user.id,
      channelId: channel.id,
      details: { roleCount: guildConfig.staffRoleIds.length },
    });
    return "Notificação enviada à equipe.";
  }

  if (action === "team") {
    if (!guildConfig.staffRoleIds.length) return "Nenhum cargo da equipe foi configurado.";
    const members = await interaction.guild.members.fetch();
    const staff = members
      .filter((member) => hasConfiguredRole(member, guildConfig.staffRoleIds))
      .map((member) => member.user.tag)
      .sort((a, b) => a.localeCompare(b))
      .slice(0, 30);
    const total = members.filter((member) => hasConfiguredRole(member, guildConfig.staffRoleIds)).size;
    return staff.length
      ? `**Equipe (${total} membros):**\n${staff.map((name) => `• ${name}`).join("\n")}${total > staff.length ? "\n… lista limitada a 30 membros." : ""}`
      : "Nenhum membro foi encontrado nos cargos configurados.";
  }

  if (action === "rules") {
    requireGuildAdmin(interaction);
    if (guildConfig.features.rules === false) throw new Error("A publicação de regras está desativada.");
    if (!guildConfig.channels.rules) throw new Error("Configure o canal de regras com `/admin config channel`.");
    const text = requiredText(interaction.options.getString("texto", true), "O texto das regras");
    const channel = await interaction.guild.channels.fetch(guildConfig.channels.rules);
    if (!channel?.isTextBased()) throw new Error("O canal de regras configurado não está disponível.");
    const message = await channel.send({
      embeds: [buildSafeEmbed({ title: "Regras do servidor", description: text, color: 0x2563eb })],
      allowedMentions: { parse: [] },
    });
    await audit.record({
      guildId: interaction.guildId,
      type: "community.rules_published",
      actorId: interaction.user.id,
      channelId: channel.id,
      details: { messageId: message.id },
    });
    return "Regras publicadas.";
  }

  if (action === "verify") {
    if (guildConfig.features.verification === false) throw new Error("A verificação está desativada.");
    if (!guildConfig.verificationRoleId) throw new Error("O cargo de verificação ainda não foi configurado.");
    const role = await interaction.guild.roles.fetch(guildConfig.verificationRoleId).catch(() => null);
    if (!role) throw new Error("O cargo de verificação não existe mais.");
    const botMember = await interaction.guild.members.fetchMe();
    if (!role.editable || !botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      throw new Error("O cargo de verificação precisa ficar abaixo do cargo do bot, e o bot precisa de Manage Roles.");
    }
    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (member.roles.cache.has(role.id)) return "Sua conta já está verificada.";
    await member.roles.add(role, "Verificação pelo comando /community verify.");
    await audit.record({
      guildId: interaction.guildId,
      type: "member.verified",
      actorId: interaction.user.id,
      targetId: interaction.user.id,
      details: { roleId: role.id },
    });
    return "Verificação concluída.";
  }

  throw new Error("Subcomando da comunidade desconhecido.");
}

export async function handleChatCommand(interaction, context) {
  if (!interaction.inGuild()) throw new Error("Este comando só pode ser usado dentro de um servidor.");
  let response;
  if (interaction.commandName === "moderation") {
    response = await handleModeration(interaction, context);
  } else if (interaction.commandName === "admin") {
    response = await handleAdmin(interaction, context);
  } else if (interaction.commandName === "community") {
    response = await handleCommunity(interaction, context);
  } else {
    throw new Error("Comando desconhecido.");
  }

  if (response) await interaction.editReply({ content: response });
}
