import { rpcFirst } from "../_db.js";
import { getBlobStore } from "../_favicon.js";
import { requireAdmin } from "../_auth.js";
import { readJson, router } from "../_http.js";

function extractBlobKey(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (raw.startsWith("/api/file")) {
    try {
      const key = new URL(raw, "https://local").searchParams.get("key");
      return key || null;
    } catch {
      return null;
    }
  }
  if (/^(?:https?:|data:)/i.test(raw)) return null;
  if (raw.startsWith("uploads/") || raw.startsWith("favicons/")) return raw;
  return null;
}

function collectSettingsRefs(value, refs) {
  if (typeof value === "string") {
    const key = extractBlobKey(value);
    if (key) refs.add(key);
  } else if (Array.isArray(value)) {
    for (const item of value) collectSettingsRefs(item, refs);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectSettingsRefs(item, refs);
  }
}

async function collectReferences(db) {
  const refs = new Set();
  const [linksResult, unionsResult, settingsResult] = await Promise.all([
    db.from("links").select("avatar,avatar_url,favicon"),
    db.from("unions").select("website_icon,icon_light,icon_dark"),
    db.from("site_settings").select("data").eq("id", 1).maybeSingle()
  ]);
  if (linksResult.error) throw linksResult.error;
  if (unionsResult.error) throw unionsResult.error;
  if (settingsResult.error) throw settingsResult.error;

  for (const link of linksResult.data || []) {
    for (const value of [link.avatar, link.avatar_url, link.favicon]) {
      const key = extractBlobKey(value);
      if (key) refs.add(key);
    }
  }
  for (const union of unionsResult.data || []) {
    for (const value of [union.website_icon, union.icon_light, union.icon_dark]) {
      const key = extractBlobKey(value);
      if (key) refs.add(key);
    }
  }
  collectSettingsRefs(settingsResult.data?.data || {}, refs);
  return refs;
}

async function findUnusedBlobs(db) {
  const store = getBlobStore();
  const refs = await collectReferences(db);
  const [uploads, favicons] = await Promise.all([
    store.list({ prefix: "uploads/" }),
    store.list({ prefix: "favicons/" })
  ]);
  const all = [...(uploads.blobs || []), ...(favicons.blobs || [])];
  return all.filter((item) => !refs.has(item.key)).map((item) => item.key);
}

export const onRequest = router(
  {
    POST: async (context) => {
      const db = context.authData.db;
      const body = await readJson(context.request);
      const action = body.action === "cleanup" ? "cleanup" : "scan";
      const unused = await findUnusedBlobs(db);
      const pg = await rpcFirst(db, "cleanup_orphans", { p_execute: action === "cleanup" });
      if (action === "scan") {
        return {
          success: true,
          blob: { count: unused.length, keys: unused.slice(0, 50) },
          pg: pg || { health: 0, passkeys: 0 }
        };
      }

      const store = getBlobStore();
      let deleted = 0;
      for (const key of unused) {
        await store.delete(key);
        deleted++;
      }
      return {
        success: true,
        blob: { deleted },
        pg: pg || { health: 0, passkeys: 0 }
      };
    }
  },
  { auth: requireAdmin }
);
