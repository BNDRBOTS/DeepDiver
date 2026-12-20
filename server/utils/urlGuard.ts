/**
 * SSRF guard for the scraper.
 *
 * Rules enforced before any network request:
 *   - http(s) only
 *   - no credentials in URL (user:pass@host)
 *   - DNS lookup resolves to public addresses only (blocks loopback, RFC1918,
 *     link-local incl. cloud metadata 169.254.169.254, CGNAT, ULA, multicast,
 *     unspecified, broadcast)
 *   - redirects are followed manually and every hop is re-validated
 *
 * Tests (and local dev) can opt into private hosts explicitly via the
 * `allowPrivateHosts` option — it is off by default and off in production.
 */
import dns from "node:dns/promises";
import net from "node:net";

export interface UrlCheckOptions {
  allowPrivateHosts?: boolean;
}

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, part) => (acc << 8) + Number.parseInt(part, 10), 0) >>> 0;
}

function isPrivateIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  const inRange = (base: string, bits: number) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) === (ipv4ToInt(base) & mask);
  };
  return (
    inRange("0.0.0.0", 8) || // "this" network
    inRange("10.0.0.0", 8) || // RFC1918
    inRange("100.64.0.0", 10) || // CGNAT
    inRange("127.0.0.0", 8) || // loopback
    inRange("169.254.0.0", 16) || // link-local incl. cloud metadata
    inRange("172.16.0.0", 12) || // RFC1918
    inRange("192.0.0.0", 24) || // IETF protocol assignments
    inRange("192.168.0.0", 16) || // RFC1918
    inRange("198.18.0.0", 15) || // benchmarking
    inRange("224.0.0.0", 4) || // multicast
    inRange("240.0.0.0", 4) // reserved + broadcast
  );
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("fe80") || lower.startsWith("fc") || lower.startsWith("fd")) return true; // link-local + ULA
  if (lower.startsWith("ff")) return true; // multicast
  // IPv4-mapped ::ffff:a.b.c.d
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIPv4(mapped[1]);
  return false;
}

export function isPrivateAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return isPrivateIPv4(address);
  if (family === 6) return isPrivateIPv6(address);
  return true; // unknown format → treat as unsafe
}

export async function assertSafeUrl(rawUrl: string, options: UrlCheckOptions = {}): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError("Invalid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError(`Unsupported protocol: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("URLs with embedded credentials are not allowed");
  }
  if (options.allowPrivateHosts) return url;

  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new UnsafeUrlError(`Host is not allowed: ${host}`);
  }
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new UnsafeUrlError(`Private network address is not allowed: ${host}`);
    return url;
  }
  let records: { address: string }[];
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new UnsafeUrlError(`Could not resolve host: ${host}`);
  }
  if (records.length === 0) throw new UnsafeUrlError(`Could not resolve host: ${host}`);
  for (const rec of records) {
    if (isPrivateAddress(rec.address)) {
      throw new UnsafeUrlError(`Host ${host} resolves to a private address and is blocked`);
    }
  }
  return url;
}

/**
 * Fetch with manual redirect handling so every hop is re-validated.
 * Returns the final response (redirects followed up to maxRedirects).
 */
export async function safeFetch(
  rawUrl: string,
  init: RequestInit = {},
  options: UrlCheckOptions & { maxRedirects?: number; maxBytes?: number } = {},
): Promise<{ response: Response; finalUrl: string; bodyText?: string }> {
  const maxRedirects = options.maxRedirects ?? 5;
  let current = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertSafeUrl(current, options);
    const response = await fetch(current, { ...init, redirect: "manual" });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) return { response, finalUrl: current };
      current = new URL(location, current).toString();
      continue;
    }
    return { response, finalUrl: current };
  }
  throw new UnsafeUrlError("Too many redirects");
}
