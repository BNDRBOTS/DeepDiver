/**
 * Production / development entry point.
 *
 *   development: Vite runs as Express middleware (HMR over the same port).
 *   production:  serves dist/public and the API on PORT.
 */
import "dotenv/config";
import http from "node:http";
import { loadConfig, type AppConfig } from "./config";
import { createContainer } from "./services";
import { createLogger } from "./logger";

async function main(): Promise<void> {
  const config: AppConfig = loadConfig();
  const logger = createLogger();
  const container = await createContainer({ config, logger });

  const server = http.createServer(container.app);

  if (config.nodeEnv === "development") {
    const { attachVite } = await import("./vite");
    await attachVite(container.app, server);
  }

  server.listen(config.port, "0.0.0.0", () => {
    logger.info(`DeepDiver ${config.nodeEnv} listening on http://0.0.0.0:${config.port}`);
    logger.info(`mode=${container.model.kind} payments=${container.payments.enabled ? "stripe" : "disabled"} db=${container.handle.driver}`);
    if (container.config.sessionSecretEphemeral) {
      logger.warn("SESSION_SECRET not set — using an ephemeral secret; sessions reset on restart");
    }
  });

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down…`);
    server.close();
    await container.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("[fatal] failed to start DeepDiver:", err);
  process.exit(1);
});
