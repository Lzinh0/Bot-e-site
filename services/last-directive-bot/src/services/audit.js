import { randomUUID } from "node:crypto";

export function createAuditService({ store, logger = console }) {
  async function record({
    guildId,
    type,
    actorId = null,
    targetId = null,
    channelId = null,
    details = {},
  }) {
    const event = {
      id: randomUUID(),
      guildId,
      source: "discord",
      type,
      actorId,
      targetId,
      channelId,
      details,
      createdAt: new Date().toISOString(),
    };

    await store.addAuditEvent(event);
    logger.info(`[audit] ${type} guild=${guildId} target=${targetId ?? "-"}`);
    return event;
  }

  return { record };
}
