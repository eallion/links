import crypto from "node:crypto";
import { z } from "zod";
import { HttpError } from "./_http.js";
import { extractDomain, normalizeMirror } from "./_avatar.js";

const linkStatus = z.enum(["active", "hidden"]);
const avatarTypes = z.enum(["gravatar", "url", "blob"]);
const unionIconTypes = z.enum(["url", "blob"]);

const linkOptional = {
  author: z.string().trim().max(200).optional(),
  protocol: z.string().trim().max(32).optional(),
  description: z.string().trim().max(2000).optional(),
  avatarType: avatarTypes.optional(),
  avatar: z.string().trim().max(2000).optional(),
  avatarUrl: z.string().trim().max(2000).optional(),
  favicon: z.string().trim().max(2000).optional(),
  status: linkStatus.optional(),
  pinned: z.boolean().optional(),
  order: z.coerce.number().int().optional()
};

export const linkCreateSchema = z.object({
  id: z.string().trim().min(1).max(128).optional(),
  title: z.string().trim().min(1, "请填写网站名称").max(200),
  url: z.string().trim().min(1, "请填写网站地址").max(2000),
  ...linkOptional
});

export const linkUpdateSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1).max(200).optional(),
  url: z.string().trim().min(1).max(2000).optional(),
  ...linkOptional
});

const unionOptional = {
  officialUrl: z.string().trim().max(2000).optional(),
  websiteIcon: z.string().trim().max(2000).optional(),
  description: z.string().trim().max(2000).optional(),
  iconType: unionIconTypes.optional(),
  iconLight: z.string().trim().max(2000).optional(),
  iconDark: z.string().trim().max(2000).optional(),
  status: linkStatus.optional(),
  order: z.coerce.number().int().optional()
};

export const unionCreateSchema = z.object({
  id: z.string().trim().min(1).max(128).optional(),
  name: z.string().trim().min(1, "请填写联盟名称").max(200),
  url: z.string().trim().min(1, "请填写联盟链接").max(2000),
  ...unionOptional
});

export const unionUpdateSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1).max(200).optional(),
  url: z.string().trim().min(1).max(2000).optional(),
  ...unionOptional
});

export const settingsSchema = z.object({
  siteTitle: z.string().trim().max(200).optional(),
  siteDescription: z.string().trim().max(1000).optional(),
  gravatarMirror: z.string().trim().max(255).optional(),
  favicon: z.string().trim().max(2000).optional(),
  shuffleEnabled: z.boolean().optional(),
  turnstileEnabled: z.boolean().optional(),
  turnstileSiteKey: z.string().trim().max(255).optional(),
  turnstileSecretKey: z.string().trim().max(255).optional(),
  registrationEnabled: z.boolean().optional()
});

export const usernameSchema = z.string()
  .trim()
  .min(2, "账号名至少 2 个字符")
  .max(32, "账号名最多 32 个字符")
  .regex(/^[A-Za-z0-9_.-]+$/, "账号名只能包含英文字母、数字、点、下划线或连字符");

export const loginSchema = z.object({
  action: z.string().optional(),
  username: z.string().trim().max(64).optional(),
  password: z.string().max(500).optional(),
  oldPassword: z.string().max(500).optional(),
  newPassword: z.string().max(500).optional(),
  turnstileToken: z.string().max(4096).optional(),
  totpCode: z.string().trim().max(12).optional(),
  code: z.string().trim().max(12).optional(),
  twoFactorToken: z.string().max(4096).optional(),
  challengeToken: z.string().max(4096).optional(),
  response: z.any().optional(),
  name: z.string().trim().max(64).optional(),
  id: z.string().trim().max(64).optional(),
  role: z.enum(["admin", "user"]).optional()
});

export function parse(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) {
    const message = result.error.issues.map((item) => item.message).join("；");
    throw new HttpError(400, message || "请求参数无效");
  }
  return result.data;
}

