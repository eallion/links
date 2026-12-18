(function () {
  "use strict";

  const SVG_MOON = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>`;
  const SVG_SUN = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>`;

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function formatAssetUrl(str) {
    if (!str) return "";
    const s = String(str).trim();
    if (/^(?:https?:|data:)/i.test(s) || s.startsWith("/api/file")) return s;
    return `/api/file?key=${encodeURIComponent(s)}`;
  }

  function extractDomain(inputUrl) {
    if (!inputUrl) return "";
    try {
      const clean = String(inputUrl).trim();
      const target = clean.includes("://") ? clean : "https://" + clean;
      return new URL(target).hostname;
    } catch {
      return String(inputUrl)
        .replace(/^(?:https?:\/\/)?(?:www\.)?/i, "")
        .split("/")[0]
        .split(":")[0]
        .trim();
    }
  }

  function normalizeMirror(value) {
    const m = String(value || "weavatar.com")
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/avatar\/?$/i, "")
      .replace(/\/+$/, "");
    const resolved = m || "weavatar.com";
    return resolved === "gravatar.bluecdn.com" ? "weavatar.com" : resolved;
  }

  function updateThemeIcons(theme) {
    document.querySelectorAll(".theme-toggle-icon, #theme-toggle-icon").forEach((iconEl) => {
      iconEl.innerHTML = theme === "dark" ? SVG_MOON : SVG_SUN;
    });
  }

  function initTheme() {
    const saved = localStorage.getItem("links_theme");
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = saved || (prefersDark ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", theme);
    updateThemeIcons(theme);
    return theme;
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "dark";
    const target = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", target);
    localStorage.setItem("links_theme", target);
    updateThemeIcons(target);
    return target;
  }

  const scriptPromises = {};
  function loadScriptOnce(src, id) {
    if (document.getElementById(id)) return Promise.resolve();
    if (scriptPromises[src]) return scriptPromises[src];
    scriptPromises[src] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      if (id) s.id = id;
      s.src = src;
      s.async = true;
      s.defer = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error("脚本加载失败"));
      document.head.appendChild(s);
    });
    return scriptPromises[src];
  }

  window.LinksShared = {
    loadScriptOnce,
    escapeHtml,
    formatAssetUrl,
    extractDomain,
    normalizeMirror,
    initTheme,
    toggleTheme,
    updateThemeIcons
  };
})();
