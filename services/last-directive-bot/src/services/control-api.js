import { config } from "../config.js";

const REQUEST_TIMEOUT_MS = 8000;
const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 90;
const API_ROUTES = Object.freeze({
  ping: ["GET"],
  announcements: ["GET", "POST"],
  cases: ["GET", "POST"],
  punishments: ["GET", "POST"],
  "punishments/revoke": ["POST"],
  sync: ["GET"],
  "publish-due": ["POST"],
});
const LIST_FILTERS = Object.freeze({
  announcements: new Set(["status", "limit", "id"]),
  cases: new Set(["status", "limit"]),
  punishments: new Set(["target", "discord_id", "type", "status", "limit"]),
});
const ANNOUNCEMENT_STATUSES = new Set(["rascunho", "em_revisao", "aprovado", "arquivado"]);
const ANNOUNCEMENT_WRITE_STATUSES = new Set(["rascunho", "em_revisao", "aprovado"]);
const CASE_STATUSES = new Set(["pendente", "em_analise", "resolvida", "rejeitada"]);
const PUNISHMENT_TYPES = new Set(["advertencia", "mute", "kick", "ban"]);
const PUNISHMENT_STATUSES = new Set(["ativo", "expirado", "revogado", "cumprido"]);
const ANNOUNCEMENT_CATEGORIES = new Set([
  "oficiais", "atualizacoes", "desenvolvimento", "gameplay", "playtests", "eventos", "avisos",
]);
const CASE_SEVERITIES = new Set(["baixa", "media", "alta", "critica"]);

function summarizeShape(value, depth = 0) {
  if (Array.isArray(value)) {
    return {
      type: "array",
      length: value.length,
      sample: value.length && depth < 3 ? summarizeShape(value[0], depth + 1) : undefined,
    };
  }
  if (value === null) return { type: "null" };
  if (typeof value !== "object") return { type: typeof value };
  return {
    type: "object",
    fields: Object.fromEntries(
      Object.entries(value)
        .slice(0, 40)
        .map(([key, child]) => [key, summarizeShape(child, depth + 1)]),
    ),
  };
}

function extractPermissions(ping) {
  if (!ping || typeof ping !== "object") return [];
  const candidates = [
    ping.permissions,
    ping.scopes,
    ping.capabilities,
    ping.token?.scopes,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.filter((item) => typeof item === "string").slice(0, 50);
    }
  }
  return [];
}

function extractSyncCounts(value, path = [], counts = {}) {
  if (!value || typeof value !== "object") return counts;
  for (const [key, child] of Object.entries(value)) {
    const nextPath = [...path, key];
    const label = nextPath.join(".");
    const isResourceCount = /case|denunc|announcement|an[uú]ncio|punishment|puni[cç][aã]o/i.test(label);
    if (isResourceCount && Number.isInteger(child) && child >= 0) {
      counts[label] = child;
    } else if (child && typeof child === "object") {
      extractSyncCounts(child, nextPath, counts);
    }
  }
  return counts;
}

