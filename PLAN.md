# EdgeOne Links 重构方案：PostgreSQL + Blob + KV

## 0. 目标与已确认约束

- 完全重构现有项目，不保留旧接口、旧 Blob JSON 读写和旧存储结构的兼容层。
- 完全基于 EdgeOne Makers 构建：Cloud Functions（Node.js）、Edge Functions（V8）、PostgreSQL Data API、Blob、KV、定时任务、部署期迁移和环境变量。
- 所有结构化业务数据进入 PostgreSQL；图片二进制继续使用 Blob；KV 只作为公开数据的边缘只读缓存。
- 线上数据必须保留：通过一次性迁移把现有 Blob 中的 `links`、`unions`、`settings`、`health` 导入 PostgreSQL，不兼容记录输出报告，由用户手动处理。
- 删除自研轮子：MD5、密码哈希、令牌协议、域名解析、TLS 检测、并发池、Base64 解码全部替换为成熟库或平台标准能力。
- 保持现有界面视觉和主要布局，不引入前端框架，前端保持静态、小体积、快速加载。
- 代码行数目标：源码基线 10,702 行，重构后不超过 8,560 行（减少至少 20%）。
- 性能目标：公开读取在边缘命中 KV 时不访问 PostgreSQL；回源时每次只执行一次 SQL 函数 RPC；写操作按行执行。以改造前后同条件压测数据验收。

### 非目标

- 不使用 `pg`、Prisma、Drizzle、`psql` 等 TCP 直连方式。
- 不把 `LINKS_SECRET_KEY` 放入浏览器、Edge Function、静态文件、日志、文档或仓库。
- 不在 PostgreSQL 中保存图片文件，不把 Blob 继续当作结构化数据库使用。
- 不为旧 API 路径、旧响应结构、旧 Blob JSON 格式保留兼容分支或双写。

---

## 1. 三存储与运行时分工必须遵守的规则

| 能力 | 职责 | 运行位置 | 关键约束 |
|---|---|---|---|
| PostgreSQL | 结构化业务数据的唯一真源：友链、联盟、设置、健康结果；索引查询、聚合、事务函数 | Cloud Functions 通过 `@edgeone/makers-pg` 访问 Data API | 公网只暴露 HTTPS Data API；仅在 Cloud Functions 使用 `LINKS_URL`、`LINKS_SECRET_KEY`；`LINKS_PUBLISHABLE_KEY` 不进入浏览器；表开启 RLS 并撤销 `anon`/`authenticated`/`public` 权限 |
| Blob | 图片、图标、Favicon 缓存等二进制对象 | Cloud Functions 通过 `@edgeone/pages-blob` 访问 | 只使用 `consistency: "strong"`；沿用 `links_store` 命名空间以保留已有图片对象；不再读写 `data/*.json` |
| KV | 公开数据快照的边缘只读缓存，可随时丢弃 | 仅 Edge Functions，通过全局变量 `links_kv` 访问 | 最终一致性最长约 60 秒；Cloud Functions 不能访问 KV；不作为业务真源，失效或异常时直接回源 |

补充规则：

- 公开接口浏览器不直接访问 PostgreSQL，也不接收 `LINKS_URL`、`LINKS_PUBLISHABLE_KEY`、`LINKS_SECRET_KEY`。数据库公钥不向浏览器暴露，进一步缩小攻击面。
- Edge Function 不访问 PostgreSQL，只访问 KV 和回源 Cloud Function，因此 Edge Function 中没有任何数据库密钥。
- PostgreSQL 表开启 RLS 后撤销匿名和登录角色全部权限，不创建公开策略；服务端私钥身份绕过 RLS。
- 所有云函数通过 `context.env` 读取环境变量，删除所有 `process.env` 读取。
- 所有 SQL 函数放在 `public` schema，显式 `revoke all ... from public`，仅授予 `service_role` 执行权限。

---

## 2. 总体架构

### 2.1 公开读取链路

