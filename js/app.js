/* ==========================================================================
   Public Entrance & Links Showcase (Theme, Unions, Links, 3 Styles & Auth)
   ========================================================================== */

let cachedLinks = [];
let cachedUnions = [];
let cachedSettings = {};
let cachedMirror = "weavatar.com";

let currentStyle = localStorage.getItem("links_style") || "detailed";
let isShuffle = true;
const shuffleOrderMap = new Map();
let turnstileWidgetId = null;
let turnstileToken = "";
let turnstileSiteKey = "1x00000000000000000000AA";
let turnstileEnabled = false;
let registrationEnabled = false;
let registerMode = false;
let twoFactorToken = "";

const { escapeHtml, formatAssetUrl, initTheme, toggleTheme, loadScriptOnce } = window.LinksShared;

// ==========================================================================
// Public Links & Unions Loading (Requirement 1 & 5)
// ==========================================================================
function applyPublicData(data) {
  if (!data) return;

  cachedLinks = data.links || [];
  cachedUnions = (data.unions || []).filter(item => item.status !== "hidden");
  if (data.shuffleEnabled !== undefined) {
    isShuffle = Boolean(data.shuffleEnabled);
  }
  if (data.gravatarMirror) {
    cachedMirror = String(data.gravatarMirror).trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/avatar\/?$/i, "")
      .replace(/\/+$/, "") || "weavatar.com";
    if (cachedMirror === "gravatar.bluecdn.com") cachedMirror = "weavatar.com";
  }

  // Site Title & Description
  if (data.title) {
    document.title = `${data.title} - 友情链接`;
    const brandEl = document.getElementById("site-brand-title");
    if (brandEl) brandEl.textContent = data.title;
    const heroTitleEl = document.getElementById("hero-title");
    if (heroTitleEl) heroTitleEl.textContent = data.title;
  }
  if (data.description) {
    const heroDescEl = document.getElementById("hero-desc");
    if (heroDescEl) heroDescEl.textContent = data.description;
    const metaDescEl = document.getElementById("page-desc");
    if (metaDescEl) metaDescEl.setAttribute("content", data.description);
  }
  if (data.favicon) {
    let fav = document.getElementById("site-favicon-link");
    if (!fav) {
      fav = document.createElement("link");
      fav.rel = "icon";
      fav.id = "site-favicon-link";
      document.head.appendChild(fav);
    }
    fav.href = formatAssetUrl(data.favicon);
  }

  renderUnions();
  renderLinks();
}

async function loadPublicData() {
  const cacheKey = "edgeone_links_public_cache";
  const etagKey = "edgeone_links_etag";
  let cachedData = null;

  // 1. SWR 阶段一：从 LocalStorage 立即以 0ms 呈现页面（避免任何白屏等待）
  try {
    const raw = localStorage.getItem(cacheKey);
    if (raw) {
      cachedData = JSON.parse(raw);
      applyPublicData(cachedData);
    }
  } catch (e) {}

  // 2. SWR 阶段二：使用 head 中提前发起的 Promise，或发起带 ETag 的请求
  try {
    const etag = localStorage.getItem(etagKey) || (cachedData && cachedData.version ? `"${cachedData.version}"` : "");
    const res = window.__PUBLIC_DATA_PROMISE__
      ? await window.__PUBLIC_DATA_PROMISE__
      : await fetch("/api/links", {
          headers: etag ? { "If-None-Match": etag } : {},
          cache: "no-cache"
        });

    // 304 Not Modified: 边缘或服务端数据未变更，直接使用缓存
    if (res.status === 304) {
      return;
    }

    if (!res.ok) throw new Error("无法获取链接数据");
    const data = await res.json();

    const newEtag = res.headers ? res.headers.get("etag") : (data.version ? `"${data.version}"` : "");
    if (newEtag) {
      try {
        localStorage.setItem(etagKey, newEtag);
      } catch (e) {}
    }

    const isUpdated = !cachedData ||
      (data.version && cachedData.version !== data.version) ||
      (data.updatedAt && cachedData.updatedAt !== data.updatedAt) ||
      JSON.stringify(cachedData.links) !== JSON.stringify(data.links) ||
      JSON.stringify(cachedData.unions) !== JSON.stringify(data.unions);

    if (isUpdated) {
      applyPublicData(data);
      try {
        localStorage.setItem(cacheKey, JSON.stringify(data));
      } catch (e) {}
    }
  } catch (err) {
    if (!cachedData) {
      console.error("加载公开数据失败:", err);
      renderUnions();
      renderLinks();
    }
  }
}

