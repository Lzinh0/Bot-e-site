import { createControlApi } from "../services/control-api.js";

const api = createControlApi();
try {
  const routes = await api.inspectReadRoutes();
  console.log(JSON.stringify(routes, null, 2));
  if (routes.some((route) => route.status !== "ok")) process.exitCode = 1;
} catch (error) {
  console.error(`[central-api] Não foi possível inspecionar as rotas: ${error.message}`);
  process.exitCode = 1;
}