```text
浏览器/嵌入脚本
  -> GET /api/links              (Edge Function，V8)
     -> 读取 KV: public:links:v1
        -> 命中且新鲜: 按 ETag 返回 200 / 304
        -> 命中但超过刷新周期: 先返回快照，waitUntil 后台回源刷新
        -> 未命中或 KV 异常: 同步回源
  -> GET /api/public/links       (Cloud Function，Node.js)
     -> db.rpc("get_public_data") (PostgreSQL 单条 SQL 函数)
     -> 返回 JSON + ETag
  -> Edge Function 把结果写入 KV 后返回
```

- 快照内容为公开页所需的设置、有效友链、可见联盟、健康摘要和版本信息；不包含密码哈希、Turnstile 密钥、内部配置等敏感字段。
- KV 快照存储 `{ fetchedAt, etag, payload }`，刷新周期可配置（默认约 30 秒）。考虑 KV 最终一致性同步窗口，公开数据最坏情况下允许约 1 至 2 分钟延迟；后台管理接口始终直接读 PostgreSQL，不受影响。
- 回源地址固定为同域 `/api/public/links`；Edge Function 在 V8 中使用标准 `fetch`，不依赖 npm 包。
- KV 读失败、空值或写入失败不阻断请求，直接回源或返回回源结果。
- Edge Function 返回 `ETag`，支持 `If-None-Match` 返回 304；响应头包含合理的 `Cache-Control`，部署后验证 EdgeOne 是否按预期缓存响应。

### 2.2 管理与写入链路

```text
浏览器 /admin
  -> /api/admin/*                (Cloud Functions，Node.js)
     -> 校验管理员 JWT
     -> zod 校验请求体
     -> @edgeone/makers-pg 执行单行 CRUD 或单次 SQL 函数 RPC
     -> 返回服务端最新结果
```

- 所有写操作以 PostgreSQL 结果为准，前端不使用纯本地推断的最终状态。
- 增加统一的 API 客户端：集中附加认证头、解析错误、处理 401（清除本地登录态并回到登录界面）。
- 列表查询支持服务端 `q` 搜索、排序、分页；删除旧的在浏览器端全量过滤和全表回写逻辑。
- 所有导入、覆盖、批量更新放进单个事务型 SQL 函数，避免多次 Data API 请求造成半完成状态。

### 2.3 图片与文件链路

```text
管理端选择图片
  -> POST /api/upload-url        (Cloud Function，鉴权)
     -> 校验管理员权限、扩展名/Content-Type、生成随机 key
     -> Blob createUploadUrl
  -> 浏览器直接 PUT 到 Blob 预签名 URL
  -> 将返回的 key 随业务数据保存到 PostgreSQL

服务端获取 Favicon / 图标
  -> Cloud Function 下载远程图标 -> 校验大小和类型 -> 写入 Blob(strong)
  -> 更新 PostgreSQL 中对应记录的 key，单条和批量共用一套逻辑

图片展示
  -> GET /api/file?key=...       (Cloud Function)
     -> 仅允许 uploads/、favicons/ 前缀
     -> 从 Blob(strong) 读取并返回带长期缓存和 ETag 的响应
```

- 沿用 `links_store` 命名空间，已有 `uploads/`、`favicons/` 对象不迁移、不改名，保证历史图片继续可访问。
- 新的上传文件名使用 `crypto.randomUUID()`，不使用 `Date.now()+Math.random()` 拼接。
- 上传只允许位图格式（png/jpg/jpeg/webp/gif/ico）；拒绝 SVG，避免同源脚本执行风险。
- 服务端 favicon 获取限制协议（仅 http/https）、响应大小、超时和内容类型；使用 `p-limit` 控制批量并发。
- 新 key 使用不可变缓存策略（`Cache-Control: public, max-age=31536000, immutable` 或与唯一 key 匹配的长缓存），减少重复读取 Blob；验证网关是否按响应头缓存 `/api/file`。

---

## 3. PostgreSQL 设计

### 3.1 表结构

迁移文件：`db/migrations/0001_init.sql`。所有 DDL 必须幂等，可重复部署执行。

