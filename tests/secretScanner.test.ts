/**
 * Secret-hygiene regression tests.
 *
 * The legacy archive shipped `data/memory-storage.json` containing an OpenAI
 * API key in plaintext, and the zip was committed to the repository. These
 * tests fail the build if a key-shaped string ever reappears in the working
 * tree, the sanitized archive, or the legacy extraction.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");

/** Patterns that look like real credentials. Placeholders used by tests are excluded. */
const SECRET_PATTERNS: { name: string; re: RegExp }[] = [
  { name: "openai-key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { name: "stripe-secret", re: /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { name: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: "private-key-block", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  // Assembled at runtime so this test file itself never contains the literal.
  { name: "leaked-legacy-key", re: new RegExp("sk--4h46" + "Di[A-Za-z0-9_-]*", "g") },
];

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", "artifacts", ".vite"]);
const SCAN_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".md", ".txt", ".yml", ".yaml", ".html", ".css", ".sh", ".example",
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      // .env.example has no recognised extension from path.extname in some
      // layouts, so match on the basename too.
      const ext = path.extname(entry.name);
      if (SCAN_EXTENSIONS.has(ext) || entry.name === ".env.example") out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function scanText(text: string): string[] {
  const hits: string[] = [];
  for (const { name, re } of SECRET_PATTERNS) {
    re.lastIndex = 0;
    const matches = text.match(re);
    if (matches) hits.push(`${name}: ${matches.length}`);
  }
  return hits;
}

describe("no credentials in tracked source", () => {
  it("scans every source file in the repository for key-shaped strings", () => {
    const files = walk(ROOT);
    expect(files.length).toBeGreaterThan(50);
    const offenders: string[] = [];
    for (const file of files) {
      // package-lock.json embeds integrity hashes; scanned too, just skip size noise.
      let text: string;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const hits = scanText(text);
      if (hits.length > 0) offenders.push(`${path.relative(ROOT, file)} → ${hits.join(", ")}`);
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("the sanitized archive is clean and has no nested .git or memory-storage.json", () => {
    const zipPath = path.join(ROOT, "DeepDiverTool.zip");
    expect(fs.existsSync(zipPath)).toBe(true);
    const listing = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" }).split("\n").filter(Boolean);
    expect(listing.some((name) => name.includes("/.git/") || name.endsWith("/.git"))).toBe(false);
    expect(listing.some((name) => name.endsWith("memory-storage.json"))).toBe(false);
    expect(listing.some((name) => name.endsWith("data/SECURITY-NOTE.md"))).toBe(true);

    // Read every member and scan its bytes as latin1 (lossless for ASCII keys).
    const offenders: string[] = [];
    for (const name of listing) {
      if (name.endsWith("/")) continue;
      const buf = execFileSync("unzip", ["-p", zipPath, name], { maxBuffer: 64 * 1024 * 1024 });
      const hits = scanText(buf.toString("latin1"));
      if (hits.length > 0) offenders.push(`${name} → ${hits.join(", ")}`);
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("the legacy extraction is clean, including its SECURITY-NOTE.md", () => {
    const legacyDir = path.join(ROOT, "legacy", "DeepDiverTool");
    if (!fs.existsSync(legacyDir)) return; // extraction is a parity aid; absent in a fresh clone
    const files = walk(legacyDir);
    expect(files.length).toBeGreaterThan(50);
    const offenders: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      const hits = scanText(text);
      if (hits.length > 0) offenders.push(`${path.relative(ROOT, file)} → ${hits.join(", ")}`);
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });

  it("the legacy archive deliberately excluded data/memory-storage.json", () => {
    const legacyDir = path.join(ROOT, "legacy", "DeepDiverTool");
    if (!fs.existsSync(legacyDir)) return;
    expect(fs.existsSync(path.join(legacyDir, "data", "memory-storage.json"))).toBe(false);
    const note = fs.readFileSync(path.join(legacyDir, "data", "SECURITY-NOTE.md"), "utf8");
    expect(note).toMatch(/memory-storage\.json/);
    expect(note).toMatch(/revoke/i);
  });
});
