# EdgeOne Links

基于 EdgeOne Makers 构建的友情链接与博客联盟管理系统。采用 PostgreSQL + Blob + KV 三层存储：PostgreSQL 保存结构化业务数据，Blob 保存图片和图标文件，KV 提供公开数据的边缘快照缓存。

## 架构

```text
浏览器/嵌入脚本
  -> GET /api/links                     Edge Function (V8)
     -> KV: links_kv / public:links:v1  命中直接返回（含 ETag/304）
     -> 未命中或过期回源 GET /api/public/links
  -> GET /api/public/links              Cloud Function (Node.js)
     -> PostgreSQL RPC: get_public_data 单次查询

管理端 /api/admin/*                     Cloud Function (Node.js)
  -> JWT 鉴权 -> PostgreSQL Data API（仅服务端持有 LINKS_SECRET_KEY）

图片上传/读取
  -> POST /api/upload-url 获取 Blob 预签名 URL -> 浏览器直接 PUT Blob
  -> GET /api/file?key=... 读取 Blob（强一致，长缓存）
```

- **PostgreSQL**：数据库 `links`，表 `site_settings`、`links`、`unions`、`link_health`、`accounts`、`passkeys`。六张表均开启 RLS 且只允许服务端私钥角色访问；浏览器不直接访问 Data API。数据库结构由 `db/migrations/` 在部署时自动迁移。
- **Blob**：命名空间 `links_store`，使用 `@edgeone/pages-blob` 强一致性（`consistency: "strong"`）。只保存 `uploads/`、`favicons/` 等二进制对象，不再读取 `data/*.json`。
- **KV**：Edge Function 全局绑定变量 `links_kv`，保存公开 JSON 快照。KV 是最终一致性（最长约 60 秒同步），只作为可丢弃的边缘缓存；失败时自动回源 PostgreSQL。管理接口永远直接读取 PostgreSQL。
- **公开缓存**：KV 快照默认 30 秒后台刷新，超过刷新周期时先返回旧快照再异步更新；公开接口返回 ETag 并支持 `If-None-Match` 304。管理端保存后公开页可能存在短时间缓存延迟。
- **EdgeOne Makers 能力**：Cloud Functions（Node.js 20.x 运行时）、Edge Functions（V8）、PostgreSQL Data API 与部署迁移、Blob、KV、Schedules 定时任务、`edgeone.json` 统一响应头与缓存配置。

## 开发要求

- Node.js `>= 20`（Cloud Functions 运行时为 Node.js 20.x）。
- pnpm `9.15.4`（项目使用 `pnpm-lock.yaml`）。
- Makers CLI `>= 1.0.2`：
  ```bash
  npm install -g @edgeone/makers@1.0.2
  makers -v
  ```
- 目录职责：
  - `cloud-functions/api/`：管理 API、公开回源、图片上传/读取、健康巡检。
  - `edge-functions/api/links.js`：公开接口的 KV 边缘缓存入口。
  - `db/migrations/0001_init.sql`：业务表、索引、SQL 函数、RLS、权限。
  - `db/migrations/0002_accounts.sql`：账号、Passkey 表，账号注册函数，旧管理员密码哈希迁移。
  - `db/migrations/0003_cleanup.sql`：孤立健康/Passkey 记录清理函数，旧默认 Gravatar 镜像迁移。
  - `js/`、`css/`、`index.html`、`admin.html`：静态前端；无打包步骤。
  - `js/vendor/blueimp-md5.min.js`：固定版本的浏览器端 MD5 库，用于头像预览计算。
- 核心服务端依赖：`@edgeone/makers-pg`、`@edgeone/pages-blob`（`>=0.0.21`）、`jose`、`zod`、`tldts`、`ssl-checker`、`p-limit`、`otplib`、`qrcode`、`@simplewebauthn/server`。
- 浏览器静态依赖：`blueimp-md5`、`@simplewebauthn/browser`（固定版本，位于 `js/vendor/`）。
- 服务端代码只能通过 `context.env` 读取环境变量，禁止 `process.env`；禁止把 `LINKS_SECRET_KEY`、`sk_` 开头的私钥或 `.env` 提交到仓库。