```sql
-- 设置表：单行 JSONB 保存现有设置及后续扩展配置
create table if not exists public.site_settings (
  id smallint primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.site_settings (id) values (1)
  on conflict (id) do nothing;

-- 友链
create table if not exists public.links (
  id text primary key,
  title text not null,
  author text not null default '',
  protocol text not null default 'https://',
  url text not null,
  description text not null default '',
  avatar_type text not null default 'gravatar'
    check (avatar_type in ('gravatar', 'url', 'blob')),
  avatar text not null default '',
  avatar_url text not null default '',
  favicon text not null default '',
  status text not null default 'active'
    check (status in ('active', 'hidden')),
  pinned boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists links_public_order_idx
  on public.links (status, pinned desc, sort_order);
create index if not exists links_url_key_idx
  on public.links ((rtrim(lower(regexp_replace(btrim(url), '^https?://', '')), '/')));

-- 博客联盟
create table if not exists public.unions (
  id text primary key,
  name text not null,
  official_url text not null default '',
  url text not null,
  website_icon text not null default '',
  description text not null default '',
  icon_type text not null default 'url'
    check (icon_type in ('url', 'blob')),
  icon_light text not null default '',
  icon_dark text not null default '',
  status text not null default 'active'
    check (status in ('active', 'hidden')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists unions_public_order_idx
  on public.unions (status, sort_order);

-- 每条友链的最新健康结果；删除友链级联清理
create table if not exists public.link_health (
  link_id text primary key references public.links(id) on delete cascade,
  status text not null default 'unknown',
  http_alive boolean not null default false,
  http_status integer not null default 0,
  http_error text,
  http_latency_ms integer,
  ssl_valid boolean not null default false,
  ssl_days integer,
  ssl_error text,
  domain_expires_at timestamptz,
  domain_days integer,
  domain_checked_at timestamptz,
  checked_at timestamptz not null default now()
);
```

说明：

- `order` 是 SQL 保留字，数据库列使用 `sort_order`，API 继续映射为前端的 `order`。
- `site_settings.data` 由服务端 `zod` 统一校验和规范化，保存当前设置字段（标题、描述、Gravatar 镜像、Favicon、shuffle、Turnstile 开关和密钥、管理员密码哈希等）以及后续扩展配置；敏感字段不进入公开查询结果，管理端 GET 只返回掩码。
- `link_health` 只保留每条友链最新结果，历史健康数据不写入 PostgreSQL，避免为单条巡检重写整表或无限增长。
- URL 索引初期不设唯一约束，防止旧数据存在重复 URL 导致迁移失败；导入时报告重复项。

### 3.2 SQL 函数

| 函数 | 作用 |
|---|---|
| `public.get_public_data(p_category text default 'all') returns jsonb` | 一次查询返回设置、有效友链（左连接健康数据）、可见联盟；公开接口唯一数据源 |
| `public.get_admin_stats() returns jsonb` | 返回管理统计计数，避免为统计数据加载全表 |
| `public.get_health_overview() returns jsonb` | 返回后台健康统计和摘要 |
| `public.list_admin_links(p_q text, p_status text, p_limit integer, p_offset integer) returns jsonb` | 管理端搜索、过滤、分页和总数一次返回 |
| `public.list_admin_unions(p_q text, p_limit integer, p_offset integer) returns jsonb` | 联盟管理列表分页 |
| `public.import_links(p_links jsonb, p_mode text) returns jsonb` | 单事务导入/合并友链，返回新增、更新、跳过明细 |
| `public.import_unions(p_unions jsonb, p_mode text) returns jsonb` | 单事务导入/合并联盟 |
| `public.import_backup(p_payload jsonb, p_mode text) returns jsonb` | 全量或旧版备份合并导入，涵盖设置、友链、联盟、健康数据 |
| `public.upsert_health(p_items jsonb) returns jsonb` | 单条或批量健康结果 upsert，不重写其它行 |
| `public.update_link_favicons(p_updates jsonb) returns jsonb` | 批量更新抓取到的 favicon 字段，只更新变动行 |

