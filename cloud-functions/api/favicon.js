import { requireAdmin } from "./_auth.js";
import { fetchFaviconForDomain, fetchFaviconForUrl } from "./_favicon.js";
import { HttpError, readJson, router } from "./_http.js";

export const onRequest = router(
  {
    POST: async (context) => {
      const body = await readJson(context.request);
      const domain = String(body.domain || "").trim();
      const result = domain
        ? await fetchFaviconForDomain(domain)
        : await fetchFaviconForUrl(body.url || "");
      if (!result) throw new HttpError(400, "Missing domain or url");
      return { success: true, ...result };
    }
  },
  { auth: requireAdmin }
);
