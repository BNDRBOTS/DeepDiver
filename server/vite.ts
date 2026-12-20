/**
 * Development-only Vite middleware. Adds the catch-all HTML transform *after*
 * all API routes so /api never falls through to the SPA shell.
 */
import fs from "node:fs";
import path from "node:path";
import { createServer as createViteServer, createLogger } from "vite";
import type { Express } from "express";
import type { Server } from "node:http";

export async function attachVite(app: Express, server: Server): Promise<void> {
  const viteLogger = createLogger("info", { prefix: "vite" });
  const vite = await createViteServer({
    configFile: path.resolve(import.meta.dirname, "..", "vite.config.ts"),
    server: {
      middlewareMode: true,
      hmr: { server },
      allowedHosts: true,
    },
    appType: "custom",
    customLogger: {
      ...viteLogger,
      error: (msg, options) => viteLogger.error(msg, options),
    },
  });

  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    if (req.path.startsWith("/api")) return next();
    try {
      const appUrl = (process.env.APP_URL ?? `http://${req.get("host") ?? "localhost:5000"}`).replace(/\/+$/, "");
      const raw = await fs.promises.readFile(path.resolve(import.meta.dirname, "..", "client", "index.html"), "utf-8");
      const template = raw.replaceAll("{{APP_URL}}", appUrl);
      const page = await vite.transformIndexHtml(req.originalUrl, template);
      res.status(200).set({ "Content-Type": "text/html", "Cache-Control": "no-store" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}