- 函数全部 `CREATE OR REPLACE`，显式 `set search_path = pg_catalog, public`。
- 函数内使用显式 `public.` 前缀；返回 `jsonb` 方便 Data API 直接传输。
- 每个函数的 `grants` 单独撤销 `public` 默认执行权后只授予 `service_role`。

### 3.3 权限与 RLS

```sql
alter table public.site_settings enable row level security;
alter table public.links enable row level security;
alter table public.unions enable row level security;
alter table public.link_health enable row level security;

revoke all on table
  public.site_settings, public.links, public.unions, public.link_health
  from anon, authenticated, public;
```

- 不创建任何面向 `anon`/`authenticated` 的策略；本项目浏览器不直接访问 Data API。
- 部署后在后台「表结构」页确认四张表均为 RLS 开启且无公开权限、无公开策略，并用匿名公钥做负向验证。
- SQL 函数执行权限仅授予 `service_role`。

### 3.4 部署配置

`edgeone.json` 中保留现有 `headers` 和每日健康巡检 `schedules`，新增：

```json
"integrations": {
  "postgres": {
    "migrations": "db/migrations"
  }
}
```

同时调整 `/api/*` 的允许方法覆盖实际使用的 `GET, HEAD, OPTIONS, POST, PUT, DELETE`，删除各函数内重复的 CORS/OPTIONS 样板代码。

---

## 4. 后端代码结构

目标目录：

```text
cloud-functions/api/
├── public/
│   ├── links.js              # 公开数据回源，单次 get_public_data RPC
│   └── stats.js              # 统计
├── admin/
│   ├── auth.js               # 登录、校验、修改密码、Turnstile 校验
│   ├── links.js              # 友链 CRUD、搜索分页、批量刷新图标
│   ├── unions.js             # 联盟 CRUD、搜索分页、批量刷新图标
│   ├── settings.js           # 设置读取（脱敏）和局部更新
│   ├── health.js             # 健康检测、定时触发、统计
│   ├── backup.js             # 导入导出（替代 sync-kv.js）
│   └── migrate-blob.js       # 临时一次性迁移端点，验收后删除
├── _db.js                    # makers-pg 客户端与错误映射
├── _http.js                  # 统一响应、错误、路由和鉴权包装
├── _auth.js                  # jose JWT + scrypt 密码哈希
├── _validation.js            # zod 输入校验与规范化
├── _avatar.js                # 服务端头像 URL 生成
├── _favicon.js               # 图标抓取、校验、Blob 存储（单条/批量）
├── _health.js                # tldts + ssl-checker + RDAP + p-limit
├── upload-url.js             # Blob 预签名上传 URL
├── favicon.js                # 单条图标抓取入口
└── file.js                   # Blob 文件读取与缓存

edge-functions/api/
└── links.js                  # KV 边缘缓存公开入口
```

删除：`cloud-functions/api/_storage.js`、`cloud-functions/api/admin/sync-kv.js`、旧 `edge-functions/api/edge-links.js`、`process.env` 读取，以及所有旧 Blob JSON 读写逻辑。

### 4.1 认证与安全

- 密码哈希改为 Node 内置 `crypto.scrypt`，每个密码独立随机盐，自定义格式便于升级；比较使用 `timingSafeEqual`。
- 迁移时把旧 `adminPasswordHash` 导入 `site_settings.data`；旧格式哈希只允许在首次成功登录时验证并立即升级为 scrypt，之后不再接受旧哈希。删除 `admin`/`admin123` 硬编码放行逻辑。
- 删除 `ADMIN_SECRET_KEY` 和所有 `process.env` 读取；账号系统支持多账号、管理员/普通用户角色、账号改名、提权、开放/关闭注册、TOTP 两步验证（二维码绑定）和 Passkey 登录。首个注册账号自动成为管理员，旧 `adminPasswordHash` 迁移为账号 `admin`。
- 管理员令牌使用 `jose` 签发 HS256 JWT，签名密钥由 `LINKS_SECRET_KEY` 经 `crypto.hkdfSync` 按用途派生（无需新增环境变量）；令牌包含管理员标识、过期时间和当前密码哈希摘要，修改密码后旧令牌立即失效。
- Turnstile 登录时由服务端调用 Cloudflare `siteverify` 验证，不再手写 HMAC 票据协议；Turnstile 密钥只存在设置表并由服务端读取。
- 所有请求体、导入数据、设置项通过 `zod` 校验；错误按 `error.code` 映射 HTTP 状态，不向客户端泄漏 SQL、密钥或堆栈细节。
- 设置接口返回掩码，更新接口支持局部字段更新；显式指定查询列，避免公开接口使用 `select("*")`。

