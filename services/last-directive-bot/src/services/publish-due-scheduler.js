import { mkdir, open, readFile, unlink } from "node:fs/promises";
import { hostname } from "node:os";
import { resolve } from "node:path";

export const PUBLISH_DUE_INTERVAL_MS = 5 * 60_000;

export function createPublishDueScheduler({
  controlApi,
  logger = console,
  intervalMs = PUBLISH_DUE_INTERVAL_MS,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  dataDir = "./data",
  pollCentral = async () => {},
}) {
  let timer = null;
  let running = false;
  const lockPath = resolve(dataDir, "publish-due.lock");

  async function acquireLock() {
    await mkdir(resolve(dataDir), { recursive: true, mode: 0o700 });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const lock = await open(lockPath, "wx", 0o600);
        await lock.writeFile(JSON.stringify({ pid: process.pid, host: hostname(), createdAt: Date.now() }));
        return lock;
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        try {
          const current = JSON.parse(await readFile(lockPath, "utf8"));
          let processExists = false;
          if (Number.isInteger(current.pid)) {
            try {
              process.kill(current.pid, 0);
              processExists = true;
            } catch (processError) {
              processExists = processError?.code === "EPERM";
            }
          }
          const lockAge = Date.now() - current.createdAt;
          const sameHost = current.host === hostname();
          if (lockAge < 10 * 60_000 && (!sameHost || processExists)) return null;
          await unlink(lockPath);
        } catch (readError) {
          if (readError?.code === "ENOENT") continue;
          return null;
        }
      }
    }
    return null;
  }

  async function runOnce() {
    if (!controlApi.enabled || running) return false;
    running = true;
    let lock;
    try {
      lock = await acquireLock();
      if (!lock) return false;
      let published = false;
      try {
        await controlApi.publishDue();
        logger.info("[central-api] publish-due concluído.");
        published = true;
      } catch (error) {
        logger.warn(`[central-api] publish-due falhou: ${error.message}`);
      }
      try {
        await pollCentral();
      } catch (error) {
        logger.warn(`[central-notifications] consulta falhou: ${error.message}`);
      }
      return published;
    } catch (error) {
      logger.warn(`[central-api] tarefa agendada falhou: ${error.message}`);
      return false;
    } finally {
      if (lock) {
        await lock.close().catch(() => {});
        await unlink(lockPath).catch(() => {});
      }
      running = false;
    }
  }

  function start() {
    if (!controlApi.enabled || timer) return false;
    timer = setIntervalFn(() => {
      void runOnce();
    }, intervalMs);
    timer.unref?.();
    return true;
  }

  function stop() {
    if (!timer) return;
    clearIntervalFn(timer);
    timer = null;
  }

  return { start, stop, runOnce };
}
