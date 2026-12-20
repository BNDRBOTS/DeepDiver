/**
 * Shared test harness: boots the real Express app + real PGlite database on an
 * ephemeral in-memory directory, with deterministic option overrides.
 *
 * No test doubles for HTTP, routing, auth, idempotency, or DB triggers — the
 * only substituted component is the language model in tests that need
 * deterministic speed (SampleModelClient is a real shipped implementation).
 */
import request from "supertest";
import crypto from "node:crypto";
import { createContainer, type Container, type ContainerOptions } from "../../server/services";
import { loadConfig, type AppConfig } from "../../server/config";

export const CSRF_HEADER = "X-CSRF-Token";

export interface TestHarness {
  container: Container;
  config: AppConfig;
  close(): Promise<void>;
  agent: () => ReturnType<typeof request>;
  /** GET a safe route to obtain the CSRF cookie value. */
  csrfToken(): Promise<string>;
}

export function buildTestConfig(overrides: Partial<NodeJS.ProcessEnv> = {}): AppConfig {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "test",
    SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
    DATA_DIR: `/tmp/dd-test-${crypto.randomBytes(4).toString("hex")}`,
    ...overrides,
  };
  // Ensure Stripe/OpenAI are off unless explicitly requested.
  const cfg = loadConfig(env);
  return cfg;
}

export async function createHarness(overrides: {
  config?: Partial<AppConfig>;
  container?: Omit<ContainerOptions, "config">;
} = {}): Promise<TestHarness> {
  const baseConfig = buildTestConfig();
  const config: AppConfig = { ...baseConfig, ...overrides.config };
  const container = await createContainer({
    config,
    databaseUrl: null, // force in-memory PGlite per harness
    serveClient: false,
    scraperDeps: { allowPrivateHosts: true, forceStatic: true },
    verifyOptions: { search: async () => [], timeBudgetMs: 5000 },
    ...overrides.container,
  });

  const app = container.app;

  const harness: TestHarness = {
    container,
    config,
    close: () => container.close(),
    agent: () => request(app),
    async csrfToken() {
      const res = await request(app).get("/api/config");
      const cookies = res.headers["set-cookie"] as unknown as string[] | undefined;
      const csrfCookie = (cookies ?? []).find((c) => c.startsWith("dd_csrf="));
      if (!csrfCookie) throw new Error("No CSRF cookie issued by /api/config");
      return decodeURIComponent(csrfCookie.split(";")[0]!.split("=")[1]!);
    },
  };
  return harness;
}

/** Extract a cookie "name=value" pair from a supertest response for .set("Cookie", ...). */
export function cookieFrom(res: request.Response, name: string): string {
  const cookies = (res.headers["set-cookie"] as unknown as string[] | undefined) ?? [];
  const match = cookies.find((c) => c.startsWith(`${name}=`));
  if (!match) throw new Error(`Cookie ${name} not set on response`);
  return match.split(";")[0]!;
}

/** Extract all cookies as a single Cookie header string. */
export function cookieHeaderFrom(res: request.Response): string {
  const cookies = (res.headers["set-cookie"] as unknown as string[] | undefined) ?? [];
  return cookies.map((c) => c.split(";")[0]!).join("; ");
}

export function sha256(value: string | Buffer): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}