### 4.2 自造轮子替换清单

| 自造实现 | 替换方案 |
|---|---|
| `js/admin.js` 手写 MD5 | 浏览器使用固定版本 `blueimp-md5` 静态文件；服务端使用 Node `node:crypto` |
| 自写 SHA-256 加盐哈希与拼接令牌 | `node:crypto` `scrypt` + `timingSafeEqual` + `jose` JWT |
| 手写 Turnstile 票据 HMAC | 登录时服务端直接验证 Turnstile token |
| `_health.js` 手写多级后缀提取 | `tldts` |
| `_health.js` 手写 TLS 探测 | `ssl-checker` |
| 自写并发池/批量循环控制 | `p-limit` |
| 请求体与导入数据手写校验 | `zod` |
| 手写 Base64 逐字节解码 | `Buffer.from(value, "base64")` |
| 随机 ID 字符串拼接 | `crypto.randomUUID()` |
| 重复的 CORS/JSON/错误响应样板 | `_http.js` 统一封装 + `edgeone.json` 统一 CORS |

不引入 Express、`multer` 等与 Cloud Functions 入口模型冲突的适配层；继续使用平台文件路由。

---

## 5. 数据迁移方案

1. **迁移前备份**：通过现有后台导出完整 JSON 备份并离线保存；保留 Blob 中 `uploads/`、`favicons/` 和旧 `data/*.json` 对象，不修改、不删除。
2. **部署迁移文件与新后端**：应用 `db/migrations/0001_init.sql`，重新部署使 `LINKS_*` 环境变量生效。
3. **一次性导入端点**：新增需管理员鉴权的临时 `POST /api/admin/migrate-blob`：
   - 从 Blob 读取旧 `data/links.json`、`data/unions.json`、`data/settings.json`、`data/health.json`。
   - 在服务端规范化字段并调用 `import_backup` 单事务写入 PostgreSQL。
   - 返回写入数量、跳过/不兼容条目清单（不含密码哈希和密钥明文）；可重复执行且结果一致。
   - 旧健康数据尽量映射到 `link_health`，无法映射的条目不阻塞迁移并列为待重新巡检项。
4. **校验**：核对友链、联盟数量与 ID 集合，抽样比对标题、URL、状态、排序、头像路径、设置字段（密钥做掩码核对）；抽查 `/api/file` 能读取旧 Blob 图片。
5. **手动处理不兼容项**：用户根据迁移报告处理无法自动映射的记录；确认数据完整后删除临时迁移端点并再次部署。
6. **清理**：删除 `_storage.js`、旧 `sync-kv.js` 和所有对 `data/*.json` 的代码引用；旧 Blob JSON 留作冷备份，由用户确认后再手动清理。
7. **回滚策略**：切换前保留旧部署提交和完整 JSON 备份。新后端上线后旧 Blob 数据不再写入；如需回到旧版本，应在开始产生新数据前回退。迁移导入函数幂等，可修复数据后重新执行。

---

## 6. 前端重构

### 6.1 原则

- 保持现有静态站点结构，无打包步骤、无前端框架，视觉和主要交互保持现状。
- 所有第三方前端库使用固定版本、自托管静态文件，由现有 `/js/*` 长缓存策略提供，不依赖外部 CDN。
- 公共工具只保留一份，避免 `app.js`、`admin.js`、`embed.js` 多处复制。

### 6.2 文件调整

