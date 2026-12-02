import crypto from "node:crypto";

const JWT_HEADER = { alg: "HS256", typ: "JWT" };
const JWT_ISSUER = "pingme";
const JWT_AUDIENCE = "pingme-app";

function getJwtSecret() {
  const secret =
    process.env.JWT_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!secret) {
    throw new Error(
      "Missing JWT signing secret (set JWT_SECRET or SUPABASE_SERVICE_ROLE_KEY)."
    );
  }

  return secret;
}

function encodeBase64UrlJson(value) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeBase64UrlJson(segment) {
  if (!segment || typeof segment !== "string") return null;
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * Signs an RFC 7519 HS256 JSON Web Token (`header.payload.signature`).
 */
export function signJwt(
  claims,
  { expiresInSeconds = 7 * 24 * 60 * 60, issuer = JWT_ISSUER, audience = JWT_AUDIENCE } = {}
) {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    ...claims,
    iss: issuer,
    aud: audience,
    iat: nowSec,
    exp: nowSec + Math.max(1, Math.floor(expiresInSeconds)),
    jti: claims?.jti || crypto.randomUUID(),
  };

  const encodedHeader = encodeBase64UrlJson(JWT_HEADER);
  const encodedPayload = encodeBase64UrlJson(payload);
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signature = crypto
    .createHmac("sha256", getJwtSecret())
    .update(signingInput)
    .digest("base64url");

  return `${signingInput}.${signature}`;
}

/**
 * Verifies an HS256 JWT signature, algorithm header, issuer, audience, and expiration.
 */
export function verifyJwt(
  token,
  { expectedRole = null, issuer = JWT_ISSUER, audience = JWT_AUDIENCE } = {}
) {
  if (!token || typeof token !== "string") return null;

  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedPayload, signature] = parts;
  if (!encodedHeader || !encodedPayload || !signature) return null;

  const header = decodeBase64UrlJson(encodedHeader);
  if (!header || header.alg !== "HS256" || header.typ !== "JWT") {
    return null;
  }

  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSig = crypto
    .createHmac("sha256", getJwtSecret())
    .update(signingInput)
    .digest("base64url");

  const sigBuf = Buffer.from(signature, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length === 0 || sigBuf.length !== expectedBuf.length) {
    return null;
  }
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  const payload = decodeBase64UrlJson(encodedPayload);
  if (!payload || typeof payload !== "object") return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    return null;
  }
  if (typeof payload.nbf === "number" && payload.nbf > nowSec) {
    return null;
  }
  if (issuer && payload.iss !== issuer) {
    return null;
  }
  if (audience && payload.aud !== audience) {
    return null;
  }
  if (expectedRole && payload.role !== expectedRole) {
    return null;
  }

  return payload;
}

/**
 * Extracts a JWT from an `Authorization: Bearer <token>` header.
 */
export function extractBearerToken(headerValue) {
  if (!headerValue || typeof headerValue !== "string") return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  return match?.[1]?.trim() || null;
}
