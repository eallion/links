// Edge Function: KV-backed public snapshot cache. KV is optional; origin is PostgreSQL single RPC.
const CACHE_KEY = "public:links:v1";
const MAX_AGE_MS = 30000;

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...headers
    }
  });
}

function respond(snapshot, method, request) {
  const etag = snapshot.etag || `"${snapshot.payload?.version || ""}"`;
  const headers = {
    ETag: etag,
    "Cache-Control": "public, max-age=0, s-maxage=30, stale-while-revalidate=300"
  };
  if ((request.headers.get("If-None-Match") || "") === etag) {
    return new Response(null, { status: 304, headers });
  }
  if (method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }
  return jsonResponse(snapshot.payload, 200, headers);
}

async function fetchOrigin(request) {
  const originUrl = new URL("/api/public/links", request.url).toString();
  const res = await fetch(originUrl, {
    headers: { Accept: "application/json" }
  });
  if (!res.ok) throw new Error(`origin ${res.status}`);
  const payload = await res.json();
  return {
    fetchedAt: Date.now(),
    etag: res.headers.get("ETag") || `"${payload.version || ""}"`,
    payload
  };
}

async function writeKv(snapshot) {
  if (typeof links_kv === "undefined" || !links_kv) return;
  try {
    await links_kv.put(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    // cache write failure must not fail the request
  }
}

async function readKv() {
  if (typeof links_kv === "undefined" || !links_kv) return null;
  try {
    return await links_kv.get(CACHE_KEY, "json");
  } catch {
    return null;
  }
}

export async function onRequest(context) {
  const method = (context.request.method || "GET").toUpperCase();
  if (method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }
  if (method !== "GET" && method !== "HEAD") {
    return jsonResponse({ error: "Method Not Allowed" }, 405);
  }

  const snapshot = await readKv();
  if (snapshot?.payload) {
    if (Date.now() - Number(snapshot.fetchedAt || 0) > MAX_AGE_MS) {
      const background = fetchOrigin(context.request)
        .then((fresh) => writeKv(fresh))
        .catch(() => {});
      if (typeof context.waitUntil === "function") context.waitUntil(background);
    }
    return respond(snapshot, method, context.request);
  }

  try {
    const fresh = await fetchOrigin(context.request);
    const kvWrite = writeKv(fresh);
    if (typeof context.waitUntil === "function") context.waitUntil(kvWrite);
    else await kvWrite;
    return respond(fresh, method, context.request);
  } catch (err) {
    return jsonResponse({ error: "加载公开数据失败" }, 502);
  }
}