// Top Part: 联盟 (Unions - Matching https://www.eallion.com/links/#联盟)
function renderUnions() {
  const container = document.getElementById("unions-container");
  const countEl = document.getElementById("unions-count");
  if (countEl) countEl.textContent = cachedUnions.length;
  if (!container) return;

  if (cachedUnions.length === 0) {
    container.innerHTML = `<div class="empty-box" style="width: 100%;">暂未加入博客联盟</div>`;
    return;
  }

  container.innerHTML = cachedUnions.map(union => {
    const lightIcon = formatAssetUrl(union.iconLight || union.iconDark || "");
    const darkIcon = formatAssetUrl(union.iconDark || union.iconLight || "");
    const websiteIcon = formatAssetUrl(union.websiteIcon || "");

    const hasBadge = !!(lightIcon || darkIcon);
    const hasBothThemes = !!(lightIcon && darkIcon && lightIcon !== darkIcon);

    return `
      <a href="${escapeHtml(union.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(union.name)}" class="union-badge" id="union-badge-${escapeHtml(union.id)}">
        ${hasBadge ? (
          hasBothThemes ? `
            <img class="union-badge-img union-badge-light" src="${escapeHtml(lightIcon)}" alt="${escapeHtml(union.name)}" loading="lazy" decoding="async">
            <img class="union-badge-img union-badge-dark" src="${escapeHtml(darkIcon)}" alt="${escapeHtml(union.name)}" loading="lazy" decoding="async">
          ` : `
            <img class="union-badge-img" src="${escapeHtml(lightIcon || darkIcon)}" alt="${escapeHtml(union.name)}" loading="lazy" decoding="async">
          `
        ) : (
          websiteIcon ? `
            <img class="union-badge-mini-icon" src="${escapeHtml(websiteIcon)}" alt="${escapeHtml(union.name)}" loading="lazy" decoding="async" onerror="this.style.display='none';">
            <span class="union-badge-text">${escapeHtml(union.name)}</span>
          ` : `
            <span class="union-badge-text">${escapeHtml(union.name)}</span>
          `
        )}
      </a>
    `;
  }).join("");
}

function formatDisplayUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.hostname + (u.pathname === "/" ? "" : u.pathname);
  } catch {
    return (rawUrl || "").replace(/^https?:\/\//i, "").replace(/\/$/, "");
  }
}

// 为普通链接分配洗牌序号（置顶链接不参与洗牌）
function rebuildShuffleMap(force = false) {
  if (force || shuffleOrderMap.size === 0) {
    shuffleOrderMap.clear();
    const normals = cachedLinks.filter(l => !Boolean(l.pinned || l.isTop));
    // Fisher-Yates 洗牌
    const indices = normals.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = indices[i];
      indices[i] = indices[j];
      indices[j] = t;
    }
    normals.forEach((link, idx) => {
      shuffleOrderMap.set(link.id, indices[idx]);
    });
  }
}

