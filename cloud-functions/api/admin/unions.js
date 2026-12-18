import crypto from "node:crypto";
import { mapUnionRow, rpcFirst, UNION_COLUMNS } from "../_db.js";
import { requireAdmin } from "../_auth.js";
import { fetchFaviconForUrl, runLimited } from "../_favicon.js";
import { HttpError, json, readJson, router } from "../_http.js";
import { parse, unionCreateSchema, unionUpdateSchema } from "../_validation.js";

function qs(request) {
  const url = new URL(request.url);
  return {
    q: url.searchParams.get("q") || "",
    limit: Number(url.searchParams.get("limit") || 100),
    offset: Number(url.searchParams.get("offset") || 0)
  };
}

export const onRequest = router(
  {
    GET: async (context) => {
      const { q, limit, offset } = qs(context.request);
      const result = await rpcFirst(context.authData.db, "list_admin_unions", {
        p_q: q,
        p_limit: limit,
        p_offset: offset
      });
      return result || { total: 0, unions: [] };
    },

    POST: async (context) => {
      const body = await readJson(context.request);

      if (body.action === "cache-icons") {
        const db = context.authData.db;
        let query = db.from("unions").select("id,url,official_url");
        if (Array.isArray(body.ids) && body.ids.length) query = query.in("id", body.ids);
        const { data: unions, error } = await query;
        if (error) throw error;
        const updates = await runLimited(unions || [], 4, async (union) => {
          const icon = await fetchFaviconForUrl(union.official_url || union.url);
          return { id: union.id, websiteIcon: icon.key };
        });
        const count = await rpcFirst(db, "update_union_icons", { p_updates: updates });
        return { success: true, count, message: `已缓存 ${count} 个联盟图标` };
      }

      const data = parse(unionCreateSchema, body);
      const id = data.id || `union-${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const row = {
        id,
        name: data.name,
        official_url: data.officialUrl || "",
        url: data.url,
        website_icon: data.websiteIcon || "",
        description: data.description || "",
        icon_type: data.iconType || "url",
        icon_light: data.iconLight || "",
        icon_dark: data.iconDark || "",
        status: data.status === "hidden" ? "hidden" : "active",
        sort_order: typeof data.order === "number" ? data.order : 0,
        created_at: now,
        updated_at: now
      };
      const { data: created, error } = await context.authData.db
        .from("unions")
        .insert(row)
        .select(UNION_COLUMNS)
        .single();
      if (error) throw error;
      return json({ success: true, union: mapUnionRow(created) }, { status: 201 });
    },

    PUT: async (context) => {
      const data = parse(unionUpdateSchema, await readJson(context.request));
      const patch = { updated_at: new Date().toISOString() };
      const map = {
        name: "name",
        officialUrl: "official_url",
        url: "url",
        websiteIcon: "website_icon",
        description: "description",
        iconType: "icon_type",
        iconLight: "icon_light",
        iconDark: "icon_dark",
        status: "status",
        order: "sort_order"
      };
      for (const [key, column] of Object.entries(map)) {
        if (data[key] !== undefined) patch[column] = data[key];
      }
      const { data: updated, error } = await context.authData.db
        .from("unions")
        .update(patch)
        .eq("id", data.id)
        .select(UNION_COLUMNS)
        .single();
      if (error) throw error;
      return { success: true, union: mapUnionRow(updated) };
    },

    DELETE: async (context) => {
      const id = new URL(context.request.url).searchParams.get("id");
      if (!id) throw new HttpError(400, "Missing union ID");
      const { data, error } = await context.authData.db
        .from("unions")
        .delete()
        .eq("id", id)
        .select("id");
      if (error) throw error;
      if (!data?.length) throw new HttpError(404, "Union not found");
      return { success: true, deletedId: id };
    }
  },
  { auth: requireAdmin }
);