### 环境变量

| 变量 | 来源 | 说明 |
|---|---|---|
| `LINKS_URL` | PostgreSQL 绑定（前缀 `LINKS`）或 `makers env pull` | PostgreSQL Data API 地址，仅服务端使用 |
| `LINKS_PUBLISHABLE_KEY` | PostgreSQL 绑定 | 当前架构浏览器不使用，不放入前端代码 |
| `LINKS_SECRET_KEY` | PostgreSQL 绑定 | 服务端私钥，仅 Cloud Functions 使用，禁止暴露给浏览器、Edge Function、日志 |
| `TURNSTILE_SITE_KEY` | 项目环境变量（可选） | Turnstile 未在后台设置中配置时的站点 key |
| `TURNSTILE_SECRET_KEY` | 项目环境变量（可选） | Turnstile 服务端校验 secret |
| `WEBAUTHN_RP_ID` | 项目环境变量（可选） | Passkey Relying Party ID，默认取请求域名 |
| `WEBAUTHN_ORIGIN` | 项目环境变量（可选） | Passkey 允许的 Origin，默认取请求 Origin；本地开发或反代场景可显式指定 |

- KV 命名空间变量名必须是 `links_kv`，在 Edge Function 中作为全局变量直接使用（不是 `context.env.links_kv`）。
- 绑定数据库或修改变量前缀后必须重新部署，平台会在下一次部署注入 `<PREFIX>_*` 变量。
- 本地 `.env` 会被 `makers env pull` / `makers dev` 写入，已在 `.gitignore` 中忽略，不要提交。

## 本地 DEV

1. 关联项目并拉取环境变量（需要已登录并有项目权限）：
   ```bash
   pnpm install
   makers login
   makers link
   makers env pull
   ```
   `.env` 会包含私钥，确认其未被 Git 跟踪。

2. 确认本地开发环境：
   - PostgreSQL `links` 已绑定到项目，变量前缀 `LINKS`。
   - 控制台已启用 KV 并创建命名空间，绑定变量名为 `links_kv`。
   - Blob 沿用 `links_store` 命名空间（首次使用可由 SDK 自动创建）。
   - 首次部署且 `accounts` 表为空时，登录页会显示注册入口，首个注册账号自动成为管理员；之后注册由后台系统设置「开放账号注册」控制（默认关闭）。
   - 本地 Passkey 调试如使用 `localhost` 与 `127.0.0.1` 混用，可按需配置 `WEBAUTHN_RP_ID=localhost` 和 `WEBAUTHN_ORIGIN=http://localhost:8088`。

3. 启动本地开发服务器（Blob/KV 本地调试需要项目已关联）：
   ```bash
   pnpm dev
   # 等价于：makers dev -n links-manager
   ```
   默认通过 `http://127.0.0.1:8088/` 访问。不要用 `python -m http.server`、`npx serve` 或 `file://` 代替 `makers dev`，否则 Blob 凭据、Cloud Functions 路由、Edge Functions 与中间件不会生效。

4. 常见问题：
   - `LINKS_URL` / `LINKS_SECRET_KEY` 未定义：绑定后需要重新部署；本地重新执行 `makers env pull`。
   - 页面能打开但接口失败：确认项目已 `makers link`，并查看 `makers dev` 终端输出。
   - KV 未命中会回源 PostgreSQL；若 KV 全局变量未绑定，`/api/links` 仍会回源但不会命中缓存。
   - Edge Functions 是 V8 运行时：不能使用 Node.js 内置模块或 npm 包，不要在其中读取 PostgreSQL 密钥。
   - Blob 读写必须使用 `getStore({ name: "links_store", consistency: "strong" })`；旧版本 SDK 会导致写入后读到旧值。

## 本地测试

启动本地 DEV 后，可使用以下步骤做冒烟测试（本地命令示例使用 `127.0.0.1:8088`；如环境有代理可加 `--noproxy '*'`）：

