import crypto from "node:crypto";
import { getBlobStore } from "./_favicon.js";
import { requireAdmin } from "./_auth.js";
import { HttpError, readJson, router } from "./_http.js";

const TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico"
};

const CATEGORIES = new Set(["avatars", "favicons", "icons", "misc"]);

export const onRequest = router(
  {
    POST: async (context) => {
      const body = await readJson(context.request);
      const ext = TYPES[String(body.contentType || "").toLowerCase()];
      if (!ext) throw new HttpError(400, "仅支持 png、jpg、webp、gif、ico 图片");
      const category = CATEGORIES.has(body.category) ? body.category : "avatars";
      const key = `uploads/${category}/${crypto.randomUUID()}.${ext}`;
      const store = getBlobStore();
      const { url, expiresAt } = await store.createUploadUrl(key, {
        expireSeconds: 600,
        contentType: body.contentType
      });
      return {
        success: true,
        url,
        key,
        expiresAt,
        publicUrl: `/api/file?key=${encodeURIComponent(key)}`
      };
    }
  },
  { auth: requireAdmin }
);
