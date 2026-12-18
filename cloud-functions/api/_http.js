export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(init.headers || {})
    }
  });
}

export async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "无效的 JSON 请求体");
  }
}

const ERROR_MAP = {
  API_KEY_INVALID: [401, "服务凭据无效"],
  JWT_INVALID: [401, "服务凭据无效"],
  API_KEY_FORBIDDEN: [403, "服务凭据使用方式错误"],
  DATABASE_PERMISSION_DENIED: [403, "无操作权限"],
  "42501": [403, "无操作权限"],
  "42P01": [404, "数据表不存在"],
  PGRST116: [404, "记录不存在"],
  PGRST102: [400, "批量写入字段不一致"],
  "23505": [409, "数据已存在或账号名已被占用"],
  "23514": [400, "数据不符合约束条件"],
  "22P02": [400, "数据格式错误"],
  "22007": [400, "日期格式错误"],
  "22003": [400, "数值超出范围"],
  PGRST202: [500, "数据库函数不存在"],
  RATE_LIMITED: [429, "请求过于频繁，请稍后重试"],
  RATE_LIMIT_EXCEEDED: [429, "请求过于频繁，请稍后重试"],
  DATABASE_STORAGE_FULL: [429, "数据库存储空间已满"],
  DATABASE_UNAVAILABLE: [503, "数据库暂时不可用"]
};

export function errorResponse(err) {
  if (err instanceof HttpError) {
    return json({ error: err.message }, { status: err.status });
  }
  const mapped = ERROR_MAP[err?.code];
  if (mapped) {
    return json({ error: mapped[1] }, { status: mapped[0] });
  }
  console.error("[api error]", err?.code || "", err?.message || err);
  return json({ error: "服务器内部错误" }, { status: 500 });
}

export function router(handlers, { auth } = {}) {
  return async function onRequest(context) {
    const method = (context.request.method || "GET").toUpperCase();
    if (method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }
    const handler = handlers[method] || (method === "HEAD" ? handlers.GET : null);
    if (!handler) {
      return json({ error: "Method Not Allowed" }, { status: 405 });
    }
    try {
      if (auth) {
        context.authData = await auth(context);
      }
      const result = await handler(context);
      return result instanceof Response ? result : json(result);
    } catch (err) {
      return errorResponse(err);
    }
  };
}
