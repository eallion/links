import { rpcFirst } from "../_db.js";
import { requireAdmin } from "../_auth.js";
import { router } from "../_http.js";

export const onRequest = router(
  {
    GET: async (context) => {
      const stats = await rpcFirst(context.authData.db, "get_admin_stats");
      return stats || { links: { active: 0, total: 0 }, unions: 0, timestamp: Date.now() };
    }
  },
  { auth: requireAdmin }
);
