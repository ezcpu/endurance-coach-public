// Auth, SSRF, CSRF, rate limiting, and atomic JSON write helpers.

const crypto = require("node:crypto");
const dns = require("node:dns/promises");
const fs = require("node:fs/promises");
const net = require("node:net");
const path = require("node:path");

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const DEFAULT_PUSH_HOST_PATTERNS = [
  "fcm.googleapis.com",
  "web.push.apple.com",
  "*.push.apple.com",
  "*.push.services.mozilla.com",
  "*.notify.windows.com",
  "*.push.samsungosp.com",
];

// Audit logging

function getClientIp(req) {
  const cfIp = String(req.headers?.["cf-connecting-ip"] || "").trim();
  if (cfIp && net.isIP(cfIp)) return cfIp;
  const addr = String(req.socket?.remoteAddress || "unknown").replace(/^::ffff:/, "");
  return addr || "unknown";
}

function auditLog(event, req, extra = {}) {
  const entry = {
    ts: new Date().toISOString(),
    event,
    ip: req ? getClientIp(req) : "system",
    method: req?.method || null,
    path: req?.url ? String(req.url).split("?")[0].slice(0, 160) : null,
    ...extra,
  };
  console.log(`[audit] ${JSON.stringify(entry)}`);
}

// Object key sanitization

function stripDangerousKeys(value, depth = 0) {
  if (depth > 20 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripDangerousKeys(item, depth + 1));
  }
  const clean = {};
  for (const key of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    clean[key] = stripDangerousKeys(value[key], depth + 1);
  }
  return clean;
}

// Atomic locked JSON writes

const writeQueues = new Map();

function writeJsonAtomic(filePath, data, { mode = 0o600 } = {}) {
  const key = path.resolve(filePath);
  const prev = writeQueues.get(key) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      const dir = path.dirname(key);
      await fs.mkdir(dir, { recursive: true });
      const uniqueSuffix = `${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
      const tmpPath = `${key}.${uniqueSuffix}`;
      const serialized = JSON.stringify(data, null, 2) + "\n";
      try {
        await fs.writeFile(tmpPath, serialized, { encoding: "utf8", mode });
        await fs.rename(tmpPath, key);
        await fs.chmod(key, mode).catch(() => {});
      } catch (err) {
        await fs.unlink(tmpPath).catch(() => {});
        throw err;
      }
    });
  writeQueues.set(key, next);
  return next;
}

// IP and outbound URL validation

function isPrivateOrReservedIpv4(ip) {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24 IETF
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && parts[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && parts[2] === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ipRaw) {
  const ip = String(ipRaw || "").trim().toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateOrReservedIpv4(ip);
  if (ver === 6) {
    if (ip === "::" || ip === "::1") return true;
    // IPv4-mapped IPv6 (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
    if (ip.startsWith("::ffff:")) {
      const tail = ip.slice(7);
      if (net.isIP(tail) === 4) return isPrivateOrReservedIpv4(tail);
      const hexParts = tail.split(":");
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const v4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return isPrivateOrReservedIpv4(v4);
        }
      }
      return true;
    }
    // Unique local (fc00::/7 -> fc.. or fd..), link-local (fe80::/10 -> fe8..feb), multicast (ff..)
    if (/^(fc|fd|fe[89ab]|ff)/i.test(ip)) return true;
    // 64:ff9b::/96 NAT64 well-known prefix
    if (ip.startsWith("64:ff9b:")) return true;
    return false;
  }
  return true;
}

function hostMatchesPattern(hostname, pattern) {
  const host = hostname.toLowerCase();
  const pat = pattern.toLowerCase().trim();
  if (!pat) return false;
  if (pat.startsWith("*.")) {
    const suffix = pat.slice(1); // includes leading dot
    return host.endsWith(suffix) && host.length > suffix.length;
  }
  return host === pat;
}

function getAllowedPushHostPatterns() {
  const extra = String(process.env.PUSH_ALLOWED_HOSTS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...DEFAULT_PUSH_HOST_PATTERNS, ...extra];
}

function validateHttpsUrlStructure(rawUrl, { maxLength = 2048 } = {}) {
  const str = String(rawUrl || "").trim();
  if (!str || str.length > maxLength) {
    return { ok: false, error: "URL is missing or too long." };
  }
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    return { ok: false, error: "Malformed URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Only HTTPS endpoints are permitted." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Embedded URL credentials are not permitted." };
  }
  if (parsed.port && parsed.port !== "443") {
    return { ok: false, error: "Non-standard ports are not permitted." };
  }
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    return { ok: false, error: "Local or internal hostnames are not permitted." };
  }
  if (net.isIP(hostname) !== 0) {
    return { ok: false, error: "Direct IP endpoints are not permitted." };
  }
  return { ok: true, url: parsed, hostname };
}

function validatePushEndpointSync(rawEndpoint) {
  const base = validateHttpsUrlStructure(rawEndpoint);
  if (!base.ok) return base;
  const patterns = getAllowedPushHostPatterns();
  if (!patterns.some((p) => hostMatchesPattern(base.hostname, p))) {
    return { ok: false, error: "Push endpoint host is not in the allowed Web Push provider list." };
  }
  return base;
}

async function assertPublicDnsResolution(hostname) {
  let records;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error("Could not resolve endpoint hostname.");
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error("Endpoint hostname returned no DNS records.");
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error("Endpoint resolves to a blocked private or reserved IP address.");
    }
  }
}

async function validatePushEndpoint(rawEndpoint, { checkDns = true } = {}) {
  const base = validatePushEndpointSync(rawEndpoint);
  if (!base.ok) return base;
  if (checkDns) {
    try {
      await assertPublicDnsResolution(base.hostname);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }
  return base;
}

function validateGarminBaseUrl(rawUrl, fallbackUrl) {
  const candidate = String(rawUrl || "").trim() || fallbackUrl;
  const check = validateHttpsUrlStructure(candidate, { maxLength: 512 });
  if (!check.ok) {
    return { ok: false, error: check.error };
  }
  const allowedHosts = ["personal.connectapi.garmin.com", "*.garmin.com"];
  if (!allowedHosts.some((p) => hostMatchesPattern(check.hostname, p))) {
    return { ok: false, error: "GARMIN_API_BASE_URL must point to an official garmin.com HTTPS host." };
  }
  return { ok: true, baseUrl: check.url.origin };
}

// CSRF and origin checks

function parseAllowedOrigins(req) {
  const allowed = new Set();
  const extra = String(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const item of extra) {
    try {
      allowed.add(new URL(item).origin.toLowerCase());
    } catch {
      // Ignore malformed entry
    }
  }

  const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
  const host = forwardedHost || String(req.headers.host || "").trim();
  if (host && !/[\s/@\\]/.test(host)) {
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
    if (forwardedProto === "https" || forwardedProto === "http") {
      allowed.add(`${forwardedProto}://${host}`.toLowerCase());
    } else {
      allowed.add(`https://${host}`.toLowerCase());
      allowed.add(`http://${host}`.toLowerCase());
    }
  }
  return allowed;
}

