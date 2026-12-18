import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { getDb, getSettings, rpcFirst } from "./_db.js";
import { HttpError } from "./_http.js";

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const LEGACY_SALT = "edgeone-links-salt-2026";

export const ACCOUNT_COLUMNS = "id,username,password_hash,role,auth_version,totp_secret,totp_enabled,created_at,updated_at";
export const PASSKEY_COLUMNS = "id,account_id,credential_id,public_key,counter,transports,device_type,backed_up,name,created_at,last_used_at";

function jwtKey(env) {
  if (!env?.LINKS_SECRET_KEY) {
    throw new HttpError(500, "服务端密钥未配置");
  }
  return new Uint8Array(
    crypto.hkdfSync(
      "sha256",
      Buffer.from(env.LINKS_SECRET_KEY),
      Buffer.alloc(0),
      Buffer.from("edgeone-links/admin-jwt/v1"),
      32
    )
  );
}

export function mapAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    passwordHash: row["password_hash"] || "",
    role: row.role || "user",
    authVersion: Number(row.auth_version || 1),
    totpSecret: row.totp_secret || "",
    totpEnabled: Boolean(row.totp_enabled),
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null
  };
}

export function mapPasskey(row) {
  if (!row) return null;
  return {
    id: row.id,
    accountId: row.account_id,
    credentialId: row.credential_id,
    publicKey: row.public_key,
    counter: Number(row.counter || 0),
    transports: Array.isArray(row.transports) ? row.transports : [],
    deviceType: row.device_type || "singleDevice",
    backedUp: Boolean(row.backed_up),
    name: row.name || "Passkey",
    createdAt: row.created_at || null,
    lastUsedAt: row.last_used_at || null
  };
}

export function publicAccount(account) {
  return {
    id: account.id,
    username: account.username,
    role: account.role,
    totpEnabled: Boolean(account.totpEnabled)
  };
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password), salt, 32, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function verifyPassword(password, storedHash) {
  if (!storedHash) return { ok: false, needsUpgrade: false };
  if (storedHash.startsWith("scrypt$")) {
    try {
      const [, n, r, p, salt, hash] = storedHash.split("$");
      const derived = crypto.scryptSync(String(password), Buffer.from(salt, "base64url"), 32, {
        N: Number(n),
        r: Number(r),
        p: Number(p)
      });
      return { ok: safeEqual(derived.toString("base64url"), hash), needsUpgrade: false };
    } catch {
      return { ok: false, needsUpgrade: false };
    }
  }
  const salted = crypto.createHash("sha256").update(String(password) + LEGACY_SALT).digest("hex");
  const plain = crypto.createHash("sha256").update(String(password)).digest("hex");
  const ok = safeEqual(salted, storedHash) || safeEqual(plain, storedHash);
  return { ok, needsUpgrade: ok };
}

async function signToken(env, claims, expires) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(jwtKey(env));
}

async function readToken(env, token) {
  try {
    const { payload } = await jwtVerify(token, jwtKey(env), { algorithms: ["HS256"] });
    return payload;
  } catch {
    return null;
  }
}

export async function issueToken(env, account) {
  return signToken(env, { typ: "session", sub: account.id, ver: Number(account.authVersion || 1) }, "7d");
}

export async function verifyToken(env, token) {
  const payload = await readToken(env, token);
  if (!payload || payload.typ !== "session" || !payload.sub) return null;
  return payload;
}

export async function issueTwoFactorToken(env, account) {
  return signToken(env, { typ: "2fa", sub: account.id, ver: Number(account.authVersion || 1) }, "5m");
}

export async function verifyTwoFactorToken(env, token) {
  const payload = await readToken(env, token);
  if (!payload || payload.typ !== "2fa" || !payload.sub) return null;
  return payload;
}

export async function issueChallengeToken(env, claims) {
  return signToken(env, { ...claims, typ: "challenge" }, "5m");
}

export async function verifyChallengeToken(env, token, kind) {
  const payload = await readToken(env, token);
  if (!payload || payload.typ !== "challenge" || payload.kind !== kind) return null;
  return payload;
}

export async function getAccountById(db, id) {
  const { data, error } = await db
    .from("accounts")
    .select(ACCOUNT_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return mapAccount(data);
}

export async function getAccountByUsername(db, username) {
  const data = await rpcFirst(db, "get_account_by_username", { p_username: username });
  return mapAccount(data);
}

export function extractToken(request) {
  const header = request.headers.get("authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : header.trim();
}

export async function requireAuth(context) {
  const token = extractToken(context.request);
  if (!token) throw new HttpError(401, "请先登录");
  const payload = await verifyToken(context.env, token);
  if (!payload) throw new HttpError(401, "登录已失效，请重新登录");
  const db = getDb(context.env);
  const account = await getAccountById(db, payload.sub);
  if (!account || Number(payload.ver) !== account.authVersion) {
    throw new HttpError(401, "登录已失效，请重新登录");
  }
  const settings = await getSettings(db);
  return { db, account, settings: settings.data };
}

export async function requireAdmin(context) {
  const auth = await requireAuth(context);
  if (auth.account.role !== "admin") {
    throw new HttpError(403, "需要管理员权限");
  }
  return auth;
}

export async function verifyTurnstile(token, secret, clientIp) {
  if (!token || !secret) return false;
  try {
    const form = new URLSearchParams({ secret, response: token });
    if (clientIp) form.set("remoteip", clientIp);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(8000)
    });
    const outcome = await res.json();
    return Boolean(outcome.success);
  } catch {
    return false;
  }
}
