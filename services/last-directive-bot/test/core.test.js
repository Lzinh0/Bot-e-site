import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { PermissionFlagsBits } from "discord.js";
import {
  formatDuration,
  hasConfiguredRole,
  parseDuration,
  requireBotChannelPermissions,
  requireBotGuildPermission,
} from "../src/services/permissions.js";
import { getCommandPayloads } from "../src/commands.js";
import { createAuditService } from "../src/services/audit.js";
import { createStore } from "../src/services/store.js";
import { createControlApi } from "../src/services/control-api.js";
import { createPublishDueScheduler, PUBLISH_DUE_INTERVAL_MS } from "../src/services/publish-due-scheduler.js";

const temporaryDirectories = [];
after(async () => {
  await Promise.all(temporaryDirectories.map((directory) => rm(directory, { recursive: true, force: true })));
});

async function makeStore() {
  const directory = await mkdtemp(join(tmpdir(), "last-directive-bot-"));
  temporaryDirectories.push(directory);
  return createStore({ dataDir: directory });
}

test("parses supported Discord timeout durations", () => {
  assert.equal(parseDuration("30m"), 30 * 60_000);
  assert.equal(parseDuration("1w2d"), 9 * 86_400_000);
  assert.equal(formatDuration(parseDuration("1d2h")), "1d 2h");
});

test("rejects malformed or over-limit timeout durations", () => {
  for (const value of ["", "0m", "1x", "2hgarbage", "29d", "1.5h"]) {
    assert.throws(() => parseDuration(value), /duração|Duração/);
  }
});

test("checks configured roles from both Discord member shapes", () => {
  assert.equal(hasConfiguredRole({ roles: { cache: new Map([["role-1", {}]]) } }, ["role-1"]), true);
  assert.equal(hasConfiguredRole({ roles: ["role-1", "role-2"] }, ["role-2"]), true);
  assert.equal(hasConfiguredRole({ roles: [] }, ["role-2"]), false);
});