function validateCsrfAndContentType(req, { requireJsonContentType = false } = {}) {
  const method = String(req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return { ok: true };
  }

  const fetchSite = String(req.headers["sec-fetch-site"] || "").trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return { ok: false, statusCode: 403, reason: "csrf_sec_fetch_site", error: "Cross-site requests are not allowed." };
  }

  const allowedOrigins = parseAllowedOrigins(req);
  const originHeader = String(req.headers.origin || "").trim();
  if (originHeader) {
    let originNorm = "";
    try {
      originNorm = new URL(originHeader).origin.toLowerCase();
    } catch {
      return { ok: false, statusCode: 403, reason: "csrf_bad_origin", error: "Invalid Origin header." };
    }
    if (!allowedOrigins.has(originNorm)) {
      return { ok: false, statusCode: 403, reason: "csrf_origin_mismatch", error: "Cross-origin requests are not allowed." };
    }
  } else {
    const refererHeader = String(req.headers.referer || "").trim();
    if (refererHeader) {
      let refOrigin = "";
      try {
        refOrigin = new URL(refererHeader).origin.toLowerCase();
      } catch {
        return { ok: false, statusCode: 403, reason: "csrf_bad_referer", error: "Invalid Referer header." };
      }
      if (!allowedOrigins.has(refOrigin)) {
        return { ok: false, statusCode: 403, reason: "csrf_referer_mismatch", error: "Cross-origin requests are not allowed." };
      }
    }
  }

  // Reject simple form and plain-text Content-Types on mutations
  const contentType = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (
    contentType === "application/x-www-form-urlencoded" ||
    contentType === "multipart/form-data" ||
    contentType === "text/plain"
  ) {
    return {
      ok: false,
      statusCode: 415,
      reason: "blocked_simple_content_type",
      error: "Content-Type must be application/json.",
    };
  }

  const contentLength = Number(req.headers["content-length"] || 0);
  const hasTransferEncoding = Boolean(req.headers["transfer-encoding"]);
  const hasBody = (Number.isFinite(contentLength) && contentLength > 0) || hasTransferEncoding;
  if (requireJsonContentType || hasBody) {
    if (contentType !== "application/json") {
      return {
        ok: false,
        statusCode: 415,
        reason: "invalid_content_type",
        error: "Content-Type must be application/json.",
      };
    }
  }

  return { ok: true };
}

