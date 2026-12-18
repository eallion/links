import crypto from "node:crypto";
import { getDb, mapLinkRow, rpcFirst, LINK_COLUMNS } from "../_db.js";
import { requireAdmin } from "../_auth.js";
import { fetchFaviconForUrl, runLimited } from "../_favicon.js";
import { HttpError, json, readJson, router } from "../_http.js";
import { parse, linkCreateSchema, linkUpdateSchema } from "../_validation.js";

function inferAvatarType(data) {
  if (data.avatarType) return data.avatarType;
  const raw = String(data.avatar || data.avatarUrl || "").trim();
  if (!raw) return "gravatar";
  if (raw.startsWith("uploads/") || raw.startsWith("avatars/") || raw.startsWith("favicons/")) return "blob";
  if (/^https?:\/\//i.test(raw) && !/\/avatar\/[a-f0-9]{32,64}/i.test(raw) && !raw.includes("@")) return "url";
  return "gravatar";
}

function qs(request) {
  const url = new URL(request.url);
  return {
    q: url.searchParams.get("q") || "",
    status: url.searchParams.get("status") || "",
    limit: Number(url.searchParams.get("limit") || 100),
    offset: Number(url.searchParams.get("offset") || 0)
  };
}

export const onRequest = router(
  {
    GET: async (context) => {
      const { q, status, limit, offset } = qs(context.request);
      const result = await rpcFirst(context.authData.db, "list_admin_links", {
        p_q: q,
        p_status: status,
        p_limit: limit,
        p_offset: offset
      });
      return result || { total: 0, links: [] };
    },

    POST: async (context) => {
      const body = await readJson(context.request);

      if (body.action === "cache-favicons") {
        const db = context.authData.db;
        let query = db.from("links").select("id,url");
        if (Array.isArray(body.ids) && body.ids.length) query = query.in("id", body.ids);
        const { data: links, error } = await query;
        if (error) throw error;
        const updates = await runLimited(links || [], 4, async (link) => {
          const icon = await fetchFaviconForUrl(link.url);
          return { id: link.id, favicon: icon.key };
        });
        const count = await rpcFirst(db, "update_link_favicons", { p_updates: updates });
        return { success: true, count, message: `已缓存 ${count} 个网站图标` };
      }

      const data = parse(linkCreateSchema, body);
      const id = data.id || `link-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const row = {
        id,
        title: data.title,
        author: data.author || "",
        protocol: data.protocol || "https://",
        url: data.url,
        description: data.description || "",
        avatar_type: inferAvatarType(data),
        avatar: data.avatar || "",
        avatar_url: data.avatarUrl || "",
        favicon: data.favicon || "",
        status: data.status || "active",
        pinned: Boolean(data.pinned),
        sort_order: typeof data.order === "number" ? data.order : 0,
        created_at: now,
        updated_at: now
      };
      const { data: created, error } = await context.authData.db
        .from("links")
        .insert(row)
        .select(LINK_COLUMNS)
        .single();
      if (error) throw error;
      return json({ success: true, link: mapLinkRow(created) }, { status: 201 });
    },

    PUT: async (context) => {
      const data = parse(linkUpdateSchema, await readJson(context.request));
      const patch = { updated_at: new Date().toISOString() };
      const map = {
        title: "title",
        author: "author",
        protocol: "protocol",
        url: "url",
        description: "description",
        avatar: "avatar",
        avatarUrl: "avatar_url",
        favicon: "favicon",
        status: "status",
        pinned: "pinned",
        order: "sort_order"
      };
      for (const [key, column] of Object.entries(map)) {
        if (data[key] !== undefined) patch[column] = data[key];
      }
      if (data.avatarType !== undefined) patch.avatar_type = data.avatarType;
      const { data: updated, error } = await context.authData.db
        .from("links")
        .update(patch)
        .eq("id", data.id)
        .select(LINK_COLUMNS)
        .single();
      if (error) throw error;
      return { success: true, link: mapLinkRow(updated) };
    },

    DELETE: async (context) => {
      const id = new URL(context.request.url).searchParams.get("id");
      if (!id) throw new HttpError(400, "Missing link ID");
      const { data, error } = await context.authData.db
        .from("links")
        .delete()
        .eq("id", id)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw new HttpError(404, "Link not found");
      return { success: true, deletedId: id };
    }
  },
  { auth: requireAdmin }
);