test("stores configuration, warnings, and audit history by guild", async () => {
  const store = await makeStore();
  await store.updateGuildConfig("guild-1", (value) => {
    value.channels.logs = "channel-1";
    return value;
  });
  await store.addWarning({
    id: "warning-1",
    guildId: "guild-1",
    userId: "user-1",
    actorId: "moderator-1",
    reason: "Teste",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await store.addAuditEvent({
    id: "event-1",
    guildId: "guild-1",
    type: "member.warned",
    targetId: "user-1",
    createdAt: "2026-01-01T00:00:00.000Z",
  });

  assert.equal((await store.getGuildConfig("guild-1")).channels.logs, "channel-1");
  assert.equal((await store.getWarnings("guild-1", "user-1")).length, 1);
  assert.equal((await store.getWarnings("guild-2", "user-1")).length, 0);
  assert.equal((await store.getAuditEvents("guild-1", "user-1")).length, 1);
});

test("environment channel defaults can be overridden per guild", async () => {
  const directory = await mkdtemp(join(tmpdir(), "last-directive-bot-"));
  temporaryDirectories.push(directory);
  const store = createStore({
    dataDir: directory,
    channelDefaults: { announcements: "env-announcements", reports: "env-moderation" },
  });
  assert.equal((await store.getGuildConfig("guild-1")).channels.announcements, "env-announcements");
  assert.equal((await store.getGuildConfig("guild-1")).channels.reports, "env-moderation");
  await store.updateGuildConfig("guild-1", (value) => {
    value.channels.announcements = "saved-announcements";
    value.channels.reports = null;
    return value;
  });
  assert.equal((await store.getGuildConfig("guild-1")).channels.announcements, "saved-announcements");
  assert.equal((await store.getGuildConfig("guild-1")).channels.reports, "env-moderation");
});

test("bot-generated local audit events record Discord as their source", async () => {
  const events = [];
  const audit = createAuditService({
    store: { async addAuditEvent(event) { events.push(event); } },
    logger: { info() {} },
  });
  const recorded = await audit.record({ guildId: "guild-1", type: "member.warned" });
  assert.equal(recorded.source, "discord");
  assert.equal(events[0].source, "discord");
});

test("checks bot channel and moderation permissions before actions", async () => {
  const granted = new Set([
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.BanMembers,
  ]);
  const guild = {
    members: {
      me: { permissions: { has: (permission) => granted.has(permission) } },
    },
  };
  const channel = { permissionsFor: () => ({ has: (permission) => granted.has(permission) }) };
  await requireBotChannelPermissions(guild, channel, "anúncios");
  await requireBotGuildPermission(guild, PermissionFlagsBits.BanMembers, "Ban Members");
  await assert.rejects(
    requireBotChannelPermissions(guild, { permissionsFor: () => ({ has: () => false }) }, "moderação"),
    /Send Messages e Embed Links/,
  );
  await assert.rejects(
    requireBotGuildPermission(guild, PermissionFlagsBits.ModerateMembers, "Moderate Members"),
    /Moderate Members/,
  );
});

test("reads only the documented Central API routes and redacts response values", async () => {
  const requests = [];
  const fakeSecretValue = "PRIVATE-PAYLOAD-VALUE";
  const api = createControlApi({
    apiConfig: {
      controlApiUrl: "https://example.test/api/bot",
      controlApiToken: "test-token",
    },
    logger: { warn() {} },
    fetchImpl: async (url, options) => {
      requests.push({ url: new URL(url), options });
      const body = url.toString().endsWith("/ping")
        ? { permissions: ["cases:read"], diagnostic: fakeSecretValue }
        : { cases: 3, private: fakeSecretValue };
      return new Response(JSON.stringify(body), { status: 200 });
    },
  });

  const report = await api.inspectReadRoutes();
  assert.deepEqual(report.map((item) => item.route), [
    "ping",
    "sync",
    "announcements",
    "cases",
    "punishments",
  ]);
  assert.equal(report.every((item) => item.status === "ok"), true);
  assert.equal(JSON.stringify(report).includes(fakeSecretValue), false);
  assert.equal(requests.every(({ options }) => options.method === "GET"), true);
  assert.equal(
    requests.every(({ options }) => options.headers.Authorization === "Bearer test-token"),
    true,
  );
  assert.equal(requests[2].url.searchParams.get("limit"), "1");
  assert.equal(requests[4].url.search, "");
});

test("Central API list filters are restricted to the documented route filters", async () => {
  const api = createControlApi({
    apiConfig: { controlApiUrl: "https://example.test/api/bot", controlApiToken: "test-token" },
    logger: { warn() {} },
    fetchImpl: async () => new Response(JSON.stringify({ cases: [], count: 0 }), { status: 200 }),
  });
  await assert.rejects(api.list("punishments", { limit: 10 }), /Unsupported punishments filter/);
  await assert.rejects(api.list("cases", { id: "case-1" }), /Unsupported cases filter/);
  await api.list("cases", { status: "pendente", limit: 5 });
});

test("Central API enforces a rolling 90-request-per-minute limit", async () => {
  let time = 10_000;
  let requestCount = 0;
  const api = createControlApi({
    apiConfig: { controlApiUrl: "https://example.test/api/bot", controlApiToken: "test-token" },
    logger: { warn() {} },
    now: () => time,
    fetchImpl: async () => {
      requestCount += 1;
      return new Response(JSON.stringify({ announcements: [], count: 0 }), { status: 200 });
    },
  });
  for (let index = 0; index < 90; index += 1) await api.list("announcements");
  await assert.rejects(api.list("announcements"), /rate limit reached/);
  assert.equal(requestCount, 90);
  time += 60_001;
  await api.list("announcements");
  assert.equal(requestCount, 91);
});

test("publish-due uses only its confirmed POST route and no guessed body", async () => {
  let request;
  const api = createControlApi({
    apiConfig: { controlApiUrl: "https://example.test/api/bot", controlApiToken: "test-token" },
    logger: { warn() {} },
    fetchImpl: async (url, options) => {
      if (new URL(url).pathname.endsWith("/ping")) {
        return new Response(JSON.stringify({ token: { scopes: ["announcements:publish"] } }), { status: 200 });
      }
      request = { url: String(url), options };
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });
  await api.publishDue();
  assert.equal(request.url, "https://example.test/api/bot/publish-due");
  assert.equal(request.options.method, "POST");
  assert.equal(request.options.body, undefined);
});

test("approved announcements use the confirmed body and both required scopes", async () => {
  const requests = [];
  const api = createControlApi({
    apiConfig: { controlApiUrl: "https://example.test/api/bot", controlApiToken: "test-token" },
    logger: { warn() {} },
    fetchImpl: async (url, options) => {
      const path = new URL(url).pathname;
      requests.push({ path, options });
      if (path.endsWith("/ping")) {
        return new Response(JSON.stringify({
          token: { scopes: ["announcements:write", "announcements:publish"] },
        }), { status: 200 });
      }
      if (path.endsWith("/announcements")) {
        return new Response(JSON.stringify({
          ok: true,
          announcement: { id: "announcement-1", status: "aprovado" },
          published: true,
          publish_error: null,
        }), { status: 200 });
      }
      throw new Error("Unexpected test route.");
    },
  });

  const result = await api.createAnnouncement({
    title: "Atualização 0.4 disponível",
    category: "atualizacoes",
    body: "Texto do anúncio...",
    channel: "123456789012345678",
    status: "aprovado",
    responsible: "Moderador",
  });
  assert.equal(result.published, true);
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    title: "Atualização 0.4 disponível",
    category: "atualizacoes",
    body: "Texto do anúncio...",
    channel: "123456789012345678",
    status: "aprovado",
    responsible: "Moderador",
  });
  assert.equal(requests[1].options.method, "POST");
});

test("approved announcement is not posted without the publish scope", async () => {
  const requestedPaths = [];
  const api = createControlApi({
    apiConfig: { controlApiUrl: "https://example.test/api/bot", controlApiToken: "test-token" },
    logger: { warn() {} },
    fetchImpl: async (url) => {
      requestedPaths.push(new URL(url).pathname);
      return new Response(JSON.stringify({ token: { scopes: ["announcements:write"] } }), { status: 200 });
    },
  });
  await assert.rejects(
    api.createAnnouncement({ title: "Aviso", category: "geral", body: "Conteúdo" }),
    /announcements:publish/,
  );
  assert.deepEqual(requestedPaths, ["/api/bot/ping"]);
});

test("draft announcements need write scope but not publish scope", async () => {
  let postedBody;
  const api = createControlApi({
    apiConfig: { controlApiUrl: "https://example.test/api/bot", controlApiToken: "test-token" },
    logger: { warn() {} },
    fetchImpl: async (url, options) => {
      if (new URL(url).pathname.endsWith("/ping")) {
        return new Response(JSON.stringify({ token: { scopes: ["announcements:write"] } }), { status: 200 });
      }
      postedBody = JSON.parse(options.body);
      return new Response(JSON.stringify({
        ok: true,
        announcement: { id: "announcement-draft", status: "rascunho" },
        published: false,
        publish_error: null,
      }), { status: 200 });
    },
  });
  await api.createAnnouncement({ title: "Rascunho", category: "geral", body: "Conteúdo", status: "rascunho" });
  assert.equal(postedBody.status, "rascunho");
});

test("punishments use the confirmed payload and reject invalid values before POST", async () => {
  let postedBody;
  const api = createControlApi({
    apiConfig: { controlApiUrl: "https://example.test/api/bot", controlApiToken: "test-token" },
    logger: { warn() {} },
    fetchImpl: async (url, options) => {
      if (new URL(url).pathname.endsWith("/ping")) {
        return new Response(JSON.stringify({ token: { scopes: ["punishments:write"] } }), { status: 200 });
      }
      postedBody = JSON.parse(options.body);
      return new Response(JSON.stringify({ ok: true, punishment: { id: "punishment-1" } }), { status: 200 });
    },
  });
  const payload = {
    target: "Member#1234",
    type: "mute",
    reason: "Motivo",
    moderator: "Staff#5678",
    discord_id: "123456789012345678",
    duration_minutes: 60,
    evidence: "https://evidence.example/test",
    case_id: "case-1",
  };
  const result = await api.createPunishment(payload);
  assert.equal(result.punishment.id, "punishment-1");
  assert.deepEqual(postedBody, payload);
  assert.equal(Object.hasOwn(postedBody, "source"), false);
  assert.throws(
    () => api.validatePunishmentPayload({ ...payload, duration_minutes: 0 }),
    /duration_minutes/,
  );
  assert.throws(
    () => api.validatePunishmentPayload({ ...payload, evidence: "http://evidence.example/test" }),
    /HTTPS URL/,
  );
  assert.throws(
    () => api.validatePunishmentPayload({ ...payload, reason: "x".repeat(33_000) }),
    /exceeds 32 KB/,
  );
});

test("publish-due does not run without announcements:publish", async () => {
  const requestedPaths = [];
  const api = createControlApi({
    apiConfig: { controlApiUrl: "https://example.test/api/bot", controlApiToken: "test-token" },
    logger: { warn() {} },
    fetchImpl: async (url) => {
      requestedPaths.push(new URL(url).pathname);
      return new Response(JSON.stringify({ token: { scopes: ["punishments:read"] } }), { status: 200 });
    },
  });
  await assert.rejects(api.publishDue(), /announcements:publish/);
  assert.deepEqual(requestedPaths, ["/api/bot/ping"]);
});

test("API error responses expose only the safe error code", async () => {
  const api = createControlApi({
    apiConfig: { controlApiUrl: "https://example.test/api/bot", controlApiToken: "test-token" },
    logger: { warn() {} },
    fetchImpl: async () => new Response(JSON.stringify({
      ok: false,
      error: { code: "scope_denied", message: "PRIVATE-RESPONSE-VALUE" },
    }), { status: 403 }),
  });
  await assert.rejects(
    api.list("announcements"),
    (error) => {
      assert.match(error.message, /HTTP 403 \(scope_denied\)/);
      assert.equal(error.message.includes("PRIVATE-RESPONSE-VALUE"), false);
      return true;
    },
  );
});

test("publish-due scheduler waits five minutes and prevents overlapping requests", async () => {
  let scheduledCallback;
  let cleared = false;
  let releaseRequest;
  let calls = 0;
  const scheduler = createPublishDueScheduler({
    controlApi: {
      enabled: true,
      async publishDue() {
        calls += 1;
        await new Promise((resolve) => { releaseRequest = resolve; });
      },
    },
    logger: { info() {}, warn() {} },
    setIntervalFn(callback, delay) {
      assert.equal(delay, PUBLISH_DUE_INTERVAL_MS);
      scheduledCallback = callback;
      return { unref() {} };
    },
    clearIntervalFn() { cleared = true; },
  });

  assert.equal(scheduler.start(), true);
  assert.equal(calls, 0);
  const running = scheduler.runOnce();
  assert.equal(await scheduler.runOnce(), false);
  assert.equal(calls, 1);
  releaseRequest();
  assert.equal(await running, true);
  scheduler.stop();
  assert.equal(cleared, true);
  assert.equal(typeof scheduledCallback, "function");
});

test("admin command registration includes private Central list subcommands", () => {
  const admin = getCommandPayloads().find((payload) => payload.name === "admin");
  const centralGroup = admin.options.find((option) => option.name === "central");
  assert.deepEqual(centralGroup.options.map((option) => option.name), [
    "announcements",
    "cases",
    "punishments",
  ]);
  const community = getCommandPayloads().find((payload) => payload.name === "community");
  const announce = community.options.find((option) => option.name === "announce");
  assert.deepEqual(announce.options.map((option) => option.name), ["titulo", "categoria", "mensagem", "status"]);
});

test("Central API overview exposes only permission names and aggregate counts", async () => {
  const api = createControlApi({
    apiConfig: {
      controlApiUrl: "https://example.test/api/bot",
      controlApiToken: "test-token",
    },
    logger: { warn() {} },
    fetchImpl: async (url) =>
      new Response(
        JSON.stringify(
          url.toString().endsWith("/ping")
            ? { token: { scopes: ["sync:read"] }, message: "private" }
            : { cases: { total: 3 }, announcements: 2, details: "private" },
        ),
        { status: 200 },
      ),
  });

  const overview = await api.getOverview();
  assert.deepEqual(overview.permissions, ["sync:read"]);
  assert.deepEqual(overview.counts, {
    "cases.total": 3,
    announcements: 2,
  });
  assert.equal(JSON.stringify(overview).includes("private"), false);
});

test("Central API health remains visible when the sync scope is denied", async () => {
  const api = createControlApi({
    apiConfig: {
      controlApiUrl: "https://example.test/api/bot",
      controlApiToken: "test-token",
    },
    logger: { warn() {} },
    fetchImpl: async (url) =>
      url.toString().endsWith("/ping")
        ? new Response(JSON.stringify({ permissions: ["cases:read"] }), { status: 200 })
        : new Response("denied", { status: 403 }),
  });

  const overview = await api.getOverview();
  assert.equal(overview.reachable, true);
  assert.deepEqual(overview.permissions, ["cases:read"]);
  assert.match(overview.syncError, /HTTP 403/);
});
