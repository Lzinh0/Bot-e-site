# Last Directive Discord Bot

Bot Discord independente para moderação, automações e integração com a Central de Controle do Last Directive.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm --filter @workspace/last-directive-bot run dev` — run the Discord bot
- `pnpm --filter @workspace/last-directive-bot test` — run bot unit tests
- `pnpm --filter @workspace/last-directive-bot check` — check bot JavaScript syntax
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Bot secret: `DISCORD_TOKEN` — Discord application bot token (`DISCORD_BOT_TOKEN` remains accepted for compatibility)
- Existing API server env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24
- Discord bot: JavaScript ES modules and discord.js
- Existing workspace API and libraries: TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `services/last-directive-bot/` — standalone Discord bot package, commands, events, local storage, tests, and API contract.
- `services/last-directive-bot/docs/control-api.md` — documented Central de Controle routes and integration limits.
- `artifacts/api-server/` — starter API artifact; it is not the website backend and is not used by the Discord bot.
- `lib/db/` — shared workspace database library; the bot does not access it.

## Architecture decisions

- The bot is an independent JavaScript package; it does not import the site's database or API package.
- The Central de Controle integration uses only confirmed routes and payloads; announcement/punishment writes and scheduled `POST /publish-due` use the supplied contracts.
- Deleted and edited message events store metadata only; the bot does not request the Message Content privileged intent.

## Product

- Slash commands cover core moderation, server information, community submissions, polls, staff notices, configuration, and automated member/event logging.

## User preferences

- Use plain JavaScript, not TypeScript, for the Discord bot.

## Gotchas

- Set `DISCORD_GUILD_ID` to register commands to a test server; otherwise commands register globally at startup.
- Enable Discord's Server Members Intent in Developer Portal before starting the bot.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
