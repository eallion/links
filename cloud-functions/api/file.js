import { getBlobStore } from "./_favicon.js";
import { router } from "./_http.js";

const MIME_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  svg: "image/svg+xml",
  webp: "image/webp",
  gif: "image/gif",
  ico: "image/x-icon",
  json: "application/json"
};

export const onRequest = router({
  GET: async ({ request }) => {
    const key = new URL(request.url).searchParams.get("key") || "";
    if (!key) return new Response("Missing key parameter", { status: 400 });
    if (key.includes("..") || key.startsWith("/") || (!key.startsWith("uploads/") && !key.startsWith("favicons/"))) {
      return new Response("Forbidden: Access denied", { status: 403 });
    }
    const store = getBlobStore();
    const ifNoneMatch = request.headers.get("if-none-match") || "";
    if (ifNoneMatch) {
      const meta = await store.getMetadata(key);
      if (!meta) return new Response("Not found", { status: 404 });
      if (meta.etag && ifNoneMatch === meta.etag) {
        return new Response(null, { status: 304, headers: { ETag: meta.etag } });
      }
    }
    const buffer = await store.get(key, { type: "arrayBuffer" });
    if (!buffer) return new Response("Not found", { status: 404 });
    const ext = key.split(".").pop()?.toLowerCase() || "";
    return new Response(buffer, {
      status: 200,
      headers: {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Cache-Control": "public, max-age=31536000, immutable"
      }
    });
  }
});
