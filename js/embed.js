/**
 * EdgeOne Links - Standalone Self-Contained Embed Script
 * 独立单脚本挂载，样式由 /css/embed.css 提供，像现代评论系统（Waline / Twikoo）一样即插即用
 *
 * 最简用法：
 * <div id="links"></div>
 * <script src="https://<你的域名>/js/embed.js" defer></script>
 *
 * 自定义参数用法（支持 HTML 属性或 JS 编程式调用）：
 * <div id="links"
 *      data-style="detailed"
 *      data-shuffle="true"
 *      data-columns="detailed:3,simple:4,app:6"
 *      data-show-switcher="true"
 *      data-show-unions="true"
 *      data-theme="auto"></div>
 * <script src="https://<你的域名>/js/embed.js" defer></script>
 */

(function () {
  'use strict';

  // 1. 样式表由 /css/embed.css 提供，EdgeOne 静态资源长缓存
  function injectStyles(api) {
    if (document.getElementById('edgeone-links-style')) return;
    const link = document.createElement('link');
    link.id = 'edgeone-links-style';
    link.rel = 'stylesheet';
    link.href = `${api || ''}/css/embed.css?v=4`;
    document.head.appendChild(link);
  }

  // 3. 解析布尔与数字配置工具
  function parseBool(val, defaultVal) {
    if (val === undefined || val === null || val === '') return defaultVal;
    if (typeof val === 'boolean') return val;
    const s = String(val).trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }

  function parseNumber(val, defaultVal) {
    if (val === undefined || val === null || val === '') return defaultVal;
    const n = Number(val);
    return isNaN(n) ? defaultVal : n;
  }

  // 4. HTML 字符转义工具
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // 5. 格式化友链展示域名
  function formatDisplayUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      return u.hostname + (u.pathname === '/' ? '' : u.pathname);
    } catch (e) {
      return (rawUrl || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
    }
  }

  // 6. 查找目标容器
  function getContainer(selector) {
    if (selector) {
      if (typeof selector === 'string') return document.querySelector(selector);
      if (selector instanceof HTMLElement) return selector;
    }
    return (
      document.getElementById('links') ||
      document.getElementById('links-container') ||
      document.getElementById('eallion-links') ||
      document.querySelector('[data-links-mount]')
    );
  }

  // 7. 合并配置项（优先级：显式入参 > 容器 data-* > 脚本 data-* > 默认值）
  function resolveOptions(userOpts = {}) {
    const curScript = document.currentScript;
    let scriptOrigin = '';
    let scriptDataset = {};

    if (curScript) {
      if (curScript.src) {
        try {
          scriptOrigin = new URL(curScript.src).origin;
        } catch (e) {}
      }
      scriptDataset = curScript.dataset || {};
    }

    if (!scriptOrigin && typeof window !== 'undefined' && window.location) {
      scriptOrigin = window.location.origin || '';
    }

    const mountEl = getContainer(userOpts.el || scriptDataset.el);
    const containerDataset = mountEl ? (mountEl.dataset || {}) : {};

    // 参数优先级聚合
    const getVal = (key, defaultVal) => {
      if (userOpts[key] !== undefined) return userOpts[key];
      if (containerDataset[key] !== undefined) return containerDataset[key];
      if (scriptDataset[key] !== undefined) return scriptDataset[key];
      return defaultVal;
    };

    const api = String(getVal('api', scriptOrigin)).replace(/\/+$/, '');
    const shuffle = parseBool(getVal('shuffle', true), true);
    const hasExplicitShuffle = (userOpts.shuffle !== undefined) || (containerDataset.shuffle !== undefined) || (scriptDataset.shuffle !== undefined);
    const style = String(getVal('style', 'detailed')).toLowerCase();
    const showSwitcher = parseBool(getVal('showSwitcher', true), true);
    const showPoweredBy = parseBool(getVal('showPoweredBy', true), true);
    const showSearch = parseBool(getVal('showSearch', true), true);
    const showUnions = parseBool(getVal('showUnions', true), true);
    const showLinks = parseBool(getVal('showLinks', true), true);
    const rememberStyle = parseBool(getVal('rememberStyle', true), true);
    const rememberShuffle = parseBool(getVal('rememberShuffle', true), true);
    const theme = String(getVal('theme', 'auto')).toLowerCase();
    const limit = parseNumber(getVal('limit', 0), 0);
    const target = String(getVal('target', '_blank'));
    const rel = String(getVal('rel', 'noopener noreferrer'));
    const showHealth = parseBool(getVal('showHealth', true), true);

    // 列数配置（支持模式联动、独立设置与复合规则）
    const columns = getVal('columns', 'auto');
    const columnsDetailed = getVal('columnsDetailed', null);
    const columnsSimple = getVal('columnsSimple', null);
    const columnsApp = getVal('columnsApp', null);

    return {
      mountEl,
      api,
      shuffle,
      hasExplicitShuffle,
      style: ['simple', 'detailed', 'app'].includes(style) ? style : 'detailed',
      showSwitcher,
      showPoweredBy,
      showSearch,
      showUnions,
      showLinks,
      rememberStyle,
      rememberShuffle,
      theme: ['auto', 'dark', 'light'].includes(theme) ? theme : 'auto',
      limit,
      target,
      rel,
      showHealth,
      columns,
      columnsDetailed,
      columnsSimple,
      columnsApp
    };
  }

  // 8. 解析多风格列数配置（支持模式联动与独立定制）
  function parseColumnsConfig(userCols, colsDetailed, colsSimple, colsApp) {
    let d = colsDetailed;
    let s = colsSimple;
    let a = colsApp;

    if (userCols && userCols !== 'auto') {
      if (typeof userCols === 'object' && userCols !== null) {
        if (userCols.detailed !== undefined) d = userCols.detailed;
        if (userCols.simple !== undefined) s = userCols.simple;
        if (userCols.app !== undefined) a = userCols.app;
      } else {
        const str = String(userCols).trim();
        if (str.includes(':')) {
          // 格式: detailed:3,simple:4,app:6 或 detailed:3; simple:4
          str.split(/[,;]/).forEach(function (part) {
            const kv = part.split(':').map(function (x) { return x.trim(); });
            if (kv.length === 2) {
              const k = kv[0].toLowerCase();
              const v = kv[1];
              if (k === 'detailed' || k === 'details') d = v;
              else if (k === 'simple') s = v;
              else if (k === 'app') a = v;
            }
          });
        } else if (str.includes(',')) {
          // 格式: 3,4,6 (对应 detailed, simple, app)
          const parts = str.split(',').map(function (x) { return x.trim(); });
          if (parts[0]) d = parts[0];
          if (parts[1]) s = parts[1];
          if (parts[2]) a = parts[2];
        } else if (/^\d+$/.test(str)) {
          // 单一纯数字 "3" 或 3: 作为详细风格基准，简约与应用风格智能递增推导
          const n = parseInt(str, 10);
          if (n > 0) {
            d = n;
            s = Math.min(n + 1, 6);
            a = Math.min(Math.max(n * 2, 4), 8);
          }
        } else {
          d = str;
        }
      }
    }

    function formatGridCol(val) {
      if (!val || val === 'auto') return null;
      const num = parseInt(val, 10);
      if (!isNaN(num) && num > 0 && String(num) === String(val).trim()) {
        return `repeat(${num}, minmax(0, 1fr))`;
      }
      return String(val);
    }

    return {
      detailed: formatGridCol(d),
      simple: formatGridCol(s),
      app: formatGridCol(a)
    };
  }

  // 8.5 骨架屏结构生成器
  function generateSkeletonLinks(count) {
    const total = count || 6;
    let html = '';
    for (let i = 0; i < total; i++) {
      html += `
        <div class="skeleton-card">
          <div class="skeleton-avatar"></div>
          <div class="skeleton-info">
            <div class="skeleton-line skeleton-title"></div>
            <div class="skeleton-line skeleton-meta"></div>
            <div class="skeleton-line skeleton-desc"></div>
          </div>
        </div>
      `;
    }
    return html;
  }

  function generateSkeletonUnions(count) {
    const total = count || 4;
    let html = '';
    for (let i = 0; i < total; i++) {
      html += '<div class="skeleton-badge"></div>';
    }
    return html;
  }

  // 9. 核心挂载与渲染逻辑
  async function mount(userOpts = {}) {
    const opts = resolveOptions(userOpts);
    injectStyles(opts.api);
    const mountEl = opts.mountEl;

    if (!mountEl) {
      console.warn('[EdgeOne Links] 未找到挂载容器 (#links 或指定选择器)');
      return;
    }

    // 补全绝对域名
    function resolveAssetUrl(str) {
      if (!str) return '';
      const s = String(str).trim();
      if (s.startsWith('http://') || s.startsWith('https://') || s.startsWith('data:')) {
        return s;
      }
      if (s.startsWith('/api/file')) {
        return `${opts.api}${s}`;
      }
      if (s.startsWith('/')) {
        return `${opts.api}${s}`;
      }
      return `${opts.api}/api/file?key=${encodeURIComponent(s)}`;
    }

    // 主题样式类注入
    mountEl.classList.add('links-page-wrapper');
    mountEl.classList.remove('theme-dark', 'theme-light');
    if (opts.theme === 'dark') mountEl.classList.add('theme-dark');
    if (opts.theme === 'light') mountEl.classList.add('theme-light');

    // 多风格列数自定义计算与注入（CSS Variables）
    const parsedCols = parseColumnsConfig(
      opts.columns,
      opts.columnsDetailed,
      opts.columnsSimple,
      opts.columnsApp
    );

    if (parsedCols.detailed) {
      mountEl.style.setProperty('--links-grid-cols-detailed', parsedCols.detailed);
    } else {
      mountEl.style.removeProperty('--links-grid-cols-detailed');
    }

    if (parsedCols.simple) {
      mountEl.style.setProperty('--links-grid-cols-simple', parsedCols.simple);
    } else {
      mountEl.style.removeProperty('--links-grid-cols-simple');
    }

    if (parsedCols.app) {
      mountEl.style.setProperty('--links-grid-cols-app', parsedCols.app);
    } else {
      mountEl.style.removeProperty('--links-grid-cols-app');
    }

    // 风格偏好记忆优先读取
    let currentStyle = opts.style;
    if (opts.rememberStyle && opts.showSwitcher) {
      try {
        const saved = localStorage.getItem('edgeone_links_style');
        if (saved && ['simple', 'detailed', 'app'].includes(saved)) {
          currentStyle = saved;
        }
      } catch (e) {}
    }

    // 随机状态读取
    let isShuffle = opts.shuffle;
    if (opts.rememberShuffle) {
      try {
        const savedShuffle = localStorage.getItem('edgeone_links_shuffle');
        if (savedShuffle !== null) {
          isShuffle = savedShuffle === 'true';
        }
      } catch (e) {}
    }

    const shuffleOrderMap = new Map();
    let currentLinksData = null;

    // 1. SWR 阶段一：同步读取 LocalStorage 缓存，支持 0ms 瞬间直出
    const cacheKey = `edgeone_links_cache_${opts.api}`;
    const etagKey = `${cacheKey}_etag`;
    let cachedData = null;
    try {
      const rawCache = localStorage.getItem(cacheKey);
      if (rawCache) {
        cachedData = JSON.parse(rawCache);
      }
    } catch (e) {}

    const hasCachedUnions = Boolean(cachedData && Array.isArray(cachedData.unions) && cachedData.unions.length > 0);
    const hasCachedLinks = Boolean(cachedData && Array.isArray(cachedData.links) && cachedData.links.length > 0);

    // 默认展示骨架（若命中缓存则预置容器，由 renderContent 瞬间灌入数据）
    let htmlBuilder = '';

    if (opts.showUnions) {
      const unionsCount = hasCachedUnions ? cachedData.unions.filter(function (u) { return u.status !== 'hidden'; }).length : 0;
      htmlBuilder += `
        <!-- 博客联盟 -->
        <section id="section-unions" class="content-section" style="margin-bottom: 3.5rem;">
          <div class="section-head" style="margin-top: 0;">
            <h3 class="section-title">
              <span>博客联盟</span>
              <span id="unions-count" class="section-count">${unionsCount}</span>
            </h3>
          </div>
          <div id="unions-container" class="unions-badges">
            ${hasCachedUnions ? '' : generateSkeletonUnions(4)}
          </div>
        </section>
      `;
    }

    if (opts.showLinks) {
      const linksCount = hasCachedLinks ? cachedData.links.length : 0;
      htmlBuilder += `
        <!-- 友情链接 -->
        <section id="section-links" class="content-section">
          <div class="section-head" style="${opts.showUnions ? '' : 'margin-top: 0;'}">
            <h3 class="section-title">
              <span>友情链接</span>
              <span id="links-count" class="section-count">${linksCount}</span>
            </h3>

            <div class="section-actions">
              ${opts.showPoweredBy ? `
                <span class="links-powered-by">
                  Powered by <a href="https://github.com/eallion/links" target="${escapeHtml(opts.target)}" rel="${escapeHtml(opts.rel)}">Links</a>
                </span>
              ` : ''}

              ${opts.showSwitcher ? `
                <div class="style-switcher" id="links-style-switcher">
                  <button type="button" class="style-btn ${currentStyle === 'simple' ? 'active' : ''}" data-style="simple" title="简约风格">简约</button>
                  <button type="button" class="style-btn ${currentStyle === 'detailed' ? 'active' : ''}" data-style="detailed" title="详情风格">详情</button>
                  <button type="button" class="style-btn ${currentStyle === 'app' ? 'active' : ''}" data-style="app" title="应用风格">应用</button>
                </div>
              ` : ''}
            </div>
          </div>

          <div id="links-grid-box" class="links-grid style-${currentStyle}">
            ${hasCachedLinks ? '' : generateSkeletonLinks(6)}
          </div>
        </section>
      `;
    }

    mountEl.innerHTML = htmlBuilder;

    function applyStyle(styleName) {
      if (!['simple', 'detailed', 'app'].includes(styleName)) return;
      currentStyle = styleName;
      if (opts.rememberStyle && opts.showSwitcher) {
        try {
          localStorage.setItem('edgeone_links_style', styleName);
        } catch (e) {}
      }

      mountEl.querySelectorAll('.style-btn').forEach(function (btn) {
        btn.classList.toggle('active', btn.dataset.style === styleName);
      });

      const gridBox = mountEl.querySelector('#links-grid-box');
      if (gridBox) {
        gridBox.className = `links-grid style-${styleName}`;
      }
    }

    // 绑定风格切换按钮事件（全局单次绑定）
    if (opts.showSwitcher) {
      mountEl.querySelectorAll('.style-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          applyStyle(btn.dataset.style);
        });
      });
    }

    function rebuildShuffleMap(force, linksList) {
      if (force || shuffleOrderMap.size === 0) {
        shuffleOrderMap.clear();
        const normals = (linksList || []).filter(function (l) { return !Boolean(l.pinned || l.isTop); });
        const indices = normals.map(function (_, i) { return i; });
        for (let i = indices.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const t = indices[i];
          indices[i] = indices[j];
          indices[j] = t;
        }
        normals.forEach(function (link, idx) {
          shuffleOrderMap.set(link.id, indices[idx]);
        });
      }
    }

    function renderLinksList(data) {
      if (!opts.showLinks) return;
      const lBox = mountEl.querySelector('#links-grid-box');
      const lCount = mountEl.querySelector('#links-count');
      const rawLinks = (data.links || []).slice();

      if (data.shuffleEnabled !== undefined && !opts.hasExplicitShuffle) {
        isShuffle = Boolean(data.shuffleEnabled);
      }

      rebuildShuffleMap(false, rawLinks);

      if (lCount) lCount.textContent = rawLinks.length;

      if (rawLinks.length === 0) {
        if (lBox) {
          lBox.innerHTML = '<div class="empty-box">暂未添加友情链接</div>';
        }
        return;
      }

      // 排序：置顶始终在最前面按 order 升序，非置顶根据 isShuffle 决定是否随机
      const pinnedList = rawLinks.filter(function (l) { return Boolean(l.pinned || l.isTop); });
      const normalList = rawLinks.filter(function (l) { return !Boolean(l.pinned || l.isTop); });

      pinnedList.sort(function (a, b) { return (a.order || 999) - (b.order || 999); });

      if (isShuffle) {
        normalList.sort(function (a, b) {
          const ordA = shuffleOrderMap.get(a.id) ?? 999;
          const ordB = shuffleOrderMap.get(b.id) ?? 999;
          return ordA - ordB;
        });
      } else {
        normalList.sort(function (a, b) { return (a.order || 999) - (b.order || 999); });
      }

      let displayList = pinnedList.concat(normalList);

      // 数量限制
      if (opts.limit > 0 && displayList.length > opts.limit) {
        displayList = displayList.slice(0, opts.limit);
      }

      const mirrorDomain = String(data.gravatarMirror || 'weavatar.com').trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/avatar\/?$/i, '')
        .replace(/\/+$/, '') || 'weavatar.com';
      const normalizedMirror = mirrorDomain === 'gravatar.bluecdn.com' ? 'weavatar.com' : mirrorDomain;
      const defaultAvatarPlaceholder = `https://${normalizedMirror}/avatar/00000000000000000000000000000000?d=mp`;

      if (lBox && displayList.length > 0) {
        lBox.innerHTML = displayList.map(function (link) {
          const rawAvatar = link.avatar || link.avatarUrl || '';
          const rawFavicon = link.favicon || '';
          let avatarSrc = '';
          if (rawAvatar) {
            avatarSrc = resolveAssetUrl(rawAvatar);
          } else if (rawFavicon) {
            avatarSrc = resolveAssetUrl(rawFavicon);
          } else {
            avatarSrc = defaultAvatarPlaceholder;
          }
          const faviconSrc = resolveAssetUrl(rawFavicon);
          const displayUrl = formatDisplayUrl(link.url);

          let sslLockHtml = '';
          if (link.health) {
            const isSslValid = Boolean(link.health.sslValid && (link.health.sslDays === null || link.health.sslDays > 0));
            const sslClass = isSslValid ? 'valid' : 'invalid';
            const sslTitle = isSslValid ? 'SSL 证书有效' : 'SSL 证书无效或已过期';
            sslLockHtml = `<svg class="ssl-lock-icon ${sslClass}" width="13" height="13" viewBox="0 0 24 24" title="${sslTitle}"><path d="M0 0h24v24H0z" fill="none"/><path fill="currentColor" d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2m-6 9c-1.1 0-2-.9-2-2s.9-2 2-2s2 .9 2 2s-.9 2-2 2M9 8V6c0-1.66 1.34-3 3-3s3 1.34 3 3v2z"/></svg>`;
          } else if (link.url) {
            const isHttps = link.url.toLowerCase().startsWith('https://') || !link.url.toLowerCase().startsWith('http://');
            const sslClass = isHttps ? 'valid' : 'invalid';
            const sslTitle = isHttps ? 'SSL 证书有效' : '无 SSL 证书';
            sslLockHtml = `<svg class="ssl-lock-icon ${sslClass}" width="13" height="13" viewBox="0 0 24 24" title="${sslTitle}"><path d="M0 0h24v24H0z" fill="none"/><path fill="currentColor" d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2m-6 9c-1.1 0-2-.9-2-2s.9-2 2-2s2 .9 2 2s-.9 2-2 2M9 8V6c0-1.66 1.34-3 3-3s3 1.34 3 3v2z"/></svg>`;
          }

          let domainExpiredHtml = '';
          if (link.health && typeof link.health.domainDays === 'number' && link.health.domainDays <= 0) {
            domainExpiredHtml = `<svg class="domain-expired-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" title="域名已过期"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`;
          }

          return `
            <a href="${escapeHtml(link.url)}" target="${escapeHtml(opts.target)}" rel="${escapeHtml(opts.rel)}" class="link-card" id="link-card-${escapeHtml(link.id)}">
              <div class="card-top">
                <div class="link-avatar-wrap">
                  <img class="link-avatar" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(link.title)}" loading="lazy" onerror="this.onerror=null;if(this.src!=='${defaultAvatarPlaceholder}')this.src='${defaultAvatarPlaceholder}';">
                  ${faviconSrc && rawAvatar ? `<img class="link-favicon-mini" src="${escapeHtml(faviconSrc)}" alt="" loading="lazy">` : ''}
                </div>
                <div class="link-title-group">
                  <div class="link-title" title="${escapeHtml(link.title)}">
                    ${faviconSrc ? `<img class="link-title-favicon" src="${escapeHtml(faviconSrc)}" alt="" loading="lazy">` : ''}
                    <span>${escapeHtml(link.title)}</span>
                    ${Boolean(link.pinned || link.isTop) ? `<span class="link-pinned-badge" title="置顶链接">置顶</span>` : ''}
                  </div>
                  ${link.author ? `<div class="link-meta"><span class="link-author">@${escapeHtml(link.author)}</span></div>` : ''}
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
        }).join('');

        // 同步当前风格类
        applyStyle(currentStyle);

      } else if (lBox) {
        lBox.innerHTML = '<div class="empty-box">暂未添加友情链接</div>';
      }
    }

    function renderContent(data) {
      if (!data) return;
      currentLinksData = data;

      // 1. 渲染博客联盟
      if (opts.showUnions) {
        const uBox = mountEl.querySelector('#unions-container');
        const uCount = mountEl.querySelector('#unions-count');
        const unions = (data.unions || []).filter(function (u) { return u.status !== 'hidden'; });
        if (uCount) uCount.textContent = unions.length;

        if (uBox && unions.length > 0) {
          uBox.innerHTML = unions.map(function (union) {
            const lightIcon = resolveAssetUrl(union.iconLight || union.iconDark || '');
            const darkIcon = resolveAssetUrl(union.iconDark || union.iconLight || '');
            const websiteIcon = resolveAssetUrl(union.websiteIcon || '');
            const hasBadge = !!(lightIcon || darkIcon);
            const hasBothThemes = !!(lightIcon && darkIcon && lightIcon !== darkIcon);

            return `
              <a href="${escapeHtml(union.url)}" target="${escapeHtml(opts.target)}" rel="${escapeHtml(opts.rel)}" title="${escapeHtml(union.name)}" class="union-badge">
                ${hasBadge ? (
                  hasBothThemes ? `
                    <img class="union-badge-img union-badge-light" src="${escapeHtml(lightIcon)}" alt="${escapeHtml(union.name)}" loading="lazy">
                    <img class="union-badge-img union-badge-dark" src="${escapeHtml(darkIcon)}" alt="${escapeHtml(union.name)}" loading="lazy">
                  ` : `
                    <img class="union-badge-img" src="${escapeHtml(lightIcon || darkIcon)}" alt="${escapeHtml(union.name)}" loading="lazy">
                  `
                ) : (
                  websiteIcon ? `
                    <img class="union-badge-mini-icon" src="${escapeHtml(websiteIcon)}" alt="${escapeHtml(union.name)}" onerror="this.style.display='none';">
                    <span class="union-badge-text">${escapeHtml(union.name)}</span>
                  ` : `
                    <span class="union-badge-text">${escapeHtml(union.name)}</span>
                  `
                )}
              </a>
            `;
          }).join('');
        } else if (uBox) {
          uBox.innerHTML = '<div class="empty-box">暂未加入博客联盟</div>';
        }
      }

      // 2. 渲染友情链接
      renderLinksList(data);
    }

    // 若命中 SWR 本地缓存，立即以 0ms 呈现页面，消除白屏与骨架过渡
    if (cachedData) {
      renderContent(cachedData);
    }

    // 2. SWR 阶段二：后台异步向 EdgeOne 校验最新数据
    try {
      const etag = localStorage.getItem(etagKey) || (cachedData && cachedData.version ? `"${cachedData.version}"` : '');
      const res = await fetch(`${opts.api}/api/links`, {
        headers: etag ? { 'If-None-Match': etag } : {},
        cache: 'no-cache'
      });

      if (res.status === 304) {
        return;
      }

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const newEtag = res.headers ? res.headers.get('etag') : (data.version ? `"${data.version}"` : '');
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
        renderContent(data);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(data));
        } catch (e) {}
      }
    } catch (err) {
      if (!cachedData) {
        console.error('[EdgeOne Links] 加载数据失败:', err);
        const lBox = mountEl.querySelector('#links-grid-box') || mountEl.querySelector('#unions-container');
        if (lBox) {
          lBox.innerHTML = '<div class="empty-box">加载链接数据失败，请检查网络或稍后刷新重试</div>';
        }
      }
    }
  }

  // 暴露全局 API
  window.EdgeOneLinks = {
    init: mount,
    mount: mount
  };

  // 自动检测并初始化（若页面中存在容器元素）
  function autoInit() {
    const defaultEl = getContainer();
    if (defaultEl) {
      mount();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoInit);
  } else {
    autoInit();
  }
})();