- 新增 `js/shared.js`：`escapeHtml`、资源 URL 解析、主题初始化/切换、统一 API 请求封装（认证头、错误解析、401 登录态清理）等 `index.html`/`admin.html` 共用能力。
- `js/app.js`：继续使用本地缓存、SWR 和 ETag 304；公开数据请求改走 `/api/links`；图片懒加载属性保留/补齐；移除与 `shared.js` 重复的工具函数。
- `js/admin.js`：
  - 删除手写 MD5，使用 `blueimp-md5`。
  - 数据列表改为服务端搜索、分页和排序；写操作使用服务端返回结果刷新界面。
  - 图片上传改用 `/api/upload-url` 预签名直传；获取图标调用服务端单条/批量接口。
  - 导入导出统一到一个备份模块；拆分重复的模板字符串和重复 DOM 操作。
  - 精简函数和冗余状态，不在浏览器端保存全量副本后再整表提交。
- `js/embed.js`：删除内嵌的 1045 行 `EMBED_CSS`，改为根据脚本/API 地址注入 `<link rel="stylesheet" href="${origin}/css/embed.css">`；保留独立单脚本挂载能力，不依赖 `shared.js`。
- `css/embed.css`：补齐当前内联样式与外部样式表中的主题选择器差异，成为嵌入样式的唯一来源；保持视觉一致。
- `index.html`、`admin.html`：引入 `shared.js`；合并重复内联 SVG 为共享 sprite（如评估收益足够），清理重复样式和无效属性。

---

## 7. 依赖与配置

### 7.1 `package.json`

运行时依赖：

| 包 | 版本 | 用途 |
|---|---|---|
| `@edgeone/makers-pg` | `^0.0.2` | PostgreSQL Data API 客户端 |
| `@edgeone/pages-blob` | `^0.0.21` | Blob 强一致读写与预签名上传 |
| `jose` | `^6.3.1` | 管理员 JWT 签发与校验 |
| `zod` | `^4.6.7` | 请求体和导入数据校验 |
| `tldts` | `^7.6.10` | 域名和公共后缀解析 |
| `ssl-checker` | `^3.0.1` | TLS 证书检测 |
| `p-limit` | `^7.3.3` | 健康巡检和图标抓取并发控制 |

前端静态依赖：固定版本 `blueimp-md5`（放在 `js/vendor/`，保留来源和许可证说明）。

工程配置：

- 删除 `package-lock.json`，统一 `pnpm` 与 `pnpm-lock.yaml`。
- `scripts.dev`、`scripts.deploy` 改为 Makers 新 CLI 对应命令（`makers dev` / `makers deploy`）；本地按 Skills 要求验证 CLI `>= 1.0.2`。
- 不引入 Express、`multer`、前端打包器。

### 7.2 环境变量与资源准备

- **前置操作（部署前确认）**：
  - PostgreSQL 数据库 `links` 已绑定到项目，变量前缀为 `LINKS`，部署后可读取 `LINKS_URL`、`LINKS_PUBLISHABLE_KEY`、`LINKS_SECRET_KEY`。
  - 在 EdgeOne Makers 控制台启用 KV，创建命名空间并绑定为本项目全局变量 `links_kv`；Edge Function 中直接使用 `links_kv`，不能从 `context.env` 读取。
  - Blob 继续使用现有 `links_store` 命名空间，无需重建；升级 SDK 到 `^0.0.21`。
- 本地开发使用 `makers env pull` 或 `makers dev` 写入 `.env`；`.env`、`.env.local` 已忽略，不提交。
- `.env.example` 补充 `LINKS_*` 与现有 Turnstile 变量说明，不填写真实密钥；删除过时的明文管理员密码说明。
- 更新 `README.md`：删除旧 KV 只读死代码说明，按 7.3 的要求完整重写开发、测试、本地运行和部署文档。

### 7.3 README 交付要求

`README.md` 是本项目交付物的一部分，必须随代码同步更新，至少包含以下内容，且命令和路径需与最终实现一致：