1. **公开读取**
   ```bash
   curl -i http://127.0.0.1:8088/api/links
   curl -i http://127.0.0.1:8088/api/public/links
   ```
   预期：200 JSON；再次携带返回的 `ETag` 请求应返回 304。回源接口应返回设置、友链、联盟数据。

2. **管理登录、账号与权限**
   - 打开 `/admin.html`，使用账号名 + 密码登录；首个账号为管理员，后续注册账号为普通用户。
   - 未携带 `Authorization: Bearer <token>` 请求任意 `/api/admin/*` 应返回 401；普通用户访问管理接口应返回 403。
   - 修改密码后旧 token 应返回 401，新 token 可继续使用；账号页支持修改自己的账号名。
   - 管理员可在「账号」页修改任意账号名、提升/降级角色（至少保留一个管理员）。
   - 账号页可设置 TOTP 两步验证（扫描二维码并输入 6 位验证码开启）；开启后登录需要第二步验证码。
   - 账号页可添加/删除 Passkey；登录页支持「使用 Passkey 登录」。
   - 后台系统设置可开启/关闭账号注册；关闭时注册接口返回 403。
   - 后台「系统设置 → 存储清理」可先扫描、确认后清理未引用的 Blob 文件、未使用的 KV 键和 PostgreSQL 孤立记录。
   - 使用 `LINKS_PUBLISHABLE_KEY` 直接访问 PostgreSQL Data API 时，六张表和 SQL 函数均应无权访问（42501 或无结果）。

3. **CRUD 与导入导出**
   - 新增、编辑、删除友链/联盟；确认列表刷新后数据持久，刷新页面仍存在。
   - 通过 `/api/admin/backup` 导出全量/友链/联盟 JSON，再使用合并或覆盖模式导入；核对数量与内容。
   - 设置保存后重新读取，确认 Turnstile secret 只返回掩码。

4. **Blob 图片**
   - 在后台选择图片上传，确认返回 `/api/file?key=...` 可访问，`Cache-Control` 为长期缓存。
   - `GET /api/file?key=../` 或非 `uploads/`、`favicons/` 前缀应返回 403。
   - 后台图标抓取或批量缓存后，确认链接/联盟数据中的 key 已写入 PostgreSQL。

5. **健康巡检**
   - 单条链接“重新体检”和全量“健康巡检”成功；`link_health` 每链接仅保留最新一行。
   - 定时任务触发请求（携带 `x-edgeone-schedule` 或 `x-cron-trigger` 头，或 User-Agent 含 `edgeone-schedule`）可无管理员 token 执行巡检。

6. **数据迁移与性能基线（首次切换时执行）**
   - 先通过旧后台导出完整 JSON 备份并保存。
   - 调用临时迁移端点核对返回的 `imported` 与 `rejected` 列表，按 `PLAN.md` 校验数量、ID 和抽样字段。
   - 如需压测性能，可在固定并发下对 `/api/links`、`/api/public/links` 记录 RPS 与 p50/p95 延迟。

## 部署细节

### 部署前检查清单

1. **PostgreSQL**：数据库 `links` 已创建并绑定到当前项目，变量前缀为 `LINKS`；确认 `LINKS_URL`、`LINKS_PUBLISHABLE_KEY`、`LINKS_SECRET_KEY` 在部署后注入。
2. **KV**：控制台启用 KV，创建命名空间，绑定到当前项目，变量名必须为 `links_kv`。
3. **Blob**：继续使用 `links_store` 命名空间；已有 `uploads/`、`favicons/` 资源保留不迁移。
4. **迁移配置**：`edgeone.json` 包含：
   ```json
   "integrations": {
     "postgres": {
       "migrations": "db/migrations"
     }
   }
   ```
   并保留 `/api/*`、`/css/*`、`/js/*` 响应头与每日巡检 `schedules` 配置。
