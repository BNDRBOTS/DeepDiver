/**
 * SSRF guard, scraper pipeline, transformer, pseudocode and verification tests.
 * The scraper runs against a real local HTTP server bound to 127.0.0.1; the
 * production guard blocks loopback, and the test harness enables
 * allowPrivateHosts explicitly so the pipeline is exercised end to end.
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertSafeUrl, isPrivateAddress, UnsafeUrlError } from "../server/utils/urlGuard";
import { extractClaims, scoreOverlap, verifyClaims, summarizeRun } from "../server/utils/factVerifier";
import { transform } from "../server/utils/scraper/transformer";
import { generatePseudocode } from "../server/utils/scraper/pseudocodeGenerator";
import type { ScrapingResult, TransformationResult } from "../server/utils/scraper/types";
import { createHarness, type TestHarness } from "./helpers/testApp";

let h: TestHarness;
let csrf: string;
let server: http.Server;
let baseUrl: string;

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Fixture Page — DeepDiver tests</title>
  <meta name="description" content="A deterministic page used by the scraper tests." />
</head>
<body>
  <header><h1 id="top">Fixture heading</h1></header>
  <main>
    <p class="lead">First paragraph with <strong>bold</strong> text and a <a href="https://example.com/ref">link</a>.</p>
    <ul id="items">
      <li class="item" data-kind="alpha">Item one</li>
      <li class="item" data-kind="beta">Item two</li>
      <li class="item" data-kind="gamma">Item three</li>
    </ul>
    <table id="tbl"><tr><th>Name</th><th>Value</th></tr><tr><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr></table>
  </main>
</body>
</html>`;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(404).end("not found");
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/" }).end();
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(FIXTURE_HTML);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;

  h = await createHarness();
  csrf = await h.csrfToken();
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await h.close();
});

describe("SSRF guard (production defaults)", () => {
  it("classifies private/loopback/link-local/CGNAT addresses", () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.1.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fc00::1", "fe80::1"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it("blocks non-HTTP protocols, credentials, and loopback/localhost/metadata targets", async () => {
    await expect(assertSafeUrl("file:///etc/passwd")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(assertSafeUrl("ftp://example.com/x")).rejects.toThrow(/protocol/i);
    await expect(assertSafeUrl("javascript:alert(1)")).rejects.toThrow(/protocol|invalid/i);
    await expect(assertSafeUrl("http://user:pass@example.com/")).rejects.toThrow(/credential/i);
    await expect(assertSafeUrl("http://127.0.0.1/")).rejects.toThrow(/private|blocked/i);
    await expect(assertSafeUrl("http://localhost:8080/")).rejects.toThrow(/private|blocked|resolv|not allowed/i);
    await expect(assertSafeUrl("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(/private|blocked/i);
    await expect(assertSafeUrl("http://[::1]/")).rejects.toThrow(/private|blocked/i);
    await expect(assertSafeUrl("http://10.255.255.1/")).rejects.toThrow(/private|blocked/i);
    await expect(assertSafeUrl(`${baseUrl}/`)).rejects.toThrow(/private|blocked/i);
  });

  it("allows a private host only when explicitly opted in (tests/local dev)", async () => {
    const url = await assertSafeUrl(`${baseUrl}/`, { allowPrivateHosts: true });
    expect(url.hostname).toBe("127.0.0.1");
  });
});

describe("scraper engine over a real local server", () => {
  it("the default scraper service refuses loopback URLs (SSRF)", async () => {
    const { createScraperService } = await import("../server/utils/scraper");
    const strict = createScraperService({ forceStatic: true });
    const sessionId = strict.initSession(1);
    await expect(strict.scrapeNow(sessionId, 1, `${baseUrl}/`, {})).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it("scrapes real HTML with the static HTTP engine when private hosts are allowed", async () => {
    const { scrape } = await import("../server/utils/scraper/webScraper");
    const result = await scrape(`${baseUrl}/`, { extractMetadata: true, waitForJs: false }, { allowPrivateHosts: true, forceStatic: true });
    expect(result.title).toContain("Fixture Page");
    expect(result.text).toContain("First paragraph");
    expect(result.html).toContain("Fixture heading");
    expect(result.renderer).toBe("http");
    expect(result.metadata.meta.description).toContain("deterministic page");
    expect(result.metadata.links.some((l) => l.url.startsWith("https://example.com/ref"))).toBe(true);
    // No legacy hard-coded placeholder content.
    expect(JSON.stringify(result)).not.toContain("Test Content");
  });

  it("follows a same-host redirect safely and re-validates", async () => {
    const { scrape } = await import("../server/utils/scraper/webScraper");
    const result = await scrape(`${baseUrl}/redirect`, { extractMetadata: true, waitForJs: false }, { allowPrivateHosts: true, forceStatic: true });
    expect(result.title).toContain("Fixture Page");
    expect(result.url.endsWith("/")).toBe(true);
  });
});

describe("scraper HTTP API pipeline: scrape → transform → pseudocode → render", () => {
  it("runs the full pipeline for one owner and hides it from another user", async () => {
    const sessionRes = await h
      .agent()
      .post("/api/scraper/sessions")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({});
    expect(sessionRes.status).toBe(201);
    const sessionId = sessionRes.body.sessionId as string;

    const scrapeRes = await h
      .agent()
      .post("/api/scraper/scrape")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ sessionId, url: `${baseUrl}/`, config: { extractMetadata: true, waitForJs: false } });
    expect(scrapeRes.status).toBe(200);
    expect(scrapeRes.body.result.title).toContain("Fixture Page");
    expect(scrapeRes.body.result.text).toContain("First paragraph");

    const transformRes = await h
      .agent()
      .post("/api/scraper/transform")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({
        sessionId,
        transformations: [{ type: "filter", target: "text", options: { pattern: "Fixture", flags: "i" }, outputField: "fixtureLines" }],
      });
    expect(transformRes.status).toBe(200);
    expect(Array.isArray(transformRes.body.results)).toBe(true);
    expect(transformRes.body.results[0].transformedData.length).toBeGreaterThan(0);

    const pseudoRes = await h
      .agent()
      .post("/api/scraper/pseudocode")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ sessionId, options: { language: "javascript", includeComments: true } });
    expect(pseudoRes.status).toBe(200);
    expect(typeof pseudoRes.body.results[0].pseudocode).toBe("string");
    expect(pseudoRes.body.results[0].pseudocode.length).toBeGreaterThan(20);

    const renderRes = await h
      .agent()
      .post("/api/scraper/render")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ sessionId, options: { transformationId: transformRes.body.jobId, format: "html" } });
    expect(renderRes.status).toBe(200);
    expect(renderRes.body.result.renderedContent).toContain("<pre");

    // Another user cannot see this session.
    const { serializeSession } = await import("../server/auth");
    const other = await h.container.storage.ensureUser("pipeline-intruder@example.com");
    const tokenOther = serializeSession(h.config.sessionSecret, { uid: other.id, iat: Date.now() });
    const intruder = await h.agent().get(`/api/scraper/status/${sessionId}`).set("Cookie", `dd_session=${tokenOther}`);
    expect(intruder.status).toBe(404);
  });

  it("returns 400 for an invalid scraper payload", async () => {
    const res = await h
      .agent()
      .post("/api/scraper/scrape")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ sessionId: "not-a-uuid", url: "not a url" });
    expect(res.status).toBe(400);
  });
});

describe("transformer operations", () => {
  const base: ScrapingResult = {
    url: "https://example.test/page",
    html: "<p>Hello world</p>",
    text: "Alpha beta gamma\nBeta delta\nGamma epsilon",
    title: "Demo Title",
    metadata: { og: {}, meta: {}, links: [], images: [] },
    extractions: {},
    timestamps: { start: 0, end: 0, duration: 0 },
  };

  it("filters lines by regex pattern", async () => {
    const res = await transform(base, { type: "filter", target: "text", options: { pattern: "^Beta", flags: "i" }, outputField: "betaLines" });
    expect(res.error).toBeUndefined();
    expect(res.transformedData).toEqual(["Beta delta"]);
  });

  it("extracts regex matches with capture groups", async () => {
    const res = await transform(base, { type: "extract", target: "text", options: { pattern: "(\\w+) (\\w+)", flags: "g", group: 1 }, outputField: "firstWords" });
    expect(res.transformedData).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("replaces text, splits, joins, and maps", async () => {
    const rep = await transform(base, { type: "replace", target: "title", options: { search: "Demo", replacement: "Renamed" }, outputField: "renamed" });
    expect(rep.transformedData).toBe("Renamed Title");

    const split = await transform(base, { type: "split", target: "text", options: { delimiter: "\n" }, outputField: "lines" });
    expect(split.transformedData).toEqual(["Alpha beta gamma", "Beta delta", "Gamma epsilon"]);

    const joined = await transform(base, { type: "join", target: "extractions", options: { delimiter: " | " }, outputField: "joined" });
    expect(typeof joined.transformedData).toBe("string");

    const mapped = await transform(base, { type: "map", target: "text", options: { prefix: "> ", trim: true }, outputField: "quoted" });
    expect(mapped.transformedData).toEqual(["> Alpha beta gamma", "> Beta delta", "> Gamma epsilon"]);
  });

  it("reports unknown targets as errors rather than throwing", async () => {
    const res = await transform(base, { type: "filter", target: "does.not.exist", options: {}, outputField: "x" });
    expect(res.transformedData).toBeNull();
    expect(res.error?.message).toMatch(/unknown target/i);
  });
});

describe("pseudocode generator", () => {
  const sampleTransformation: TransformationResult = {
    outputField: "names",
    transformationType: "map",
    sourceUrl: "https://example.test/page",
    transformedData: ["one", "two", "three"],
    timestamps: { start: 0, end: 1, duration: 1 },
  };

  it("produces real structured pseudocode for every language with no placeholders", () => {
    for (const language of ["javascript", "python", "java", "generic"] as const) {
      const result = generatePseudocode(sampleTransformation, { language, includeComments: true });
      expect(result.language).toBe(language);
      expect(result.pseudocode.length).toBeGreaterThan(40);
      expect(result.pseudocode).not.toMatch(/TODO|placeholder|lorem ipsum/i);
      expect(result.pseudocode).toContain("https://example.test/page");
    }
  });
});

describe("fact verification primitives", () => {
  it("extracts claims and never throws on empty input", () => {
    expect(extractClaims("")).toEqual([]);
    expect(extractClaims("   ")).toEqual([]);
    const claims = extractClaims(
      "The Eiffel Tower is 330 metres tall and was completed in 1889. Water boils at 100% purity at sea level.",
    );
    expect(claims.length).toBeGreaterThanOrEqual(1);
    expect(claims.length).toBeLessThanOrEqual(8);
  });

  it("scores lexical overlap deterministically", () => {
    const high = scoreOverlap("The Eiffel Tower is 330 metres tall.", "The Eiffel Tower is 330 metres tall including antennas.");
    const low = scoreOverlap("The Eiffel Tower is 330 metres tall.", "Bananas are yellow and grow in tropical climates.");
    expect(high).toBeGreaterThan(0.6);
    expect(low).toBeLessThan(0.2);
  });

  it("returns a well-formed run even when no sources are found", async () => {
    const run = await verifyClaims("The moon orbits the Earth roughly every 27 days at a steady pace.", { search: async () => [], timeBudgetMs: 2000 });
    expect(["completed", "failed"]).toContain(run.status);
    expect(Array.isArray(run.claims)).toBe(true);
    expect(typeof summarizeRun(run)).toBe("string");
    expect(run.verifiedCount).toBe(0);
  });

  it("verifies a claim against a live local source page (real fetch, real scoring)", async () => {
    // Claims are sentences containing a number, year, percentage, or attributive
    // phrase (see CLAIM_PATTERNS); this one overlaps strongly with the fixture.
    const claim = "Fixture heading appears on the fixture page in 2024 with deterministic content and a link to example.";
    const run = await verifyClaims(claim, {
      search: async () => [{ title: "Fixture Page", url: `${baseUrl}/` }],
      scrapeOptions: { allowPrivateHosts: true, forceStatic: true },
      timeBudgetMs: 3000,
      threshold: 0.2,
      maxClaims: 5,
    });
    expect(run.claims.length).toBeGreaterThanOrEqual(1);
    const verified = run.claims.filter((c) => c.status === "verified");
    expect(verified.length).toBeGreaterThanOrEqual(1);
    expect(run.sourceCount).toBeGreaterThanOrEqual(1);
    expect(verified[0]?.sources[0]?.url).toBe(`${baseUrl}/`);
  });
});
