import crypto from "node:crypto";

export function extractDomain(inputUrl) {
  if (!inputUrl) return "";
  try {
    const clean = String(inputUrl).trim();
    const target = clean.includes("://") ? clean : "https://" + clean;
    return new URL(target).hostname.toLowerCase();
  } catch {
    return String(inputUrl)
      .replace(/^(?:https?:\/\/)?(?:www\.)?/i, "")
      .split("/")[0]
      .split(":")[0]
      .trim()
      .toLowerCase();
  }
}

export function normalizeMirror(value) {
  const m = String(value || "weavatar.com")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/avatar\/?$/i, "")
    .replace(/\/+$/, "");
  const resolved = m || "weavatar.com";
  return resolved === "gravatar.bluecdn.com" ? "weavatar.com" : resolved;
}

export function resolveAssetUrl(value) {
  if (!value) return "";
  const s = String(value).trim();
  if (/^(?:https?:|data:)/i.test(s) || s.startsWith("/api/file")) return s;
  return `/api/file?key=${encodeURIComponent(s)}`;
}

function md5(value) {
  return crypto.createHash("md5").update(value).digest("hex");
}

export function formatAvatarUrl(link, mirror) {
  const base = `https://${normalizeMirror(mirror)}/avatar/`;
  const raw = String(link?.avatar || link?.avatarUrl || "").trim();

  if (link?.avatarType === "blob") {
    return resolveAssetUrl(link.avatar || link.avatarUrl || raw);
  }
  if (
    link?.avatarType === "url" &&
    /^https?:\/\//i.test(raw) &&
    !/\/avatar\/[a-f0-9]{32,64}/i.test(raw) &&
    !raw.includes("@")
  ) {
    return resolveAssetUrl(raw);
  }

  const domain = extractDomain(link?.url || "");
  const fallbackHash = domain ? md5(domain) : "00000000000000000000000000000000";
  const fallback = `${base}${fallbackHash}?d=mp`;
  if (!raw) return fallback;

  if (/^[1-9]\d{4,11}$/.test(raw)) {
    return `https://q.qlogo.cn/g?b=qq&nk=${raw}&s=640`;
  }
  const gravatarMatch = raw.match(/\/avatar\/([a-f0-9]{32,64})/i);
  if (gravatarMatch) {
    let search = "?d=mp";
    if (raw.includes("?")) search = "?" + raw.split("?")[1];
    return `${base}${gravatarMatch[1].toLowerCase()}${search}`;
  }
  if (/^[a-f0-9]{32,64}$/i.test(raw)) {
    return `${base}${raw.toLowerCase()}?d=mp`;
  }
  if (raw.includes("@")) {
    return `${base}${md5(raw.toLowerCase())}?d=mp`;
  }
  if (/^(?:https?:|data:)/i.test(raw)) {
    return raw;
  }
  if (raw.startsWith("/api/file")) {
    return raw;
  }
  if (raw.startsWith("avatars/") || raw.startsWith("favicons/") || raw.includes(".")) {
    return resolveAssetUrl(raw);
  }
  return `${base}${md5(raw.toLowerCase())}?d=mp`;
}
