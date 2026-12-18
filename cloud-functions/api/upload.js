import crypto from "node:crypto";
import { getBlobStore } from "./_favicon.js";
import { requireAdmin } from "./_auth.js";
import { HttpError, router } from "./_http.js";

const CATEGORIES = new Set(["avatars", "favicons", "icons", "misc"]);
const EXT_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  ico: "image/x-icon"
};
const MAX_SIZE = 5 * 1024 * 1024;

export const onRequest = router(
  {
    POST: async (context) => {
      const contentType = context.request.headers.get("content-type") || "";
      if (!contentType.includes("multipart/form-data")) {
        throw new HttpError(400, "请使用 multipart/form-data 上传文件");
      }
      const form = await context.request.formData();
      const file = form.get("file");
      if (!file || typeof file === "string") throw new HttpError(400, "未选择文件");
      if (file.size > MAX_SIZE) throw new HttpError(413, "图片不能超过 5MB");
      const rawExt = String(file.name || "").split(".").pop()?.toLowerCase() || "png";
      const ext = EXT_TYPES[rawExt] ? rawExt : null;
      if (!ext) throw new HttpError(400, "仅支持 png、jpg、jpeg、webp、gif、ico 图片");
      const category = CATEGORIES.has(form.get("category")) ? form.get("category") : "avatars";
      const key = `uploads/${category}/${crypto.randomUUID()}.${ext}`;
      const buffer = await file.arrayBuffer();
      const store = getBlobStore();
      await store.set(key, buffer);
      const publicUrl = `/api/file?key=${encodeURIComponent(key)}`;
      return {
        success: true,
        key,
        url: publicUrl,
        publicUrl,
        filename: file.name,
        size: buffer.byteLength
      };
    }
  },
  { auth: requireAdmin }
);
