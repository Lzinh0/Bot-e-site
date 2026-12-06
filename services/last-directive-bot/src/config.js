const apiUrlValue = process.env.CENTRAL_API_URL?.trim();
let controlApiUrl = null;

if (apiUrlValue) {
  let parsed;
  try {
    parsed = new URL(apiUrlValue);
  } catch {
    throw new Error("CENTRAL_API_URL must be a valid absolute URL.");
  }

  const isLocal =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "::1";
  if (parsed.protocol !== "https:" && !isLocal) {
    throw new Error("CENTRAL_API_URL must use HTTPS outside local development.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("CENTRAL_API_URL must not contain credentials, a query, or a fragment.");
  }
  if (!parsed.pathname.replace(/\/$/, "").endsWith("/api/bot")) {
    throw new Error("CENTRAL_API_URL must end with /api/bot.");
  }
  controlApiUrl = parsed.toString().replace(/\/$/, "");
}

const tokenValue = process.env.CENTRAL_API_TOKEN?.trim() || "";
const controlApiToken = tokenValue.replace(/^Bearer\s+/i, "").trim() || null;
if (controlApiUrl && !controlApiToken) {
  throw new Error("CENTRAL_API_TOKEN is required when CENTRAL_API_URL is configured.");
}

export const config = Object.freeze({
  token: process.env.DISCORD_TOKEN?.trim() || process.env.DISCORD_BOT_TOKEN?.trim() || "",
  guildId: process.env.DISCORD_GUILD_ID?.trim() || null,
  announcementsChannel: process.env.ANNOUNCEMENTS_CHANNEL?.trim() || null,
  moderationChannel: process.env.MODERATION_CHANNEL?.trim() || null,
  controlApiUrl,
  controlApiToken,
  dataDir: process.env.BOT_DATA_DIR?.trim() || "./data",
});

export function assertRequiredConfig() {
  if (!config.token) {
    throw new Error(
      "DISCORD_TOKEN (or legacy DISCORD_BOT_TOKEN) is missing. Add the bot token through Replit Secrets.",
    );
  }
  if (!config.controlApiUrl) {
    throw new Error("CENTRAL_API_URL is required and must end with /api/bot.");
  }
  if (!config.controlApiToken) {
    throw new Error("CENTRAL_API_TOKEN is required. Add it through Replit Secrets.");
  }
}