1. **开发要求**
   - 运行时与工具版本：Cloud Functions 对应的 Node.js 版本要求、pnpm、Makers CLI `>= 1.0.2`。
   - 依赖安装方式、项目目录结构、核心模块职责（PostgreSQL、Blob、KV、Edge Function、Cloud Functions）。
   - 环境变量说明：`LINKS_URL`、`LINKS_PUBLISHABLE_KEY`、`LINKS_SECRET_KEY`、Turnstile 变量、KV 全局绑定 `links_kv`；明确哪些只能服务端使用、哪些不得提交。
2. **本地 DEV**
   - 首次准备：`makers login`、项目关联/`makers link`、`makers env pull` 生成 `.env`（含私钥，确保 `.env` 不提交）。
   - 启动命令（`makers dev` 或项目脚本）和访问地址；说明 Blob/KV/Edge Function 本地运行需要已关联项目及对应绑定。
   - 常见问题：绑定或修改变量后需要重新部署、`LINKS_*` 未定义、KV 未绑定、Edge Function 与 Cloud Functions 的运行时差异。
3. **本地测试**
   - 本地冒烟测试步骤和命令：公开入口 `/api/links`、回源 `/api/public/links`、管理端登录与 CRUD、图片上传和 `/api/file`、健康巡检、备份导入导出。
   - 权限负向验证：无令牌/错误令牌访问管理接口、匿名公钥访问 PostgreSQL 被拒绝、错误文件前缀被 `/api/file` 拒绝。
   - 数据迁移测试、导入校验、性能基线/复测的基本操作说明和预期结果。
4. **部署细节**
   - 部署前检查清单：PostgreSQL `links` 已用 `LINKS` 前缀绑定；KV 命名空间绑定为 `links_kv`；Blob 使用 `links_store`；必要环境变量已配置；`edgeone.json` 包含 `integrations.postgres.migrations`。
   - 部署命令、部署期迁移执行顺序、绑定/改前缀后必须重新部署的说明。
   - 首次旧数据迁移步骤、校验方法、临时迁移端点的删除和旧 Blob JSON 冷备份处理。
   - 回滚方式、缓存/定时任务/权限的部署后验证清单，以及禁止提交 `.env`、私钥和真实密钥的提醒。

---

## 8. 性能与质量验收

### 8.1 压测方法

1. 改造前记录：
   - 源码行数：按 `cloud-functions/`、`edge-functions/`、`js/`、`css/`、`index.html`、`admin.html` 统计（排除 README、锁文件、配置、SQL 和依赖）。
   - 公开接口 `/api/public/links`（或旧等价入口）在固定并发下的 RPS、p50/p95 延迟、响应大小。
   - 管理端列表/保存响应时间、响应体大小。
2. 改造后同环境、同工具、同并发复测：
   - Edge KV 命中路径延迟/RPS 与回源路径延迟/RPS。
   - 单次公开回源只执行一次 `get_public_data` RPC；KV 命中时不执行 SQL。
   - 单条写入和单条健康巡检不读取或重写整表。
3. 目标：
   - 公开读取命中 KV 时暖态 p95 尽量 ≤ 50 ms；同条件公开读取吞吐/延迟相对基线达到约 10 倍提升（以实测数据为准，如平台调度或 KV 同步带来偏差，记录真实结果并分析瓶颈，不虚报）。
   - 数据库查询次数和传输数据量符合上述设计。
   - 源码行数 ≤ 8,560。

### 8.2 安全与功能回归

- 安全：
  - 浏览器静态资源中不存在 `LINKS_SECRET_KEY`、`LINKS_URL`、任何 `sk_`。
  - 无令牌或篡改令牌访问 `/api/admin/*` 返回 401；修改密码后旧令牌失效。
  - 使用匿名公钥直接请求 PostgreSQL Data API 时，四张表和函数均无权限（RLS 已开启、无公开 grant/policy）。
  - `/api/file` 拒绝目录穿越和非白名单前缀；上传仅允许位图类型；Turnstile 开启时登录必须通过服务端校验。