// Cloudflare Access JWT and Bearer token auth

function parseCookies(cookieHeader) {
  const out = Object.create(null);
  const raw = String(cookieHeader || "");
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && !DANGEROUS_KEYS.has(k)) {
      out[k] = v;
    }
  }
  return out;
}

function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function normalizeTeamDomain(raw) {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "https:") return "";
    return u.origin;
  } catch {
    return "";
  }
}

const jwksCache = new Map(); // certsUrl -> { keys: [], fetchedAt: number }
const JWKS_TTL_MS = 15 * 60 * 1000;

async function fetchJwksKeys(certsUrl, { forceRefresh = false } = {}) {
  const cached = jwksCache.get(certsUrl);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS) {
    return cached.keys;
  }
  const res = await fetch(certsUrl, {
    method: "GET",
    headers: { Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`JWKS fetch failed (${res.status})`);
  }
  const data = await res.json();
  const keys = Array.isArray(data?.keys) ? data.keys : [];
  jwksCache.set(certsUrl, { keys, fetchedAt: Date.now() });
  return keys;
}

async function verifyJwtWithJwks(token, { issuer, audiences, certsUrl, allowedEmails = [], keysOverride = null }) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) {
    return { ok: false, reason: "jwt_malformed" };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "jwt_decode_failed" };
  }

  if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    return { ok: false, reason: "jwt_invalid_header" };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const skewSec = 60;
  if (typeof payload?.exp !== "number" || nowSec >= payload.exp + skewSec) {
    return { ok: false, reason: "jwt_expired" };
  }
  if (typeof payload?.nbf === "number" && nowSec + skewSec < payload.nbf) {
    return { ok: false, reason: "jwt_not_yet_valid" };
  }

  if (issuer) {
    const tokenIss = String(payload.iss || "").replace(/\/+$/, "");
    if (tokenIss !== issuer.replace(/\/+$/, "")) {
      return { ok: false, reason: "jwt_issuer_mismatch" };
    }
  }

  const tokenAuds = Array.isArray(payload.aud) ? payload.aud.map(String) : [String(payload.aud || "")];
  if (!audiences.some((aud) => tokenAuds.includes(aud))) {
    return { ok: false, reason: "jwt_audience_mismatch" };
  }

  if (allowedEmails.length > 0) {
    const email = String(payload.email || "").trim().toLowerCase();
    if (!email || !allowedEmails.includes(email)) {
      return { ok: false, reason: "jwt_email_not_allowed" };
    }
  }

  let keys = Array.isArray(keysOverride) ? keysOverride : await fetchJwksKeys(certsUrl, { forceRefresh: false });
  let jwk = keys.find((k) => k && k.kid === header.kid && k.kty === "RSA");
  if (!jwk && !keysOverride) {
    keys = await fetchJwksKeys(certsUrl, { forceRefresh: true });
    jwk = keys.find((k) => k && k.kid === header.kid && k.kty === "RSA");
  }
  if (!jwk) {
    return { ok: false, reason: "jwt_unknown_kid" };
  }

  let pubKey;
  try {
    pubKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  } catch {
    return { ok: false, reason: "jwt_invalid_jwk" };
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
  const signature = Buffer.from(sigB64, "base64url");
  const valid = crypto.verify("RSA-SHA256", signingInput, pubKey, signature);
  if (!valid) {
    return { ok: false, reason: "jwt_bad_signature" };
  }

  return { ok: true, identity: payload.email || payload.sub || "cf-access-user" };
}