// Bottom Part: 友情链接 (Friend Links with 3 Styles: 简约, 详情, 应用)
function renderLinks() {
  const container = document.getElementById("links-container");
  const countEl = document.getElementById("links-count");
  if (!container) return;

  // Apply current style class
  container.className = `links-grid style-${currentStyle}`;

  if (cachedLinks.length === 0) {
    if (countEl) countEl.textContent = 0;
    container.innerHTML = `<div class="empty-box">暂未添加友情链接</div>`;
    return;
  }

  if (countEl) countEl.textContent = cachedLinks.length;

  rebuildShuffleMap(false);

  // 排序：置顶始终排在最前面并按 order 升序，非置顶根据后台配置 isShuffle 决定是否随机
  const pinnedList = cachedLinks.filter(l => Boolean(l.pinned || l.isTop));
  const normalList = cachedLinks.filter(l => !Boolean(l.pinned || l.isTop));

  pinnedList.sort((a, b) => (a.order || 999) - (b.order || 999));

  if (isShuffle) {
    normalList.sort((a, b) => {
      const ordA = shuffleOrderMap.get(a.id) ?? 999;
      const ordB = shuffleOrderMap.get(b.id) ?? 999;
      return ordA - ordB;
    });
  } else {
    normalList.sort((a, b) => (a.order || 999) - (b.order || 999));
  }

  const sortedLinks = pinnedList.concat(normalList);
  const defaultAvatar = `https://${cachedMirror}/avatar/00000000000000000000000000000000?d=mp`;

  container.innerHTML = sortedLinks.map(link => {
    const avatarSrc = link.avatar || link.favicon || defaultAvatar;
    const displayUrl = formatDisplayUrl(link.url);
    const faviconSrc = link.favicon || "";

    const health = link.health;

    let sslLockHtml = "";
    if (health) {
      const isSslValid = Boolean(health.sslValid && (health.sslDays === null || health.sslDays > 0));
      const sslClass = isSslValid ? "valid" : "invalid";
      const sslTitle = isSslValid ? "SSL 证书有效" : "SSL 证书无效或已过期";
      sslLockHtml = `<svg class="ssl-lock-icon ${sslClass}" width="13" height="13" viewBox="0 0 24 24" title="${sslTitle}"><path d="M0 0h24v24H0z" fill="none"/><path fill="currentColor" d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2m-6 9c-1.1 0-2-.9-2-2s.9-2 2-2s2 .9 2 2s-.9 2-2 2M9 8V6c0-1.66 1.34-3 3-3s3 1.34 3 3v2z"/></svg>`;
    } else if (link.url) {
      const isHttps = link.url.toLowerCase().startsWith("https://") || !link.url.toLowerCase().startsWith("http://");
      const sslClass = isHttps ? "valid" : "invalid";
      const sslTitle = isHttps ? "SSL 证书有效" : "无 SSL 证书";
      sslLockHtml = `<svg class="ssl-lock-icon ${sslClass}" width="13" height="13" viewBox="0 0 24 24" title="${sslTitle}"><path d="M0 0h24v24H0z" fill="none"/><path fill="currentColor" d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2m-6 9c-1.1 0-2-.9-2-2s.9-2 2-2s2 .9 2 2s-.9 2-2 2M9 8V6c0-1.66 1.34-3 3-3s3 1.34 3 3v2z"/></svg>`;
    }

    let domainExpiredHtml = "";
    if (health && typeof health.domainDays === "number" && health.domainDays <= 0) {
      domainExpiredHtml = `<svg class="domain-expired-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" title="域名已过期"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`;
    }

    return `
      <a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer" class="link-card" id="link-card-${escapeHtml(link.id)}">
        <div class="card-top">
          <div class="link-avatar-wrap">
            <img class="link-avatar" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(link.title)}" loading="lazy" decoding="async" onerror="this.onerror=null;if(this.src!=='${defaultAvatar}')this.src='${defaultAvatar}';">
            ${link.favicon && link.avatar ? `<img class="link-favicon-mini" src="${escapeHtml(link.favicon)}" alt="" loading="lazy" decoding="async">` : ""}
          </div>
          <div class="link-title-group">
            <div class="link-title" title="${escapeHtml(link.title)}">
              ${faviconSrc ? `<img class="link-title-favicon" src="${escapeHtml(faviconSrc)}" alt="" loading="lazy" decoding="async">` : ""}
              <span>${escapeHtml(link.title)}</span>
              ${Boolean(link.pinned || link.isTop) ? `<span class="link-pinned-badge" title="置顶链接">置顶</span>` : ""}
            </div>
            ${link.author ? `<div class="link-meta"><span class="link-author">@${escapeHtml(link.author)}</span></div>` : ""}
            <div class="link-url-text" title="${escapeHtml(link.url)}">
              ${sslLockHtml}
              <span>${escapeHtml(displayUrl)}</span>
              ${domainExpiredHtml}
            </div>
          </div>
        </div>
        <div class="link-desc" title="${escapeHtml(link.description || '暂无描述')}">${escapeHtml(link.description || '暂无描述')}</div>
      </a>
    `;
  }).join("");
}

// Style Switcher Handling
function setLinkStyle(style) {
  if (!["simple", "detailed", "app"].includes(style)) return;
  currentStyle = style;
  localStorage.setItem("links_style", style);

  // Update switcher buttons active state
  document.querySelectorAll("#links-style-switcher .style-btn").forEach(btn => {
    if (btn.dataset.style === style) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
  });

  const container = document.getElementById("links-container");
  if (container) {
    container.className = `links-grid style-${style}`;
  }
}

// ==========================================================================
// Login Entry & Modal (Requirement 2 & 6)
// ==========================================================================
function setLoginMode(isRegister) {
  registerMode = isRegister;
  twoFactorToken = "";
  const titleEl = document.querySelector("#login-modal .modal-title");
  if (titleEl) titleEl.textContent = registerMode ? "注册账号" : "管理控制台登录";
  const submitBtn = document.getElementById("portal-submit-btn");
  if (submitBtn) submitBtn.textContent = registerMode ? "注 册" : "登 录";
  const twoFa = document.getElementById("portal-2fa-group");
  if (twoFa) twoFa.style.display = "none";
  const passkeyBtn = document.getElementById("portal-passkey-btn");
  if (passkeyBtn) passkeyBtn.style.display = registerMode ? "none" : "block";
  const toggleBtn = document.getElementById("portal-register-toggle");
  if (toggleBtn) toggleBtn.textContent = registerMode ? "返回登录" : "注册账号";
  const pwd = document.getElementById("portal-password");
  if (pwd) {
    pwd.placeholder = registerMode ? "至少 6 位密码" : "输入密码";
    pwd.autocomplete = registerMode ? "new-password" : "current-password";
  }
  hideError();
}

