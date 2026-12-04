import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const options = { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 };
export const MAX_PASSWORD_BYTES = 256;

export function deriveKey(password, salt) {
  return derive(password, salt, 32, options);
}

export function parseVerifier(value) {
  if (typeof value !== "string") return null;
  const match = /^scrypt-v1:([0-9a-f]{32}):([0-9a-f]{64})$/.exec(value);
  if (!match || match[0] !== value) return null;
  return {
    salt: Buffer.from(match[1], "hex"),
    key: Buffer.from(match[2], "hex"),
  };
}

export async function verifyPassword(password, verifier) {
  if (
    typeof password !== "string" ||
    password.length === 0 ||
    Buffer.byteLength(password) > MAX_PASSWORD_BYTES ||
    !Buffer.isBuffer(verifier?.salt) ||
    verifier.salt.length !== 16 ||
    !Buffer.isBuffer(verifier.key) ||
    verifier.key.length !== 32
  )
    return false;
  const actual = await deriveKey(password, verifier.salt);
  return timingSafeEqual(actual, verifier.key);
}

export const SESSION_COOKIE_NAME = "__Host-pme_admin";
export const SESSION_MAX_AGE = 1800;

function validSessionSecrets(key, verifierValue) {
  return (
    Buffer.isBuffer(key) &&
    key.length === 32 &&
    typeof verifierValue === "string" &&
    verifierValue.length > 0
  );
}

function sessionMac(body, key, verifierValue) {
  return createHmac("sha256", key)
    .update(body)
    .update("\0")
    .update(verifierValue)
    .digest();
}

export function issueSession(key, verifierValue, nowSeconds) {
  if (!validSessionSecrets(key, verifierValue))
    throw new TypeError("Invalid session secrets");
  if (
    !Number.isSafeInteger(nowSeconds) ||
    nowSeconds < 0 ||
    nowSeconds > 9999999999
  ) {
    throw new RangeError("Invalid session timestamp");
  }
  const iat = String(nowSeconds).padStart(10, "0");
  const body = `v1.${iat}.${randomBytes(16).toString("hex")}`;
  return `${body}.${sessionMac(body, key, verifierValue).toString("hex")}`;
}

export function verifySession(token, key, verifierValue, nowSeconds) {
  if (
    typeof token !== "string" ||
    !validSessionSecrets(key, verifierValue) ||
    !Number.isSafeInteger(nowSeconds)
  )
    return false;
  const match = /^(v1\.([0-9]{10})\.[0-9a-f]{32})\.([0-9a-f]{64})$/.exec(token);
  if (!match || match[0] !== token) return false;
  const [, body, iat, mac] = match;
  const age = nowSeconds - Number(iat);
  if (age < 0 || age >= SESSION_MAX_AGE) return false;
  return timingSafeEqual(
    sessionMac(body, key, verifierValue),
    Buffer.from(mac, "hex"),
  );
}

export function readSessionCookie(header) {
  if (typeof header !== "string") return null;
  const prefix = `${SESSION_COOKIE_NAME}=`;
  let value = null;
  for (const part of header.split(";")) {
    const pair = part.replace(/^[ \t]+/, "");
    if (!pair.startsWith(prefix)) continue;
    if (value !== null) return null;
    value = pair.slice(prefix.length);
  }
  return value || null;
}
