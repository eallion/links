import { saveSettings } from "../_db.js";
import { normalizeMirror } from "../_avatar.js";
import { requireAdmin } from "../_auth.js";
import { readJson, router } from "../_http.js";
import { parse, settingsSchema } from "../_validation.js";

function safeSettings(data = {}) {
  return {
    siteTitle: data.siteTitle || "友情链接",
    siteDescription: data.siteDescription || "连接彼此，共享价值",
    gravatarMirror: normalizeMirror(data.gravatarMirror),
    favicon: data.favicon || "",
    shuffleEnabled: data.shuffleEnabled !== false,
    turnstileEnabled: Boolean(data.turnstileEnabled),
    turnstileSiteKey: data.turnstileSiteKey || "1x00000000000000000000AA",
    turnstileSecretKeyMasked: data.turnstileSecretKey
      ? `${data.turnstileSecretKey.slice(0, 6)}...${data.turnstileSecretKey.slice(-4)}`
      : "",
    registrationEnabled: Boolean(data.registrationEnabled)
  };
}

export const onRequest = router(
  {
    GET: async (context) => {
      const { settings } = context.authData;
      return { settings: safeSettings(settings) };
    },

    PUT: async (context) => {
      const patch = parse(settingsSchema, await readJson(context.request));
      const auth = context.authData;
      const next = { ...auth.settings };

      for (const key of ["siteTitle", "siteDescription", "favicon", "shuffleEnabled", "turnstileEnabled", "turnstileSiteKey", "registrationEnabled"]) {
        if (patch[key] !== undefined) next[key] = patch[key];
      }
      if (patch.gravatarMirror !== undefined) {
        next.gravatarMirror = normalizeMirror(patch.gravatarMirror);
      }
      if (patch.turnstileSecretKey) {
        next.turnstileSecretKey = patch.turnstileSecretKey;
      }

      await saveSettings(auth.db, next);
      return { success: true, settings: safeSettings(next) };
    }
  },
  { auth: requireAdmin }
);
