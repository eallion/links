import { parse } from "tldts";
import sslChecker from "ssl-checker";
import pLimit from "p-limit";

export function extractHostnameAndDomain(inputUrl) {
  const raw = String(inputUrl || "").trim();
  if (!raw) return { hostname: "", domain: "" };
  const parsed = parse(raw.includes("://") ? raw : "https://" + raw);
  const hostname = String(parsed.hostname || "").toLowerCase();
  const domain = String(parsed.domain || hostname).toLowerCase();
  return { hostname, domain };
}

export async function checkHttpAvailability(url) {
  const cleanUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : "https://" + url;
  const startTime = Date.now();
  const headers = {
    "User-Agent": "Mozilla/5.0 (compatible; EdgeOneLinksHealthBot/1.0; +https://links.manager)"
  };

  for (const method of ["HEAD", "GET"]) {
    try {
      const res = await fetch(cleanUrl, {
        method,
        redirect: "follow",
        signal: AbortSignal.timeout(method === "HEAD" ? 3500 : 3000),
        headers: method === "GET" ? { ...headers, Range: "bytes=0-0" } : headers
      });
      return {
        alive: res.ok || (res.status >= 200 && res.status < 400),
        statusCode: res.status,
        latency: Date.now() - startTime
      };
    } catch (err) {
      if (method === "GET") {
        return {
          alive: false,
          statusCode: 0,
          error: err?.name === "TimeoutError" ? "TIMEOUT" : "CONNECT_FAIL",
          latency: Date.now() - startTime
        };
      }
    }
  }
}

export async function checkSslCertificate(hostname) {
  try {
    const result = await sslChecker(hostname, {
      port: 443,
      timeout: 4000,
      rejectUnauthorized: false
    });
    const daysRemaining = typeof result.daysRemaining === "number" ? result.daysRemaining : 0;
    const issuer = result.issuer?.O || result.issuer?.CN || "";
    return {
      valid: Boolean(result.valid) && daysRemaining > 0,
      daysRemaining,
      issuer,
      validTo: result.validTo || null,
      error: result.validationError || null
    };
  } catch (err) {
    return {
      valid: false,
      daysRemaining: 0,
      issuer: "",
      validTo: null,
      error: err?.code || err?.message || "SSL_ERROR"
    };
  }
}

export async function checkDomainExpiration(domain, cachedDomainInfo) {
  const CACHE_TTL = 15 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  if (cachedDomainInfo?.expiresAt && cachedDomainInfo?.checkedAt && now - cachedDomainInfo.checkedAt < CACHE_TTL) {
    return {
      ...cachedDomainInfo,
      daysRemaining: Math.floor((cachedDomainInfo.expiresAt - now) / (1000 * 60 * 60 * 24)),
      cached: true
    };
  }
  if (!domain) return null;
  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      headers: {
        Accept: "application/rdap+json, application/json",
        "User-Agent": "EdgeOneLinksHealthBot/1.0"
      },
      redirect: "follow",
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) {
      return {
        expiresAt: cachedDomainInfo?.expiresAt || null,
        daysRemaining: cachedDomainInfo?.expiresAt ? Math.floor((cachedDomainInfo.expiresAt - now) / 86400000) : null,
        error: `HTTP_${res.status}`,
        checkedAt: now
      };
    }
    const data = await res.json();
    const event = (data.events || []).find((item) => {
      const action = String(item.eventAction || "").toLowerCase();
      return action === "expiration" || action === "registration expiration";
    });
    if (!event?.eventDate) {
      return {
        expiresAt: cachedDomainInfo?.expiresAt || null,
        daysRemaining: cachedDomainInfo?.expiresAt ? Math.floor((cachedDomainInfo.expiresAt - now) / 86400000) : null,
        error: "NO_EXPIRATION_FIELD",
        checkedAt: now
      };
    }
    const expiresAt = new Date(event.eventDate).getTime();
    return {
      expiresAt,
      daysRemaining: Math.floor((expiresAt - now) / 86400000),
      checkedAt: now
    };
  } catch (err) {
    return {
      expiresAt: cachedDomainInfo?.expiresAt || null,
      daysRemaining: cachedDomainInfo?.expiresAt ? Math.floor((cachedDomainInfo.expiresAt - now) / 86400000) : null,
      error: err?.name === "TimeoutError" ? "TIMEOUT" : err?.message || "RDAP_ERROR",
      checkedAt: now
    };
  }
}

export async function inspectSingleLink(link, cachedHealth) {
  const { hostname, domain } = extractHostnameAndDomain(link.url);
  if (!hostname) {
    return {
      status: "error",
      http: { alive: false, statusCode: 0, error: "INVALID_URL" },
      ssl: null,
      domain: null,
      checkedAt: Date.now()
    };
  }

  const httpRes = await checkHttpAvailability(link.url);
  if (!httpRes.alive && httpRes.error === "CONNECT_FAIL") {
    return {
      status: "error",
      http: httpRes,
      ssl: cachedHealth?.ssl || null,
      domain: cachedHealth?.domain || null,
      checkedAt: Date.now()
    };
  }

  const isHttps = !String(link.url || "").toLowerCase().startsWith("http://");
  const sslRes = isHttps ? await checkSslCertificate(hostname) : null;
  const domainRes = await checkDomainExpiration(domain, cachedHealth?.domain);

  let status = "healthy";
  if (!httpRes.alive || (sslRes && !sslRes.valid)) {
    status = "error";
  } else if (
    (sslRes && sslRes.daysRemaining <= 15) ||
    (domainRes && typeof domainRes.daysRemaining === "number" && domainRes.daysRemaining <= 30)
  ) {
    status = "warning";
  }

  return {
    status,
    http: httpRes,
    ssl: sslRes,
    domain: domainRes,
    checkedAt: Date.now()
  };
}

export async function inspectLinksBatch(links, oldHealthMap = {}, concurrency = 4) {
  const result = {};
  const limit = pLimit(concurrency);
  await Promise.all(
    (links || [])
      .filter((item) => item && item.url)
      .map((link) =>
        limit(async () => {
          const cached = oldHealthMap[link.id] || null;
          try {
            result[link.id] = await inspectSingleLink(link, cached);
          } catch (err) {
            result[link.id] = {
              status: "error",
              http: { alive: false, statusCode: 0, error: err?.message || "CHECK_FAILED" },
              ssl: null,
              domain: null,
              checkedAt: Date.now()
            };
          }
        })
      )
  );
  return result;
}
