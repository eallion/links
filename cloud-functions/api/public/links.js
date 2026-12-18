import crypto from "node:crypto";
import { getDb, rpcFirst } from "../_db.js";
import { formatAvatarUrl, normalizeMirror, resolveAssetUrl } from "../_avatar.js";
import { router, json } from "../_http.js";

function buildPublicPayload(raw) {
  const settings = raw?.settings || {};
  const mirror = normalizeMirror(settings.gravatarMirror);
  const links = (raw?.links || []).map((link) => ({
    id: link.id,
    title: link.title,
    author: link.author || "",
    url: link.url,
    description: link.description || "",
    avatar: formatAvatarUrl(link, mirror),
    favicon: resolveAssetUrl(link.favicon || ""),
    pinned: Boolean(link.pinned),
    order: link.order || 0,
    health: link.health || null
  }));
  const unions = (raw?.unions || []).map((union) => ({
    id: union.id,
    name: union.name,
    officialUrl: union.officialUrl || "",
    url: union.url,
    websiteIcon: resolveAssetUrl(union.websiteIcon || ""),
    iconLight: resolveAssetUrl(union.iconLight || union.iconDark || ""),
    iconDark: resolveAssetUrl(union.iconDark || union.iconLight || ""),
    description: union.description || "",
    order: union.order || 0
  }));
  const payload = {
    title: settings.siteTitle || "友情链接",
    description: settings.siteDescription || "",
    favicon: settings.favicon || "",
    gravatarMirror: mirror,
    shuffleEnabled: settings.shuffleEnabled !== false,
    unions,
    links,
    updatedAt: settings.updatedAt || Date.now()
  };
  payload.version = crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
  return payload;
}

export const onRequest = router({
  GET: async (context) => {
    const db = getDb(context.env);
    const raw = await rpcFirst(db, "get_public_data", { p_category: "all" });
    const payload = buildPublicPayload(raw);
    const etag = `"${payload.version}"`;
    const ifNoneMatch = context.request.headers.get("if-none-match") || "";
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag } });
    }
    return json(payload, {
      headers: {
        ETag: etag,
        "Cache-Control": "no-store"
      }
    });
  }
});
