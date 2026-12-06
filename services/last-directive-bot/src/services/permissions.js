import { PermissionFlagsBits } from "discord.js";

export class AuthorizationError extends Error {
  constructor(message) {
    super(message);
    this.name = "AuthorizationError";
  }
}

export function hasGuildAdmin(interaction) {
  return (
    interaction.user?.id === interaction.guild?.ownerId ||
    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) === true
  );
}

export function hasConfiguredRole(member, roleIds = []) {
  const roles = member?.roles;
  return roleIds.some(
    (roleId) => roles?.cache?.has(roleId) || (Array.isArray(roles) && roles.includes(roleId)),
  );
}

export function hasModeratorAccess(interaction, guildConfig) {
  return (
    hasGuildAdmin(interaction) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) === true ||
    hasConfiguredRole(interaction.member, guildConfig.moderatorRoleIds)
  );
}

export function requireModerator(interaction, guildConfig) {
  if (!hasModeratorAccess(interaction, guildConfig)) {
    throw new AuthorizationError("Você não tem um cargo autorizado para moderar.");
  }
}

export function requireGuildAdmin(interaction) {
  if (!hasGuildAdmin(interaction)) {
    throw new AuthorizationError("Somente o proprietário ou um administrador do servidor pode fazer isso.");
  }
}

export function requirePermissionOrModerator(interaction, permission, guildConfig, label) {
  const hasPermission =
    interaction.memberPermissions?.has(PermissionFlagsBits[permission]) === true;
  if (!hasPermission && !hasModeratorAccess(interaction, guildConfig)) {
    throw new AuthorizationError(`Você precisa da permissão ${label} ou de um cargo de moderação configurado.`);
  }
}

export async function requireBotChannelPermissions(guild, channel, label) {
  const botMember = guild.members.me ?? await guild.members.fetchMe();
  const permissions = channel.permissionsFor(botMember);
  const missing = [];
  if (!permissions?.has(PermissionFlagsBits.SendMessages)) missing.push("Send Messages");
  if (!permissions?.has(PermissionFlagsBits.EmbedLinks)) missing.push("Embed Links");
  if (missing.length) {
    throw new AuthorizationError(
      `O bot precisa das permissões ${missing.join(" e ")} no canal de ${label}.`,
    );
  }
}

export async function requireBotGuildPermission(guild, permission, label) {
  const botMember = guild.members.me ?? await guild.members.fetchMe();
  if (!botMember.permissions.has(permission)) {
    throw new AuthorizationError(`O bot precisa da permissão ${label} no servidor.`);
  }
}

export function assertTargetManageable(actor, target, guild) {
  if (!target) throw new AuthorizationError("Não encontrei esse membro no servidor.");
  if (target.id === guild.ownerId) {
    throw new AuthorizationError("O proprietário do servidor não pode ser moderado pelo bot.");
  }
  if (actor?.id && target.id === actor.id) {
    throw new AuthorizationError("Você não pode aplicar essa ação em si mesmo.");
  }
  if (!target.manageable) {
    throw new AuthorizationError("O cargo do alvo está acima ou no mesmo nível do cargo do bot.");
  }
  if (
    actor &&
    actor.id !== guild.ownerId &&
    actor.permissions?.has(PermissionFlagsBits.Administrator) !== true &&
    actor.roles?.highest?.comparePositionTo(target.roles.highest) <= 0
  ) {
    throw new AuthorizationError("O alvo tem um cargo igual ou superior ao seu.");
  }
}

const DURATION_PART = /(\d+)([smhdw])/gi;
const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
const MAX_TIMEOUT_MS = 28 * 86_400_000;

export function parseDuration(input) {
  const value = input?.replace(/\s+/g, "");
  if (!value || value.length > 50) {
    throw new AuthorizationError("Informe uma duração como `30m`, `2h` ou `7d`.");
  }

  let total = 0;
  let consumed = "";
  for (const match of value.matchAll(DURATION_PART)) {
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    if (!Number.isSafeInteger(amount) || amount < 1) {
      throw new AuthorizationError("A duração deve usar valores inteiros maiores que zero.");
    }
    total += amount * UNIT_MS[unit];
    consumed += match[0];
  }

  if (consumed.length !== value.length || total < 1000 || total > MAX_TIMEOUT_MS) {
    throw new AuthorizationError("A duração deve ser válida e não pode ultrapassar 28 dias.");
  }
  return total;
}

export function formatDuration(milliseconds) {
  const units = [
    ["d", 86_400_000],
    ["h", 3_600_000],
    ["m", 60_000],
    ["s", 1000],
  ];
  let remaining = milliseconds;
  const parts = [];
  for (const [suffix, size] of units) {
    const amount = Math.floor(remaining / size);
    if (amount) {
      parts.push(`${amount}${suffix}`);
      remaining -= amount * size;
    }
  }
  return parts.join(" ") || "0s";
}
