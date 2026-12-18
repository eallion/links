import { getDb, rpcFirst } from "../_db.js";
import { requireAdmin } from "../_auth.js";
import { inspectLinksBatch, inspectSingleLink } from "../_health.js";
import { HttpError, readJson, router } from "../_http.js";

function toHealthItem(linkId, result) {
  const iso = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  };
  return {
    linkId,
    status: result.status || "unknown",
    httpAlive: Boolean(result.http?.alive),
    httpStatus: Number(result.http?.statusCode || 0),
    httpError: result.http?.error || null,
    httpLatencyMs: typeof result.http?.latency === "number" ? result.http.latency : null,
    sslValid: Boolean(result.ssl?.valid),
    sslDays: typeof result.ssl?.daysRemaining === "number" ? result.ssl.daysRemaining : null,
    sslError: result.ssl?.error || null,
    sslIssuer: result.ssl?.issuer || null,
    sslValidTo: iso(result.ssl?.validTo),
    domainExpiresAt: iso(result.domain?.expiresAt),
    domainDays: typeof result.domain?.daysRemaining === "number" ? result.domain.daysRemaining : null,
    domainError: result.domain?.error || null,
    domainCheckedAt: iso(result.domain?.checkedAt),
    checkedAt: iso(result.checkedAt) || new Date().toISOString()
  };
}

function rowToCached(row) {
  if (!row) return null;
  const ms = (value) => {
    if (!value) return null;
    const t = new Date(value).getTime();
    return Number.isNaN(t) ? null : t;
  };
  return {
    ssl: row.ssl_valid || row.ssl_error
      ? {
          valid: Boolean(row.ssl_valid),
          daysRemaining: row.ssl_days ?? 0,
          error: row.ssl_error || null,
          issuer: row.ssl_issuer || null,
          validTo: row.ssl_valid_to || null
        }
      : null,
    domain: row.domain_expires_at || row.domain_days != null || row.domain_error
      ? {
          expiresAt: ms(row.domain_expires_at),
          daysRemaining: row.domain_days ?? null,
          error: row.domain_error || null,
          checkedAt: ms(row.domain_checked_at)
        }
      : null
  };
}

function isScheduleTrigger(request) {
  return Boolean(
    request.headers.get("x-edgeone-schedule") ||
      request.headers.get("x-cron-trigger") ||
      request.headers.get("user-agent")?.toLowerCase().includes("edgeone-schedule")
  );
}

export const onRequest = router({
  GET: async (context) => {
    const auth = await requireAdmin(context);
    const overview = await rpcFirst(auth.db, "get_health_overview");
    return { success: true, ...(overview || { stats: {}, health: {} }) };
  },

  POST: async (context) => {
    if (!isScheduleTrigger(context.request)) {
      context.authData = await requireAdmin(context);
    }
    const db = context.authData?.db || getDb(context.env);

    let body = {};
    try {
      body = await readJson(context.request);
    } catch {
      body = {};
    }

    if (body.linkId) {
      const { data: target, error } = await db
        .from("links")
        .select("id,url")
        .eq("id", body.linkId)
        .maybeSingle();
      if (error) throw error;
      if (!target) throw new HttpError(404, "Link not found");
      const { data: oldRow } = await db
        .from("link_health")
        .select("*")
        .eq("link_id", target.id)
        .maybeSingle();
      const result = await inspectSingleLink(target, rowToCached(oldRow));
      await rpcFirst(db, "upsert_health", { p_items: [toHealthItem(target.id, result)] });
      return { success: true, linkId: target.id, health: result };
    }

    const { data: links, error } = await db.from("links").select("id,url");
    if (error) throw error;
    const { data: healthRows } = await db.from("link_health").select("*");
    const oldMap = {};
    for (const row of healthRows || []) oldMap[row.link_id] = rowToCached(row);
    const newMap = await inspectLinksBatch(links || [], oldMap, 4);
    const items = Object.entries(newMap).map(([id, result]) => toHealthItem(id, result));
    if (items.length) {
      await rpcFirst(db, "upsert_health", { p_items: items });
    }
    return {
      success: true,
      checkedCount: links?.length || 0,
      updatedAt: Date.now(),
      health: newMap
    };
  }
});