function requireText(value, field) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Central API field "${field}" is required.`);
  }
  return value.trim();
}

function optionalText(value, field, maxLength) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > maxLength) {
    throw new Error(`Central API field "${field}" must be a string of at most ${maxLength} characters.`);
  }
  return value.trim();
}

function optionalHttpsUrl(value, field, maxLength) {
  const url = optionalText(value, field, maxLength);
  if (url === undefined) return undefined;
  try {
    if (new URL(url).protocol === "https:") return url;
  } catch {
    // Report the same field validation error for malformed and non-HTTPS URLs.
  }
  throw new Error(`Central API field "${field}" must be an HTTPS URL of at most ${maxLength} characters.`);
}

function validateKeys(payload, allowedKeys, route) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`The ${route} request must be a JSON object.`);
  }
  const unknown = Object.keys(payload).find((key) => !allowedKeys.has(key));
  if (unknown) throw new Error(`Unsupported ${route} field "${unknown}".`);
}

function assertBodySize(body) {
  if (Buffer.byteLength(JSON.stringify(body), "utf8") > 32 * 1024) {
    throw new Error("Central API request body exceeds 32 KB.");
  }
}

function normalizePunishmentPayload(payload) {
  const allowedKeys = new Set([
    "target",
    "type",
    "reason",
    "moderator",
    "discord_id",
    "duration_minutes",
    "evidence",
    "case_id",
  ]);
  validateKeys(payload, allowedKeys, "punishments");
  const body = {
    target: requireText(payload.target, "target"),
    type: requireText(payload.type, "type"),
    reason: requireText(payload.reason, "reason"),
    moderator: requireText(payload.moderator, "moderator"),
  };
  if (!PUNISHMENT_TYPES.has(body.type)) {
    throw new Error('Central API field "type" must be advertencia, mute, kick, or ban.');
  }
  if (payload.discord_id !== undefined) {
    const discordId = requireText(payload.discord_id, "discord_id");
    if (!/^\d{17,25}$/.test(discordId)) throw new Error('Central API field "discord_id" must be a Discord user ID.');
    body.discord_id = discordId;
  }
  if (payload.duration_minutes !== undefined && payload.duration_minutes !== null) {
    const duration = Number(payload.duration_minutes);
    if (!Number.isInteger(duration) || duration < 1 || duration > 5_256_000) {
      throw new Error('Central API field "duration_minutes" must be an integer from 1 to 5256000.');
    }
    body.duration_minutes = duration;
  }
  if (payload.duration_minutes === null) body.duration_minutes = null;
  if (payload.evidence !== undefined && payload.evidence !== "") body.evidence = optionalHttpsUrl(payload.evidence, "evidence", 300);
  if (payload.case_id !== undefined && payload.case_id !== "") body.case_id = optionalText(payload.case_id, "case_id", 64);
  assertBodySize(body);
  return body;
}

function getApiErrorCode(value) {
  const code = value?.error?.code;
  return typeof code === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(code) ? code : null;
}

export function createControlApi({
  logger = console,
  apiConfig = config,
  fetchImpl = fetch,
  now = Date.now,
} = {}) {
  let lastWarningAt = 0;
  const requestTimes = [];
  let cachedScopes = null;
  const enabled = Boolean(apiConfig.controlApiUrl && apiConfig.controlApiToken);

  function warnOnceInAWhile(message, error) {
    if (Date.now() - lastWarningAt < 60_000) return;
    lastWarningAt = Date.now();
    logger.warn(`[central-api] ${message}${error ? ` (${error.message})` : ""}`);
  }

  async function request(route, { method = "GET", params, body, retry = false } = {}) {
    if (!enabled) throw new Error("Central API is not configured.");
    if (!Object.hasOwn(API_ROUTES, route) || !API_ROUTES[route].includes(method)) {
      throw new Error("This route and method are not in the supported Central API contract.");
    }

    const timestamp = now();
    while (requestTimes.length && requestTimes[0] <= timestamp - RATE_WINDOW_MS) {
      requestTimes.shift();
    }
    if (requestTimes.length >= MAX_REQUESTS_PER_WINDOW) {
      throw new Error("Central API rate limit reached; retry after the current minute.");
    }
    requestTimes.push(timestamp);

    const base = `${apiConfig.controlApiUrl.replace(/\/$/, "")}/`;
    const url = new URL(route, base);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null && value !== "") {
          url.searchParams.set(key, String(value));
        }
      }
    }

    let response;
    let attempt = 0;
    while (true) {
      try {
        response = await fetchImpl(url, {
          method,
          headers: {
            Authorization: `Bearer ${apiConfig.controlApiToken}`,
            Accept: "application/json",
            ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        if (!retry || attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)));
        attempt += 1;
        continue;
      }
      if (response.status !== 429 || !retry || attempt >= 2) break;
      const retryAfter = Number(response.headers.get("retry-after"));
      const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 10_000)
        : 500 * (2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      attempt += 1;
    }

    if (!response.ok) {
      let errorCode = null;
      try {
        errorCode = getApiErrorCode(JSON.parse(await response.text()));
      } catch {
        // Do not expose arbitrary error bodies in logs or Discord replies.
      }
      throw new Error(
        `Central API returned HTTP ${response.status}${errorCode ? ` (${errorCode})` : ""} for ${route}.`,
      );
    }
    if (response.status === 204) return null;
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async function getOverview() {
    if (!enabled) return { configured: false, reachable: false, permissions: [], counts: {} };
    const [pingResult, syncResult] = await Promise.allSettled([
      request("ping"),
      request("sync"),
    ]);
    const ping = pingResult.status === "fulfilled" ? pingResult.value : null;
    const sync = syncResult.status === "fulfilled" ? syncResult.value : null;
    if (ping) cachedScopes = extractPermissions(ping);
    const error = pingResult.status === "rejected" ? pingResult.reason.message : null;
    const syncError = syncResult.status === "rejected" ? syncResult.reason.message : null;
    if (error || syncError) {
      warnOnceInAWhile(
        "The Central API health check or sync read failed.",
        new Error([error, syncError].filter(Boolean).join("; ")),
      );
    }
    return {
      configured: true,
      reachable: pingResult.status === "fulfilled",
      permissions: extractPermissions(ping),
      counts: extractSyncCounts(sync),
      error,
      syncError,
    };
  }

  async function inspectReadRoutes() {
    if (!enabled) throw new Error("Set CENTRAL_API_URL and CENTRAL_API_TOKEN before inspecting the API.");
    const routes = [
      ["ping", {}],
      ["sync", {}],
      ["announcements", { limit: 1 }],
      ["cases", { limit: 1 }],
      ["punishments", {}],
    ];
    const results = [];
    for (const [route, params] of routes) {
      try {
        const response = await request(route, { params });
        results.push({ route, status: "ok", shape: summarizeShape(response) });
      } catch (error) {
        results.push({ route, status: "error", error: error.message });
      }
    }
    return results;
  }

  async function list(resource, filters = {}) {
    const allowedFilters = LIST_FILTERS[resource];
    if (!allowedFilters) throw new Error("Unsupported list resource.");
    const unknownFilters = Object.keys(filters).filter((key) => !allowedFilters.has(key));
    if (unknownFilters.length) {
      throw new Error(`Unsupported ${resource} filter: ${unknownFilters[0]}.`);
    }
    const params = {};
    for (const key of ["status", "id", "target", "type"]) {
      if (filters[key]) {
        const value = String(filters[key]);
        const maxLength = key === "target" ? 90 : 64;
        if (value.length > maxLength) throw new Error(`Central API ${key} filter exceeds ${maxLength} characters.`);
        params[key] = value;
      }
    }
    if (filters.discord_id) {
      const discordId = String(filters.discord_id);
      if (!/^\d{17,25}$/.test(discordId)) throw new Error("Central API discord_id filter must be a Discord user ID.");
      params.discord_id = discordId;
    }
    if (filters.type && !PUNISHMENT_TYPES.has(String(filters.type))) throw new Error("Unsupported punishment type filter.");
    if (filters.status && resource === "cases" && !CASE_STATUSES.has(String(filters.status))) throw new Error("Unsupported case status filter.");
    if (filters.status && resource === "punishments" && !PUNISHMENT_STATUSES.has(String(filters.status))) throw new Error("Unsupported punishment status filter.");
    if (filters.status && resource === "announcements" && !ANNOUNCEMENT_STATUSES.has(String(filters.status))) throw new Error("Unsupported announcement status filter.");
    if (filters.limit !== undefined) {
      const limit = Number(filters.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw new Error("Central API list limit must be between 1 and 50.");
      }
      params.limit = limit;
    }
    return request(resource, { params });
  }

  async function publishDue() {
    await assertScopes(["announcements:publish"]);
    const result = await request("publish-due", { method: "POST", retry: true });
    if (result?.ok === false) {
      throw new Error(`Central API rejected publish-due${getApiErrorCode(result) ? ` (${getApiErrorCode(result)})` : ""}.`);
    }
    return result;
  }

  async function assertScopes(requiredScopes) {
    if (cachedScopes === null) {
      const ping = await request("ping");
      cachedScopes = extractPermissions(ping);
    }
    const missing = requiredScopes.filter((scope) => !cachedScopes.includes(scope));
    if (missing.length) throw new Error(`Central API token is missing scope(s): ${missing.join(", ")}.`);
  }

  async function createAnnouncement(payload) {
    const allowedKeys = new Set(["title", "category", "body", "channel", "status", "responsible"]);
    validateKeys(payload, allowedKeys, "announcements");
    const title = requireText(payload.title, "title");
    const category = requireText(payload.category, "category");
    const announcementText = requireText(payload.body, "body");
    if (title.length < 3 || title.length > 140) throw new Error('Central API field "title" must contain 3 to 140 characters.');
    if (!ANNOUNCEMENT_CATEGORIES.has(category)) throw new Error('Central API field "category" is not supported.');
    if (announcementText.length > 4000) throw new Error('Central API field "body" exceeds 4000 characters.');
    const body = { title, category, body: announcementText };
    if (payload.channel !== undefined) {
      body.channel = optionalText(payload.channel, "channel", 90);
    }
    if (payload.status !== undefined) {
      const status = requireText(payload.status, "status");
      if (!ANNOUNCEMENT_WRITE_STATUSES.has(status)) throw new Error('Central API field "status" is not supported.');
      body.status = status;
    }
    if (payload.responsible !== undefined) body.responsible = optionalText(payload.responsible, "responsible", 90);
    assertBodySize(body);
    await assertScopes([
      "announcements:write",
      ...((body.status ?? "aprovado") === "aprovado" ? ["announcements:publish"] : []),
    ]);
    const result = await request("announcements", { method: "POST", body });
    if (result?.ok === false) {
      const code = getApiErrorCode(result);
      throw new Error(`Central API rejected announcements${code ? ` (${code})` : ""}.`);
    }
    if (!result || typeof result !== "object" || result.ok !== true || !result.announcement) {
      throw new Error("Central API returned an unexpected announcement response.");
    }
    return result;
  }

  async function createPunishment(payload) {
    const body = normalizePunishmentPayload(payload);
    for (const [field, min, max] of [["target", 2, 90], ["reason", 3, 500], ["moderator", 2, 90]]) {
      if (body[field].length < min || body[field].length > max) {
        throw new Error(`Central API field "${field}" must contain ${min} to ${max} characters.`);
      }
    }
    await assertScopes(["punishments:write"]);
    const result = await request("punishments", { method: "POST", body });
    if (result?.ok === false) {
      const code = getApiErrorCode(result);
      throw new Error(`Central API rejected punishments${code ? ` (${code})` : ""}.`);
    }
    if (!result || typeof result !== "object" || result.ok !== true || !result.punishment) {
      throw new Error("Central API returned an unexpected punishment response.");
    }
    return result;
  }

  async function createCase(payload) {
    const allowedKeys = new Set(["target", "reason", "reporter", "details", "evidence", "severity"]);
    validateKeys(payload, allowedKeys, "cases");
    const target = requireText(payload.target, "target");
    const reason = requireText(payload.reason, "reason");
    if (target.length < 2 || target.length > 90) throw new Error('Central API field "target" must contain 2 to 90 characters.');
    if (reason.length < 3 || reason.length > 160) throw new Error('Central API field "reason" must contain 3 to 160 characters.');
    const body = { target, reason };
    const reporter = optionalText(payload.reporter, "reporter", 90);
    const details = optionalText(payload.details, "details", 2000);
    const evidence = optionalHttpsUrl(payload.evidence, "evidence", 300);
    const severity = payload.severity === undefined ? undefined : requireText(payload.severity, "severity");
    if (reporter !== undefined) body.reporter = reporter;
    if (details !== undefined) body.details = details;
    if (evidence !== undefined) body.evidence = evidence;
    if (severity !== undefined) {
      if (!CASE_SEVERITIES.has(severity)) throw new Error('Central API field "severity" is not supported.');
      body.severity = severity;
    }
    assertBodySize(body);
    await assertScopes(["cases:write"]);
    const result = await request("cases", { method: "POST", body });
    if (!result || typeof result !== "object" || result.ok !== true || !result.case) {
      throw new Error(`Central API returned an unexpected case response${getApiErrorCode(result) ? ` (${getApiErrorCode(result)})` : ""}.`);
    }
    return result;
  }

  async function revokePunishment(payload) {
    const allowedKeys = new Set(["id", "reason", "responsible"]);
    validateKeys(payload, allowedKeys, "punishments/revoke");
    const body = { id: requireText(payload.id, "id") };
    const reason = optionalText(payload.reason, "reason", 500);
    const responsible = optionalText(payload.responsible, "responsible", 90);
    if (reason !== undefined) body.reason = reason;
    if (responsible !== undefined) body.responsible = responsible;
    await assertScopes(["punishments:write"]);
    const result = await request("punishments/revoke", { method: "POST", body });
    if (!result || typeof result !== "object" || result.ok !== true || !result.punishment) {
      throw new Error(`Central API returned an unexpected punishment revoke response${getApiErrorCode(result) ? ` (${getApiErrorCode(result)})` : ""}.`);
    }
    return result;
  }

  async function revokeLatestActivePunishment({ discordId, type, reason, responsible }) {
    const result = await list("punishments", { discord_id: discordId, type, status: "ativo", limit: 50 });
    const records = Array.isArray(result?.punishments) ? result.punishments : [];
    const active = records.find((item) => item?.status === "ativo" && typeof item.id === "string");
    if (!active) return { revoked: false, found: false };
    await revokePunishment({ id: active.id, reason, responsible });
    return { revoked: true, found: true, punishmentId: active.id };
  }

  return {
    enabled,
    getOverview,
    inspectReadRoutes,
    list,
    publishDue,
    assertScopes,
    validatePunishmentPayload: normalizePunishmentPayload,
    createAnnouncement,
    createPunishment,
    createCase,
    revokePunishment,
    revokeLatestActivePunishment,
  };
}
