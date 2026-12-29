// Web Push (RFC 8292 VAPID + RFC 8291 aes128gcm)

const crypto = require("node:crypto");
const { validatePushEndpoint } = require("./security");

const toBase64Url = (buf) => Buffer.from(buf).toString("base64url");
const fromBase64Url = (str) => Buffer.from(String(str || ""), "base64url");

const DEFAULT_VAPID_SUBJECT = "mailto:coach@endurance-coach.app";

function normalizeVapidSubject(subject) {
  const raw = String(subject || "").trim();
  if (!raw) return DEFAULT_VAPID_SUBJECT;
  if (/localhost|127\.0\.0\.1|\.local\b/i.test(raw)) return DEFAULT_VAPID_SUBJECT;
  if (!raw.startsWith("mailto:") && !raw.startsWith("https://")) return DEFAULT_VAPID_SUBJECT;
  return raw;
}

function generateVapidKeys() {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const priv = ecdh.getPrivateKey();
  const paddedPriv = priv.length < 32 ? Buffer.concat([Buffer.alloc(32 - priv.length), priv]) : priv;
  return {
    publicKey: toBase64Url(ecdh.getPublicKey()),
    privateKey: toBase64Url(paddedPriv),
  };
}

function buildVapidPrivateKey(publicKeyB64, privateKeyB64) {
  const pub = fromBase64Url(publicKeyB64);
  if (pub.length !== 65 || pub[0] !== 0x04) {
    throw new Error("Invalid VAPID public key.");
  }
  return crypto.createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(pub.subarray(1, 33)),
      y: toBase64Url(pub.subarray(33, 65)),
      d: privateKeyB64,
    },
    format: "jwk",
  });
}

function createVapidAuthHeader({ endpoint, subject, publicKey, privateKey, ttlSeconds = 12 * 3600 }) {
  const header = toBase64Url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const payload = toBase64Url(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
      sub: normalizeVapidSubject(subject),
    })
  );
  const input = `${header}.${payload}`;
  const sig = crypto.sign("sha256", Buffer.from(input), {
    key: buildVapidPrivateKey(publicKey, privateKey),
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${input}.${toBase64Url(sig)}, k=${publicKey}`;
}

function encryptWebPushPayload(subscription, payloadBuffer, { salt, serverEcdh } = {}) {
  const uaPublic = fromBase64Url(subscription?.keys?.p256dh);
  const authSecret = fromBase64Url(subscription?.keys?.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("Invalid subscription p256dh key.");
  }
  if (authSecret.length < 16) {
    throw new Error("Invalid subscription auth secret.");
  }

  const asEcdh = serverEcdh || crypto.createECDH("prime256v1");
  if (!serverEcdh) asEcdh.generateKeys();
  const asPublic = asEcdh.getPublicKey();
  const ecdhSecret = asEcdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", ecdhSecret, authSecret, keyInfo, 32));

  const contentSalt = salt || crypto.randomBytes(16);
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, contentSalt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, contentSalt, Buffer.from("Content-Encoding: nonce\0"), 12));

  const plaintext = Buffer.concat([Buffer.from(payloadBuffer), Buffer.from([0x02])]);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096, 0);
  return Buffer.concat([contentSalt, rs, Buffer.from([asPublic.length]), asPublic, encrypted]);
}

async function sendWebPush(subscription, payload, vapid, { ttl = 3600, urgency = "normal" } = {}) {
  if (!subscription?.endpoint) {
    throw new Error("Push subscription missing endpoint.");
  }
  const endpointCheck = await validatePushEndpoint(subscription.endpoint, { checkDns: true });
  if (!endpointCheck.ok) {
    throw new Error(endpointCheck.error || "Invalid push subscription endpoint.");
  }
  const safeEndpoint = endpointCheck.url.toString();
  const bytes = Buffer.from(typeof payload === "string" ? payload : JSON.stringify(payload), "utf8");
  const res = await fetch(safeEndpoint, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: createVapidAuthHeader({
        endpoint: safeEndpoint,
        subject: vapid.subject,
        publicKey: vapid.publicKey,
        privateKey: vapid.privateKey,
      }),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttl),
      Urgency: urgency,
    },
    body: encryptWebPushPayload(subscription, bytes),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.warn(`[push] Push service HTTP ${res.status}: ${errText.slice(0, 160)}`);
    const err = new Error(`Push delivery failed (HTTP ${res.status}).`);
    err.statusCode = res.status;
    throw err;
  }
  return { ok: true, status: res.status };
}

module.exports = {
  generateVapidKeys,
  normalizeVapidSubject,
  sendWebPush,
};
