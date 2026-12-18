import { mapLinkRow, mapUnionRow, rpcFirst, LINK_COLUMNS, UNION_COLUMNS } from "../_db.js";
import { normalizeMirror } from "../_avatar.js";
import { requireAdmin } from "../_auth.js";
import { HttpError, readJson, router } from "../_http.js";
import {
  extractImportArray,
  normalizeImportedLinks,
  normalizeImportedUnions
} from "../_validation.js";

async function loadAllLinks(db) {
  const { data, error } = await db
    .from("links")
    .select(LINK_COLUMNS)
    .order("pinned", { ascending: false })
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return (data || []).map(mapLinkRow);
}

async function loadAllUnions(db) {
  const { data, error } = await db
    .from("unions")
    .select(UNION_COLUMNS)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return (data || []).map(mapUnionRow);
}

export const onRequest = router(
  {
    POST: async (context) => {
      const auth = context.authData;
      const body = await readJson(context.request);
      const action = body.action || "export";
      const mode = body.mode === "replace" ? "replace" : "merge";

      if (action === "export") {
        const type = body.type || "all";
        if (type === "links") {
          const links = await loadAllLinks(auth.db);
          return {
            success: true,
            type: "links",
            version: "1.0.0",
            exportedAt: new Date().toISOString(),
            count: links.length,
            links
          };
        }
        if (type === "unions") {
          const unions = await loadAllUnions(auth.db);
          return {
            success: true,
            type: "unions",
            version: "1.0.0",
            exportedAt: new Date().toISOString(),
            count: unions.length,
            unions
          };
        }
        const [links, unions] = await Promise.all([loadAllLinks(auth.db), loadAllUnions(auth.db)]);
        const settings = auth.settings || {};
        return {
          success: true,
          type: "all",
          data: {
            version: "1.0.0",
            exportedAt: new Date().toISOString(),
            site: {
              title: settings.siteTitle || "",
              description: settings.siteDescription || "",
              favicon: settings.favicon || "",
              gravatarMirror: normalizeMirror(settings.gravatarMirror)
            },
            links,
            unions
          }
        };
      }

      if (action === "import-links") {
        const rawList = extractImportArray(body, "links");
        if (!Array.isArray(rawList)) {
          throw new HttpError(400, "无效的友情链接数据格式，未找到有效链接数组");
        }
        const { items, skipped } = normalizeImportedLinks(rawList);
        if (!items.length) {
          throw new HttpError(400, "数据中未包含有效的链接项（每项必须包含名称与网址）");
        }
        const result = await rpcFirst(auth.db, "import_links", { p_links: items, p_mode: mode });
        const added = result?.added || 0;
        const updated = result?.updated || 0;
        const count = result?.total || 0;
        return {
          success: true,
          count,
          added,
          updated,
          skipped: skipped.length,
          message:
            mode === "replace"
              ? `已成功覆盖导入 ${added} 条友情链接`
              : `成功导入友情链接：新增 ${added} 条，更新 ${updated} 条，共计 ${count} 条`
        };
      }

      if (action === "import-unions") {
        const rawList = extractImportArray(body, "unions");
        if (!Array.isArray(rawList)) {
          throw new HttpError(400, "无效的博客联盟数据格式，未找到有效联盟数组");
        }
        const { items, skipped } = normalizeImportedUnions(rawList);
        if (!items.length) {
          throw new HttpError(400, "数据中未包含有效的博客联盟项（每项必须包含联盟名称与链接）");
        }
        const result = await rpcFirst(auth.db, "import_unions", { p_unions: items, p_mode: mode });
        const added = result?.added || 0;
        const updated = result?.updated || 0;
        const count = result?.total || 0;
        return {
          success: true,
          count,
          added,
          updated,
          skipped: skipped.length,
          message:
            mode === "replace"
              ? `已成功覆盖导入 ${added} 个博客联盟`
              : `成功导入博客联盟：新增 ${added} 个，更新 ${updated} 个，共计 ${count} 个`
        };
      }

      if (action === "import") {
        const backupData = body.data?.data || body.data;
        if (!backupData || !Array.isArray(backupData.links) || !Array.isArray(backupData.unions)) {
          throw new HttpError(400, "无效的全量备份数据结构，缺少 links 或 unions 列表");
        }
        const links = normalizeImportedLinks(backupData.links);
        const unions = normalizeImportedUnions(backupData.unions);
        const settingsPatch = {};
        if (backupData.site) {
          const site = backupData.site;
          if (site.title !== undefined) settingsPatch.siteTitle = String(site.title).trim();
          if (site.description !== undefined) settingsPatch.siteDescription = String(site.description).trim();
          if (site.favicon !== undefined) settingsPatch.favicon = String(site.favicon).trim();
          if (site.gravatarMirror !== undefined) settingsPatch.gravatarMirror = normalizeMirror(site.gravatarMirror);
        }
        await rpcFirst(auth.db, "import_backup", {
          p_payload: {
            links: links.items,
            unions: unions.items,
            settings: settingsPatch
          },
          p_mode: mode
        });
        return {
          success: true,
          skipped: links.skipped.length + unions.skipped.length,
          message: `全量数据导入成功（友情链接 ${links.items.length} 条，博客联盟 ${unions.items.length} 个）`
        };
      }

      throw new HttpError(400, "未知操作类型");
    }
  },
  { auth: requireAdmin }
);