function toIso(value) {
  if (value === undefined || value === null || value === "") return new Date().toISOString();
  const input = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  const d = new Date(input);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function normalizeUrlKey(url) {
  return String(url || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
}

function inferAvatarType(rawAvatar, specifiedType) {
  const valid = ["gravatar", "url", "blob"];
  const type = valid.includes(specifiedType) ? specifiedType : "";
  if (type === "gravatar" || type === "blob") return type;
  if (type === "url" && rawAvatar && !/\/avatar\/[a-f0-9]{32,64}/i.test(rawAvatar) && !rawAvatar.includes("@") && !/^[1-9]\d{4,11}$/.test(rawAvatar) && !/^[a-f0-9]{32,64}$/i.test(rawAvatar) && (rawAvatar.startsWith("http://") || rawAvatar.startsWith("https://"))) {
    return "url";
  }
  if (!rawAvatar) return type || "gravatar";
  if (/\/avatar\/([a-f0-9]{32,64})/i.test(rawAvatar)) return "gravatar";
  if (rawAvatar.includes("@") || /^[1-9]\d{4,11}$/.test(rawAvatar) || /^[a-f0-9]{32,64}$/i.test(rawAvatar)) return "gravatar";
  if (rawAvatar.startsWith("avatars/") || rawAvatar.startsWith("favicons/") || rawAvatar.startsWith("uploads/") || rawAvatar.startsWith("/api/file")) return "blob";
  return type || (/^https?:\/\//i.test(rawAvatar) ? "url" : "gravatar");
}

export function normalizeImportedLinks(rawList = []) {
  const items = [];
  const skipped = [];
  const seenIds = new Set();
  (Array.isArray(rawList) ? rawList : []).forEach((item, idx) => {
    if (!item || typeof item !== "object") {
      skipped.push({ index: idx, reason: "无效对象" });
      return;
    }
    const title = String(item.title || item.name || "").trim();
    const rawUrl = String(item.url || "").trim();
    if (!title || !rawUrl) {
      skipped.push({ index: idx, title, url: rawUrl, reason: "缺少名称或网址" });
      return;
    }
    const rawAvatar = String(item.avatar || item.avatarUrl || item.email || item.mail || "").trim();
    const avatarType = inferAvatarType(rawAvatar, item.avatarType);
    let avatarUrl = String(item.avatarUrl || "").trim();
    if (!avatarUrl) {
      if (/^[1-9]\d{4,11}$/.test(rawAvatar)) avatarUrl = `https://q.qlogo.cn/g?b=qq&nk=${rawAvatar}&s=640`;
      else if (avatarType === "gravatar" && /^[a-f0-9]{32,64}$/i.test(rawAvatar)) avatarUrl = `https://weavatar.com/avatar/${rawAvatar.toLowerCase()}?d=mp`;
      else if (avatarType === "url" && /^https?:\/\//i.test(rawAvatar)) avatarUrl = rawAvatar;
    }
    const protocol = String(
      item.protocol || (rawUrl.startsWith("http://") ? "http://" : rawUrl.startsWith("ipfs://") ? "ipfs://" : "https://")
    ).trim();
    let id = item.id ? (String(item.id).startsWith("link-") ? String(item.id) : `link-${item.id}`) : `link-${crypto.randomUUID()}`;
    if (seenIds.has(id)) id = `link-${crypto.randomUUID()}`;
    seenIds.add(id);
    items.push({
      id,
      title,
      author: String(item.author || item.name || "").trim(),
      protocol,
      url: rawUrl,
      description: String(item.description || item.desc || item.biography || "").trim(),
      avatarType,
      avatar: rawAvatar,
      avatarUrl,
      favicon: String(item.favicon || "").trim(),
      status: item.status === "hidden" ? "hidden" : "active",
      pinned: Boolean(item.pinned || item.isTop),
      sortOrder: Number.isFinite(Number(item.order)) ? Math.trunc(Number(item.order)) : idx + 1,
      createdAt: toIso(item.createdAt),
      updatedAt: toIso(item.updatedAt)
    });
  });
  return { items, skipped };
}

export function normalizeImportedUnions(rawList = []) {
  const items = [];
  const skipped = [];
  const seenIds = new Set();
  (Array.isArray(rawList) ? rawList : []).forEach((item, idx) => {
    if (!item || typeof item !== "object") {
      skipped.push({ index: idx, reason: "无效对象" });
      return;
    }
    const name = String(item.name || item.title || "").trim();
    const officialUrl = String(item.officialUrl || "").trim();
    const url = String(item.url || officialUrl || "").trim();
    if (!name || !url) {
      skipped.push({ index: idx, name, url, reason: "缺少联盟名称或链接" });
      return;
    }
    let id = item.id ? (String(item.id).startsWith("union-") ? String(item.id) : `union-${item.id}`) : `union-${crypto.randomUUID()}`;
    if (seenIds.has(id)) id = `union-${crypto.randomUUID()}`;
    seenIds.add(id);
    items.push({
      id,
      name,
      officialUrl,
      url,
      websiteIcon: String(item.websiteIcon || "").trim(),
      description: String(item.description || item.desc || "").trim(),
      iconType: item.iconType === "blob" ? "blob" : "url",
      iconLight: String(item.iconLight || "").trim(),
      iconDark: String(item.iconDark || "").trim(),
      status: item.status === "hidden" ? "hidden" : "active",
      sortOrder: Number.isFinite(Number(item.order)) ? Math.trunc(Number(item.order)) : idx + 1,
      createdAt: toIso(item.createdAt),
      updatedAt: toIso(item.updatedAt)
    });
  });
  return { items, skipped };
}

export function normalizeImportedSettings(raw = {}) {
  const data = {};
  if (!raw || typeof raw !== "object") return data;
  const text = (key, fallback = "") => {
    if (raw[key] !== undefined && raw[key] !== null) data[key] = String(raw[key]).trim();
    else if (fallback) data[key] = fallback;
  };
  text("siteTitle", "友情链接");
  text("siteDescription", "连接彼此，共享价值");
  text("gravatarMirror");
  data.gravatarMirror = normalizeMirror(raw.gravatarMirror || data.gravatarMirror || "weavatar.com");
  text("favicon");
  if (raw.shuffleEnabled !== undefined) data.shuffleEnabled = Boolean(raw.shuffleEnabled);
  if (raw.turnstileEnabled !== undefined) data.turnstileEnabled = Boolean(raw.turnstileEnabled);
  text("turnstileSiteKey");
  text("turnstileSecretKey");
  if (raw.adminPasswordHash) data.adminPasswordHash = String(raw.adminPasswordHash);
  return data;
}

export function getLinkIdFilter(id) {
  return id ? { id: String(id) } : null;
}

function findImportArray(value, kind, depth = 0) {
  if (!value || depth > 4) return null;
  if (Array.isArray(value)) return value;
  if (typeof value !== "object") return null;
  if (Array.isArray(value[kind])) return value[kind];
  if (value.data !== undefined) return findImportArray(value.data, kind, depth + 1);
  return null;
}

export function extractImportArray(body, kind) {
  return findImportArray(body?.data ?? body, kind);
}

export { extractDomain, normalizeUrlKey };
