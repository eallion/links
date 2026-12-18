import crypto from "node:crypto";
import { getStore } from "@edgeone/pages-blob";
import pLimit from "p-limit";
import { extractDomain } from "./_avatar.js";
import { HttpError } from "./_http.js";

export function getBlobStore() {
  return getStore({ name: "links_store", consistency: "strong" });
}

function normalizeDomain(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  try {
    const clean = raw.includes("://") ? raw : "https://" + raw;
    return new URL(clean).hostname.toLowerCase();
  } catch {
    return raw.toLowerCase().replace(/^https?:\/\//, "").split("/")[0].split(":")[0];
  }
}

export async function fetchFaviconForDomain(inputDomain) {
  const domain = normalizeDomain(inputDomain);
  if (!domain) throw new HttpError(400, "缺少域名");

  const providers = [
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`,
    `https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${encodeURIComponent(domain)}&size=128`
  ];
  let buffer = null;
  for (const provider of providers) {
    try {
      const res = await fetch(provider, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; EdgeOneLinksBot/1.0)"
        },
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) continue;
      const contentType = res.headers.get("content-type") || "";
      if (contentType && !contentType.toLowerCase().startsWith("image/")) continue;
      const arrayBuffer = await res.arrayBuffer();
      if (!arrayBuffer.byteLength || arrayBuffer.byteLength > 2 * 1024 * 1024) continue;
      buffer = arrayBuffer;
      break;
    } catch {
      // try next provider
    }
  }

  if (!buffer) {
    throw new HttpError(502, "获取网站图标失败");
  }

  const safeDomain = domain.replace(/[^a-z0-9.-]/gi, "_").slice(0, 120);
  const key = `favicons/${safeDomain}-${crypto.randomUUID().slice(0, 8)}.png`;
  const store = getBlobStore();
  await store.set(key, buffer);

  return {
    domain,
    key,
    url: `/api/file?key=${encodeURIComponent(key)}`,
    size: buffer.byteLength
  };
}

export async function fetchFaviconForUrl(url) {
  const domain = extractDomain(url);
  if (!domain) throw new HttpError(400, "无法从链接解析域名");
  return fetchFaviconForDomain(domain);
}

export async function runLimited(items, concurrency, worker) {
  const limit = pLimit(concurrency);
  const results = [];
  await Promise.all(
    items.map((item) =>
      limit(async () => {
        try {
          const result = await worker(item);
          if (result) results.push(result);
        } catch {
          // 单条图标抓取失败不阻断批次
        }
      })
    )
  );
  return results;
}
