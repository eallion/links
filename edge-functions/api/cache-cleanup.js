// Edge Function: scan/clean unused KV keys. Admin JWT is verified by the Cloud Function auth endpoint.
const ALLOWED_KEYS = new Set(["public:links:v1"]);

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

function extractKeyName(item) {
  if (typeof item === "string") return item;
  if (!item || typeof item !== "object") return "";
  for (const field of ["name", "key", "id", "Name", "Key"]) {
    if (typeof item[field] === "string" && item[field]) return item[field];
  }
  const first = Object.values(item).find((value) => typeof value === "string" && value);
  return first || "";
}

async function listAllKeys() {
  const keys = [];
  let cursor;
  let complete = false;
  while (!complete) {
    const options = { limit: 256 };
    if (cursor) options.cursor = cursor;
    const result = await links_kv.list(options);
    for (const item of result.keys || []) {
      const name = extractKeyName(item);
      if (name) keys.push(name);
    }
    complete = Boolean(result.complete);
    cursor = result.cursor;
    if (!complete && !cursor) break;
  }
  return keys;
}

async function verifyAdmin(request) {
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization) return { ok: false, status: 401, error: "请先登录" };
  try {
    const verifyRes = await fetch(new URL("/api/admin/auth", request.url).toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authorization
      },
      body: JSON.stringify({ action: "verify" })
    });
    if (!verifyRes.ok) return { ok: false, status: 401, error: "登录已失效" };
    const text = await verifyRes.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return { ok: false, status: 502, error: "鉴权服务返回异常" };
    }
    if (data.account?.role !== "admin") {
      return { ok: false, status: 403, error: "需要管理员权限" };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 401, error: "鉴权失败" };
  }
}

export async function onRequest(context) {
  try {
    const method = (context.request.method || "GET").toUpperCase();
    if (method === "OPTIONS") return new Response(null, { status: 204 });
    if (method !== "POST") return jsonResponse({ error: "Method Not Allowed" }, 405);
    if (typeof links_kv === "undefined" || !links_kv) {
      return jsonResponse({ error: "KV 未绑定" }, 503);
    }

    const auth = await verifyAdmin(context.request);
    if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

    let body = {};
    try {
      body = await context.request.json();
    } catch {
      body = {};
    }
    const action = body.action === "cleanup" ? "cleanup" : "scan";
    const allKeys = await listAllKeys();
    const unused = allKeys.filter((key) => !ALLOWED_KEYS.has(key));
    if (action === "scan") {
      return jsonResponse({ success: true, count: unused.length, keys: unused.slice(0, 50) });
    }

    let deleted = 0;
    const errors = [];
    for (const key of unused) {
      try {
        await links_kv.delete(key);
        deleted++;
      } catch (err) {
        errors.push({ key, error: err?.message || "delete failed" });
      }
    }
    return jsonResponse({ success: true, deleted, errors: errors.slice(0, 10) });
  } catch (err) {
    return jsonResponse({ error: err?.message || "KV 清理失败" }, 500);
  }
}