function openLoginModal() {
  const modal = document.getElementById("login-modal");
  if (modal) {
    modal.classList.add("active");
    hideError();
    setLoginMode(false);
    const username = document.getElementById("portal-username");
    if (username) {
      username.value = "";
      setTimeout(() => username.focus(), 150);
    }
    const pwd = document.getElementById("portal-password");
    if (pwd) pwd.value = "";
    initAuthStatus();
  }
}

function closeLoginModal() {
  const modal = document.getElementById("login-modal");
  if (modal) {
    modal.classList.remove("active");
    hideError();
  }
}

async function initAuthStatus() {
  try {
    const res = await fetch("/api/admin/auth");
    if (res.ok) {
      const data = await res.json();
      turnstileEnabled = Boolean(data.turnstileEnabled);
      registrationEnabled = Boolean(data.registrationEnabled);
      if (data.turnstileSiteKey) turnstileSiteKey = data.turnstileSiteKey;
    }
  } catch {
    turnstileEnabled = false;
    registrationEnabled = false;
  }

  const toggleBtn = document.getElementById("portal-register-toggle");
  if (toggleBtn) toggleBtn.style.display = registrationEnabled ? "inline-flex" : "none";
  if (!registrationEnabled && registerMode) setLoginMode(false);

  const group = document.getElementById("turnstile-group");
  if (!group) return;
  if (!turnstileEnabled) {
    group.style.display = "none";
    return;
  }
  group.style.display = "flex";
  loadScriptOnce("https://challenges.cloudflare.com/turnstile/v0/api.js", "cf-turnstile-script")
    .then(renderTurnstileWidget)
    .catch(() => showError("Turnstile 验证组件加载异常，请刷新重试"));
}

function renderTurnstileWidget() {
  const container = document.getElementById("turnstile-container");
  if (!container || turnstileWidgetId !== null) return;
  try {
    const currentTheme = document.documentElement.getAttribute("data-theme") || "auto";
    turnstileWidgetId = window.turnstile.render("#turnstile-container", {
      sitekey: turnstileSiteKey,
      theme: currentTheme === "dark" ? "dark" : "light",
      callback: (token) => {
        turnstileToken = token;
        const hiddenTokenInput = document.getElementById("cf-turnstile-token");
        if (hiddenTokenInput) hiddenTokenInput.value = token;
        hideError();
      },
      "expired-callback": () => {
        turnstileToken = "";
        const hiddenTokenInput = document.getElementById("cf-turnstile-token");
        if (hiddenTokenInput) hiddenTokenInput.value = "";
      },
      "error-callback": () => showError("Turnstile 验证组件加载异常，请刷新重试")
    });
  } catch (err) {
    console.error("Turnstile render error:", err);
  }
}

function showError(msg) {
  const errEl = document.getElementById("login-error");
  if (errEl) {
    errEl.textContent = msg;
    errEl.style.display = "block";
  }
}

function hideError() {
  const errEl = document.getElementById("login-error");
  if (errEl) errEl.style.display = "none";
}

