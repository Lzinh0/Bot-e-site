export const PUBLISH_DUE_INTERVAL_MS = 5 * 60_000;

export function createPublishDueScheduler({
  controlApi,
  logger = console,
  intervalMs = PUBLISH_DUE_INTERVAL_MS,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
}) {
  let timer = null;
  let running = false;

  async function runOnce() {
    if (!controlApi.enabled || running) return false;
    running = true;
    try {
      await controlApi.publishDue();
      logger.info("[central-api] publish-due concluído.");
      return true;
    } catch (error) {
      logger.warn(`[central-api] publish-due falhou: ${error.message}`);
      return false;
    } finally {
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