- 功能：
  - 首页三种风格、联盟/友链展示、主题切换、搜索、分页/排序正常。
  - 后台登录、密码修改、设置读取（密钥掩码）和更新、友链增删改查、联盟增删改查、批量/单条图标获取、上传与文件访问正常。
  - 单条健康巡检、全量巡检、每日定时任务正常；检查 `link_health` 按行更新。
  - 备份导出/导入两种模式正常；旧数据迁移校验报告可重复生成。
  - `edgeone.json` 头信息、CORS、缓存策略、定时任务在部署后生效。
  - `README.md` 按 7.3 完整覆盖开发要求、本地 DEV、本地测试和部署细节，且其中命令、变量名、路径与最终代码一致。

---

## 9. 实施阶段

| 阶段 | 工作 | 退出条件 |
|---|---|---|
| 0. 基线 | 记录行数与性能基线；导出全量备份；确认 PG 绑定、KV 命名空间与 `makers` CLI 可用 | 基线数据、备份文件和绑定状态确认完毕 |
| 1. 数据库与基础层 | 编写 `db/migrations/0001_init.sql`；添加 `edgeone.json` 迁移集成；实现 `_db.js`、`_http.js`、`_auth.js`、`_validation.js` 与安全认证 | 部署迁移成功；表和函数权限符合预期；匿名访问被拒绝 |
| 2. 迁移旧数据 | 实现临时 `migrate-blob` 和 `import_backup`；导入旧 Blob 结构化数据并核对 | 数量、ID、设置、抽样字段一致；不兼容清单由用户确认 |
| 3. 后端切换 | 实现公开回源、Edge KV 缓存、管理 CRUD、设置、健康巡检、备份、图片上传/读取/图标抓取；删除旧 Blob JSON 读写与临时迁移端点 | 公开路径单 RPC 或 KV 命中；所有管理接口正常；无旧存储读写残留 |
| 4. 前端重构 | 改 `app.js`、`admin.js`、`embed.js`、CSS/HTML；接入共享工具和第三方库；更新接口调用 | 界面与交互回归通过；无手写 MD5/旧工具重复实现 |
| 5. 验收收尾 | 压测对比；功能/安全/权限回归；统计行数；按 7.3 更新 README 和配置；清理死代码与锁文件 | 指标、行数、安全检查和文档全部完成，README 覆盖开发要求、本地 DEV、本地测试和部署细节 |

---

## 10. 风险与应对

- **PostgreSQL Beta 与配额限制**：免费版每工作区 2 库、每库 100 MB，Data API 服务端超时 30 秒，Free 版连续 7 天无请求会暂停。图片不进入数据库，健康数据只存最新值；每日健康巡检会产生访问；上线前确认配额与告警。
- **Data API 延迟/限流**：公开读取由 KV 挡住，回源只使用索引和单次 RPC；捕获 `RATE_LIMITED` 等错误并监控；不能把多条查询拆到 JS 中形成 N+1。
- **KV 最终一致性与陈旧数据**：公开快照允许短时间陈旧并采用过期背景刷新；后台接口永远直读 PostgreSQL；快照缺失、KV 故障或回源失败时保留回退逻辑。
- **Edge Function 运行时限制**：V8 无 npm、CPU 200 ms/次、请求体 1 MB、代码 5 MB；Edge Function 只做 KV 读写、ETag 和回源，不承担业务计算。
- **Blob SDK 旧版本问题**：必须升级到 `@edgeone/pages-blob@^0.0.21` 并全程使用 `consistency: "strong"`，否则可能出现写入后读到旧值。
- **环境变量注入时机**：绑定数据库或修改变量前缀后必须重新部署；本地开发通过 `makers env pull` 获取，不把私钥写入仓库。
- **迁移数据不兼容**：迁移函数逐项校验并返回报告，不因单条异常导致全量失败；保留旧 Blob JSON 冷备份和回退部署窗口。
- **缓存/网关行为未实测**：部署后验证 EdgeOne 对 `/api/links` 与 `/api/file` 响应头的缓存行为；不依赖未验证的边缘缓存承诺验收。