function getAuthConfig(env = process.env) {
  const rawDomain = String(env.CF_ACCESS_TEAM_DOMAIN || "").trim();
  const teamDomain = normalizeTeamDomain(rawDomain);
  const audiences = String(env.CF_ACCESS_AUD || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedEmails = String(env.CF_ACCESS_ALLOWED_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const appToken = String(env.APP_ACCESS_TOKEN || "").trim();
  const requireAuth = String(env.REQUIRE_AUTH || "").trim().toLowerCase() === "true";

  const hasAnyCfConfig = Boolean(rawDomain || audiences.length > 0);
  const cfConfigured = Boolean(teamDomain && audiences.length > 0);
  const cfMisconfigured = hasAnyCfConfig && !cfConfigured;

  return {
    teamDomain,
    certsUrl: teamDomain ? `${teamDomain}/cdn-cgi/access/certs` : "",
    audiences,
    allowedEmails,
    appToken,
    requireAuth,
    cfConfigured,
    cfMisconfigured,
  };
}

async function authenticateRequest(req, { env = process.env, keysOverride = null } = {}) {
  const cfg = getAuthConfig(env);

  if (cfg.cfMisconfigured) {
    return {
      ok: false,
      statusCode: 503,
      reason: "cf_access_misconfigured",
      error: "Authentication is misconfigured on the server.",
    };
  }

  const authEnabled = cfg.cfConfigured || Boolean(cfg.appToken) || cfg.requireAuth;
  if (!authEnabled) {
    return { ok: true, identity: "local-unauthenticated", authMode: "none" };
  }

  // Optional static Bearer token (timing-safe)
  if (cfg.appToken) {
    const authHeader = String(req.headers.authorization || "");
    if (authHeader.startsWith("Bearer ")) {
      const provided = authHeader.slice(7).trim();
      if (timingSafeStringEqual(provided, cfg.appToken)) {
        return { ok: true, identity: "bearer-token", authMode: "bearer" };
      }
      return { ok: false, statusCode: 401, reason: "invalid_bearer_token", error: "Unauthorized." };
    }
  }

  // Cloudflare Access JWT verification
  if (cfg.cfConfigured) {
    const headerJwt = String(req.headers["cf-access-jwt-assertion"] || "").trim();
    const cookies = parseCookies(req.headers.cookie);
    const jwt = headerJwt || String(cookies.CF_Authorization || "").trim();
    if (!jwt) {
      return { ok: false, statusCode: 401, reason: "missing_cf_access_jwt", error: "Authentication required." };
    }
    try {
      const verified = await verifyJwtWithJwks(jwt, {
        issuer: cfg.teamDomain,
        audiences: cfg.audiences,
        certsUrl: cfg.certsUrl,
        allowedEmails: cfg.allowedEmails,
        keysOverride,
      });
      if (!verified.ok) {
        return { ok: false, statusCode: 401, reason: verified.reason, error: "Unauthorized." };
      }
      return { ok: true, identity: verified.identity, authMode: "cloudflare-access" };
    } catch (err) {
      console.warn("[auth] Cloudflare Access JWKS verification error:", err.message);
      return { ok: false, statusCode: 503, reason: "cf_jwks_unavailable", error: "Authentication verification unavailable." };
    }
  }

  return { ok: false, statusCode: 401, reason: "auth_required_no_provider", error: "Authentication required." };
}

// Per-IP rate limiter

function createRateLimiter({ maxEntries = 2000 } = {}) {
  const buckets = new Map();

  function prune(now) {
    if (buckets.size <= maxEntries) return;
    for (const [k, entry] of buckets.entries()) {
      if (now > entry.resetAt) buckets.delete(k);
    }
    while (buckets.size > maxEntries) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  return function checkRateLimit(req, bucketName, maxRequests, windowMs) {
    const now = Date.now();
    prune(now);
    const clientIp = getClientIp(req);
    const key = `${bucketName}:${clientIp}`;
    const entry = buckets.get(key);
    if (!entry || now > entry.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (entry.count >= maxRequests) return false;
    entry.count += 1;
    return true;
  };
}

// Push subscription key validation

function validatePushSubscriptionKeys(keys) {
  if (!keys || typeof keys !== "object") {
    return { ok: false, error: "Push subscription keys are missing." };
  }
  const p256dhStr = String(keys.p256dh || "").trim();
  const authStr = String(keys.auth || "").trim();
  if (!p256dhStr || p256dhStr.length > 256 || !authStr || authStr.length > 128) {
    return { ok: false, error: "Invalid push subscription key format." };
  }
  const pub = Buffer.from(p256dhStr, "base64url");
  const auth = Buffer.from(authStr, "base64url");
  if (pub.length !== 65 || pub[0] !== 0x04) {
    return { ok: false, error: "Invalid subscription p256dh public key." };
  }
  if (auth.length < 16 || auth.length > 32) {
    return { ok: false, error: "Invalid subscription auth secret." };
  }
  return { ok: true, p256dh: p256dhStr, auth: authStr };
}

module.exports = {
  auditLog,
  stripDangerousKeys,
  writeJsonAtomic,
  validatePushEndpoint,
  validateGarminBaseUrl,
  validateCsrfAndContentType,
  getAuthConfig,
  authenticateRequest,
  createRateLimiter,
  validatePushSubscriptionKeys,
};
