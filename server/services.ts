/**
 * Service wiring. Everything is constructed here; nothing below reaches for
 * process.env or module-level singletons.
 */
import { loadConfig, type AppConfig } from "./config";
import { initDatabase, closeDatabase, type DbHandle } from "./db";
import { Storage } from "./storage";
import { PaymentService } from "./payments";
import { createScraperService, type ScraperService } from "./utils/scraper";
import { ResearchEngine } from "./utils/researchEngine";
import { createModelClient, type ModelClient } from "./utils/modelClient";
import { createApp } from "./app";
import { createLogger, type Logger } from "./logger";
import type { Express } from "express";
import type { VerifyOptions } from "./utils/factVerifier";

export interface Container {
  config: AppConfig;
  handle: DbHandle;
  storage: Storage;
  payments: PaymentService;
  scraper: ScraperService;
  engine: ResearchEngine;
  model: ModelClient;
  app: Express;
  logger: Logger;
  close(): Promise<void>;
}

export interface ContainerOptions {
  config?: AppConfig;
  dataDir?: string;
  databaseUrl?: string | null;
  model?: ModelClient;
  modelBaseURL?: string;
  verifyOptions?: VerifyOptions;
  scraperDeps?: { allowPrivateHosts?: boolean; forceStatic?: boolean; chromiumPath?: string | null; maxSessions?: number };
  serveClient?: boolean;
  clientDistDir?: string;
  logger?: Logger;
}

export async function createContainer(options: ContainerOptions = {}): Promise<Container> {
  const config = options.config ?? loadConfig();
  const logger = options.logger ?? createLogger();

  // Options override order: explicit test options > config.
  const effectiveDatabaseUrl = options.databaseUrl === undefined ? config.databaseUrl : options.databaseUrl;
  const handle = await initDatabase({
    dataDir: options.dataDir ?? config.pgliteDataDir,
    databaseUrl: effectiveDatabaseUrl ?? undefined,
    // A container owns its handle; closing the container closes only it.
    singleton: false,
  });

  const storage = new Storage(handle.db);
  const payments = new PaymentService(config, storage);

  // Model selection is explicit: either a caller-supplied model (tests), or
  // the mode named in the validated config. A misconfigured live mode throws
  // here — it never downgrades to sample mode.
  const model: ModelClient =
    options.model ??
    createModelClient({
      aiMode: config.aiMode,
      openaiApiKey: config.openaiApiKey,
      openaiModel: config.openaiModel,
      ...(options.modelBaseURL ? { baseURL: options.modelBaseURL } : {}),
    });

  const scraper = createScraperService({
    allowPrivateHosts: options.scraperDeps?.allowPrivateHosts ?? config.scraperAllowPrivateHosts,
    chromiumPath: options.scraperDeps?.chromiumPath ?? config.chromiumPath,
    forceStatic: options.scraperDeps?.forceStatic,
    ...(options.scraperDeps?.maxSessions !== undefined ? { maxSessions: options.scraperDeps.maxSessions } : {}),
  });

  const engine = new ResearchEngine({
    storage,
    model,
    verifyOptions: options.verifyOptions,
  });

  const app = createApp({
    config,
    storage,
    engine,
    payments,
    scraper,
    logger,
    serveClient: options.serveClient,
    clientDistDir: options.clientDistDir,
  });

  return {
    config,
    handle,
    storage,
    payments,
    scraper,
    engine,
    model,
    app,
    logger,
    async close() {
      await scraper.shutdown();
      await engine.shutdown?.();
      await closeDatabase(handle);
    },
  };
}