5. **管理员初始化**：全新数据库部署后直接打开登录页注册首个账号，该账号自动成为管理员；无需配置任何管理员密码环境变量。升级已有数据库时，`0002_accounts.sql` 会把原 `site_settings.data.adminPasswordHash` 迁移为账号 `admin`，旧密码可继续登录并自动升级为 scrypt。

### 部署方式：优先使用控制台面板部署

本项目优先通过 EdgeOne Makers 控制台面板部署，不需要在本地安装或执行 CLI。

#### 面板部署步骤

1. 登录 EdgeOne Makers 控制台，进入本项目。
2. 在「存储 / 数据库」确认 PostgreSQL 数据库 `links` 已绑定，变量前缀为 `LINKS`；在「KV 存储」确认命名空间已绑定全局变量 `links_kv`。绑定或修改前缀后必须在面板重新部署，变量才会注入。
3. 在项目「环境变量」按需配置 `TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY`、`WEBAUTHN_RP_ID`、`WEBAUTHN_ORIGIN`；不要把 `.env` 上传到仓库。环境变量修改后同样需要重新部署生效。
4. 在项目部署设置中确认代码来源、仓库和分支。将代码提交并推送到对应分支后，面板自动触发构建部署；如果面板提供手动「部署 / 重新部署」按钮，也可以在面板中直接触发。
5. 面板使用项目根目录的 `package.json` 和 `pnpm-lock.yaml` 安装依赖。本项目是静态前端 + Cloud Functions + Edge Functions，没有额外前端构建产物；如面板要求填写安装命令可填 `pnpm install`，构建命令留空或跳过。
6. 在面板「部署日志 / 构建日志」确认：
   - 依赖安装成功；
   - `db/migrations/0001_init.sql`、`db/migrations/0002_accounts.sql`、`db/migrations/0003_cleanup.sql` 执行成功；
   - Cloud Functions 和 Edge Function `edge-functions/api/links.js` 部署成功；
   - 环境变量已注入，PostgreSQL 和 KV 绑定生效。
7. 部署完成后在浏览器验证：
   - `GET /api/links` 返回 200 与 ETag；再次请求带 `If-None-Match` 返回 304。
   - 首次打开 `/admin.html` 注册首个管理员账号，或使用迁移后的 `admin` 账号登录。
   - 后台增删改查、设置保存、Blob 上传、健康巡检、备份导入导出正常。
   - 控制台 PostgreSQL「表结构」页确认六张表 RLS 已开启、`anon`/`authenticated` 无权限、无公开策略。
   - 检查面板函数日志无缺少环境变量、KV 未绑定或 Data API 权限错误。

#### 命令行部署（备选）

只有在不使用控制台面板 Git 集成/手动部署时才使用命令行：

```bash
pnpm install
makers deploy
```

命令行部署前按 Makers Skills 要求确认 `makers` CLI `>= 1.0.2`、已完成登录并关联项目，并按所在环境使用对应部署参数。

### 历史 Blob 数据迁移说明

当前仓库不再读取旧 Blob 的 `data/*.json`，临时迁移端点 `migrate-blob.js` 在历史数据迁移完成后已移除。已迁移数据继续通过 PostgreSQL 管理；旧 `data/*.json` 仅作为冷备份保留。

如需重新导入历史 JSON 备份，请使用后台「数据备份」页的全量/分项导入功能（需符合当前数据格式）；图片仍从 Blob `links_store` 的 `uploads/`、`favicons/` 读取。

### 回滚与注意事项

- 切换前的旧部署提交与 JSON 备份应保留；新版本上线并产生写入后，回滚到旧版本不会自动回写 Blob，请先确认是否有新数据需要导出。
- PostgreSQL 数据库、Blob 命名空间、KV 命名空间属于项目资源，不要随意删除或解绑；解绑或修改前缀后必须重新部署。
- 公开数据通过 KV 缓存时有短暂的最终一致性延迟；需要立即确认管理结果时查看后台管理接口，不要依赖公开接口即时刷新。
- 不要提交 `.env`、`.env.local`、真实 `sk_` 私钥或任何生产密钥到 Git。