async function handlePortalLogin(e) {
  e.preventDefault();
  hideError();
  const usernameInput = document.getElementById("portal-username");
  const passwordInput = document.getElementById("portal-password");
  const username = usernameInput ? usernameInput.value.trim() : "";
  const password = passwordInput ? passwordInput.value : "";
  const submitBtn = document.getElementById("portal-submit-btn");
  const originalLabel = registerMode ? "注 册" : "登 录";

  if (!twoFactorToken) {
    if (!username) return showError("请输入账号名");
    if (!password) return showError("请输入密码");
    if (turnstileEnabled && !turnstileToken) return showError("请先完成 Cloudflare Turnstile 人机验证");
  }

  let payload;
  if (twoFactorToken) {
    const codeInput = document.getElementById("portal-totp-code");
    const code = codeInput ? codeInput.value.trim() : "";
    if (!code) return showError("请输入两步验证码");
    payload = { action: "login-2fa", twoFactorToken, totpCode: code };
  } else if (registerMode) {
    payload = { action: "register", username, password: password };
    if (turnstileEnabled && turnstileToken) payload.turnstileToken = turnstileToken;
  } else {
    payload = { action: "login", username, password: password };
    if (turnstileEnabled && turnstileToken) payload.turnstileToken = turnstileToken;
  }

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "正在验证...";
  }
  try {
    const res = await fetch("/api/admin/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok && data.requires2FA) {
      twoFactorToken = data.twoFactorToken;
      const group = document.getElementById("portal-2fa-group");
      if (group) group.style.display = "block";
      if (submitBtn) submitBtn.textContent = "验证并登录";
      const codeInput = document.getElementById("portal-totp-code");
      if (codeInput) {
        codeInput.value = "";
        codeInput.focus();
      }
      return;
    }
    if (res.ok && data.token) {
      localStorage.setItem("admin_token", data.token);
      if (submitBtn) submitBtn.textContent = "验证成功，跳转中...";
      window.location.replace("/admin.html");
    } else {
      showError(data.error || "登录失败");
      if (window.turnstile && turnstileWidgetId !== null) {
        window.turnstile.reset(turnstileWidgetId);
        turnstileToken = "";
      }
    }
  } catch (err) {
    showError("请求失败：" + err.message);
  } finally {
    if (submitBtn && submitBtn.textContent !== "验证成功，跳转中...") {
      submitBtn.disabled = false;
      submitBtn.textContent = twoFactorToken ? "验证并登录" : originalLabel;
    }
  }
}

async function handlePasskeyLogin() {
  hideError();
  if (!window.SimpleWebAuthnBrowser) {
    showError("当前浏览器不支持 Passkey");
    return;
  }
  const btn = document.getElementById("portal-passkey-btn");
  if (btn) btn.disabled = true;
  try {
    const optRes = await fetch("/api/admin/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "passkey-login-options" })
    });
    const optData = await optRes.json();
    if (!optRes.ok) throw new Error(optData.error || "无法开始 Passkey 登录");
    const response = await window.SimpleWebAuthnBrowser.startAuthentication({
      optionsJSON: optData.options
    });
    const verifyRes = await fetch("/api/admin/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "passkey-login-verify",
        challengeToken: optData.challengeToken,
        response
      })
    });
    const data = await verifyRes.json();
    if (!verifyRes.ok || !data.token) throw new Error(data.error || "Passkey 登录失败");
    localStorage.setItem("admin_token", data.token);
    window.location.replace("/admin.html");
  } catch (err) {
    showError(err.message || "Passkey 登录失败");
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ==========================================================================
// DOM Initialization
// ==========================================================================
document.addEventListener("DOMContentLoaded", () => {
  initTheme();

  // Style buttons initial state
  document.querySelectorAll("#links-style-switcher .style-btn").forEach(btn => {
    if (btn.dataset.style === currentStyle) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
    btn.addEventListener("click", () => setLinkStyle(btn.dataset.style));
  });

  // Load public data
  loadPublicData();

  // Theme toggle button
  const themeBtn = document.getElementById("theme-toggle-btn");
  if (themeBtn) {
    themeBtn.addEventListener("click", toggleTheme);
  }

  // Login entry button
  const loginEntryBtn = document.getElementById("btn-login-entry");
  if (loginEntryBtn) {
    loginEntryBtn.addEventListener("click", () => {
      // If already has token, directly navigate to admin
      const token = localStorage.getItem("admin_token");
      if (token) {
        window.location.href = "/admin.html";
      } else {
        openLoginModal();
      }
    });
  }

  // Modal close buttons
  const modalCloseBtn = document.getElementById("modal-close-btn");
  if (modalCloseBtn) {
    modalCloseBtn.addEventListener("click", closeLoginModal);
  }

  const loginModal = document.getElementById("login-modal");
  if (loginModal) {
    loginModal.addEventListener("click", (e) => {
      if (e.target === loginModal) closeLoginModal();
    });
  }

  // Login Form
  const form = document.getElementById("portal-login-form");
  if (form) {
    form.addEventListener("submit", handlePortalLogin);
  }

  const passwordInput = document.getElementById("portal-password");
  if (passwordInput) {
    passwordInput.addEventListener("input", hideError);
  }
  const passkeyBtn = document.getElementById("portal-passkey-btn");
  if (passkeyBtn) passkeyBtn.addEventListener("click", handlePasskeyLogin);
  const registerToggle = document.getElementById("portal-register-toggle");
  if (registerToggle) registerToggle.addEventListener("click", () => setLoginMode(!registerMode));
});
