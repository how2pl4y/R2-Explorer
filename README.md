<div align="center">
  <img src="packages/docs/public/assets/r2-explorer-logo.png" width="400" alt="R2-Explorer" />
  <h1>R2-Explorer</h1>
  <p>基于 Cloudflare R2、Workers 和 1017K 统一通行证的自托管文件管理器。</p>
  <a href="https://github.com/how2pl4y/R2-Explorer/actions/workflows/deploy.yml"><img src="https://github.com/how2pl4y/R2-Explorer/actions/workflows/deploy.yml/badge.svg" alt="Deploy" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-green" alt="MIT License" /></a>
</div>

## 项目简介

本项目基于 [G4brym/R2-Explorer](https://github.com/G4brym/R2-Explorer) 开发，提供类似网盘的界面，用于浏览和管理 Cloudflare R2 对象存储。前端采用 Vue 3 和 Quasar，后端运行在 Cloudflare Workers 上，通过 R2 绑定直接访问存储数据。

本分支接入 [1017K 统一通行证](https://github.com/how2pl4y/1017-key)，使用应用级角色控制访问，并通过 GitHub Actions 构建和部署仓库中的代码。

## 主要功能

- **统一身份认证** — 1017K 登录、应用授权、账号管理和退出登录。
- **多存储桶管理** — 切换 R2 存储桶，浏览、创建、上传、删除、移动和复制文件。
- **文件预览与编辑** — 支持图片、PDF、文本、Markdown、CSV 等文件类型及对象元数据编辑。
- **大文件上传** — 支持拖拽文件和文件夹上传，以及分片上传。
- **公开分享** — 生成文件分享链接，可设置密码、有效期和下载次数限制。
- **邮件接收** — 配合 Cloudflare Email Routing 接收邮件，在界面中查看邮件及附件。
- **只读模式** — 通过配置限制管理 API 的写入操作。

## 认证与授权

R2-Explorer 通过 1017K 服务绑定验证登录会话，使用中心的标准权限组 `admin`、`user` 和 `guest`。中心管理权限组的授予、变更和撤销，应用根据可信的 `user.role` 映射功能权限。标准组的详细应用权限字段留空即可。

| 权限组 | 业务权限及访问范围 |
| --- | --- |
| `admin`（管理员） | 所有绑定桶的全部文件操作和管理全部公开分享链接 |
| `user`（普通用户） | 仅在 `public` 中浏览、下载、上传、创建、复制、修改、移动、删除文件及元数据，创建公开分享链接 |
| `guest`（访客） | 无权读写任何桶，仅可访问公开分享链接及退出页面 |

未登录、未获应用授权、撤权和未识别组均没有受保护工作区访问权限。应用内部权限矩阵如下。

| 操作 / 路由 | 功能权限 | 允许组 | 业务限制 |
| --- | --- | --- | --- |
| 工作区页面、`GET /api/server/config`、桶列表、文件 GET/HEAD | `files.read` | `user` / `admin` | 按上表限定桶范围 |
| 上传、目录、复制、分片上传、邮件发送 POST | `files.write` | `user` / `admin` | 绑定桶、CSRF、只读配置 |
| 删除、移动、重命名 POST | `files.delete`（移动另需 `files.write`） | `user` / `admin` | 绑定桶、CSRF、只读配置 |
| 对象元数据 POST | `files.metadata` | `user` / `admin` | 绑定桶、CSRF、只读配置 |
| 创建分享 `POST /api/buckets/:bucket/:key/share` | `files.share` | `user` / `admin` | 目标对象、CSRF、只读配置 |
| 查看 / 撤销全部分享（`GET /api/buckets/:bucket/shares`、`DELETE /api/buckets/:bucket/share/:shareId`） | `shares.manage` | `admin` | 绑定桶、撤销需 CSRF 并受只读配置限制 |
| `GET /share/:shareId` | 公开 | 所有访问者 | 分享密码、有效期和下载次数限制 |
| `GET /signed-out` | 公开 | 所有访问者 | 退出后登录入口 |
| `/auth/*` | SDK 认证协议 | 随接口要求 | 会话、事务及 CSRF 由 SDK 验证 |
| 入站邮件事件 | Email Routing | Cloudflare 邮件路由 | 配置中的目标桶 |

所有写入请求仍须通过 CSRF 校验，而且全局 `readonly: true` 会禁止写入。公开分享链接继续依据链接自身的密码、有效期和下载次数限制；入站邮件继续由 Email Routing 处理。

权限按 GitHub 变量 `R2EXPLORER_BUCKETS` 中冒号左侧的绑定别名匹配。普通用户只能使用小写 `public`，未绑定时不会自动切换到其他桶。分享元数据通过专用接口管理。项目没有独立的业务账号或私有用户空间，不需要按用户名重新关联存量对象。

### 授权账户

1. 登录 [1017K 服务管理](https://key.10171017.xyz/account/admin)。
2. 找到 **R2-Explorer**（应用 ID 为 `r2-explorer`），确认应用处于启用状态。
3. 打开「授予或更新用户权限」，输入已有用户名及应用权限组（界面字段可能显示为应用角色），详细应用权限留空。

| 账户用途 | 应用权限组 | 详细应用权限 |
| --- | --- | --- |
| 普通用户 | `user` | 留空 |
| 管理员 | `admin` | 留空 |
| 访客 | `guest` | 留空 |

保存后，1017K「应用授权」展示所授予的权限组；重新加载 R2-Explorer 即可看到相应功能。撤权后，现有会话也会在下次受保护请求时重新校验。

**从旧版升级：** 保留已有管理员的 `admin` 组，部署并验证新版后可清空旧详细权限。升级前核对旧普通用户的细粒度授权，标准 `user` 组具备全部日常文件操作权限。如有原先仅允许部分操作的用户，应先由管理员确认其新的组授权。全局只读模式仍适用于所有组。

访问应用域名会自动引导到 1017K。登录后，可从顶部账号菜单进入账号管理或退出当前应用。

## 部署

本项目采用 GitHub Actions 部署至 Cloudflare Workers。工作流会读取仓库配置，构建 Dashboard 静态资源，并通过 Wrangler 发布 Worker。

### 1. 准备 Cloudflare 资源

- 创建或确认已有的 R2 存储桶。
- 准备 Worker 名称及应用使用的 HTTPS 自定义域名。
- 确认同一 Cloudflare 账户中的 1017K Worker（`1017-key`）提供 `AuthService` 命名入口。
- 如果使用邮件功能，在 Cloudflare Email Routing 中将邮件路由到此 Worker。

### 2. 配置 GitHub Actions Variables

打开仓库的 **Settings → Secrets and variables → Actions → Variables**，根据实际部署设置以下仓库变量。

| 变量名 | 说明 | 示例 |
| --- | --- | --- |
| `R2EXPLORER_WORKER_NAME` | Cloudflare Worker 名称 | `r2-explorer` |
| `R2EXPLORER_DOMAIN` | 自定义域名，填写主机名 | `pan.example.com` |
| `R2EXPLORER_BUCKETS` | R2 绑定别名与实际桶名 | 见下方示例 |
| `R2EXPLORER_CONFIG` | JavaScript 对象形式的应用配置 | 见下方示例 |

`R2EXPLORER_BUCKETS` 每行填写一个绑定，格式为 `别名:存储桶名称[:管辖区域]`。

```text
files:example-files
mail:example-mail
```

`R2EXPLORER_CONFIG` 示例。

```js
{
  readonly: false,
  emailRouting: {
    targetBucket: "mail"
  },
  showHiddenFiles: false
}
```

- `readonly` 默认启用，设置为 `false` 允许管理 API 执行写入。
- `emailRouting.targetBucket` 使用上方定义的绑定别名。
- `showHiddenFiles` 控制是否显示隐藏文件。
- 应用认证开关 `auth1017k: true` 由部署脚本自动设置。配置中应移除旧的 `basicAuth` 和 `cfAccessTeamName` 字段。

现有部署升级时，继续使用对应的 Worker 名称、域名、R2 绑定和邮件配置，以保持原有数据及服务地址。

### 3. 配置 GitHub Actions Secrets

在 **Settings → Secrets and variables → Actions → Secrets** 中设置仓库 Secrets。

| Secret | 用途 |
| --- | --- |
| `CF_API_TOKEN` | 用于 Wrangler 部署 Worker 的 Cloudflare API Token |
| `CLOUDFLARE_ACCOUNT_ID` | 目标 Cloudflare 账户 ID |

实际凭证通过 GitHub Secrets 注入工作流。

### 4. 登记 1017K 应用并配置运行时 Secrets

在 1017K 服务管理中登记应用，并使应用主页及回调地址与实际部署域名对应。

| 登记项目 | 值 |
| --- | --- |
| 应用 ID | `r2-explorer` |
| 显示名称 | R2-Explorer |
| 应用主页 | `https://<应用域名>/` |
| 回调地址 | `https://<应用域名>/auth/callback` |

应用密钥由认证中心生成或由管理员提供，业务 Worker 中配置同一密钥。事务密钥独立生成。

在 Cloudflare 对应 Worker 的 **Settings → Variables and Secrets** 中管理以下运行时 Secrets。

| Secret | 用途 |
| --- | --- |
| `APP_SECRET` | 与 1017K 应用登记匹配的应用密钥 |
| `TX_SECRET` | 认证事务加密及 CSRF 校验密钥 |

两个密钥均使用独立的 32 字节随机值，以无填充 Base64URL 编码。实际值应通过受控渠道交付并保存于 Worker Secret。

生成的 Wrangler 配置自动包含下列认证绑定与变量。

| 配置 | 值 |
| --- | --- |
| `APP_ID` | `r2-explorer` |
| `APP_ORIGIN` | `https://` + `R2EXPLORER_DOMAIN` |
| `AUTH_ORIGIN` | `https://key.10171017.xyz` |
| `AUTH` | `1017-key` Worker 的 `AuthService` |
| `ASSETS` | 构建后的 Dashboard 静态资源 |

认证中心地址和服务名称由 [prepareDeploy.js](packages/github-action/prepareDeploy.js) 维护。新建不同 1017K 实例时，请按实际中心地址和服务名称调整脚本。

### 5. 构建与发布

前往 [GitHub Actions 的 Deploy 工作流](https://github.com/how2pl4y/R2-Explorer/actions/workflows/deploy.yml)，点击 **Run workflow**，选择 `main` 分支并运行。

此后，代码推送到 `main` 会触发自动构建和部署。构建步骤如下。

1. 读取 GitHub Variables 并生成 Worker 入口及 Wrangler 配置。
2. 安装 pnpm 和锁定的工作区依赖。
3. 构建 Dashboard 前端。
4. 使用 GitHub Secrets 通过 Wrangler 部署 Worker。

部署工作流位于 [.github/workflows/deploy.yml](.github/workflows/deploy.yml)。本仓库的上游 npm 发布工作流 `publish.yml` 已在 GitHub Actions 中禁用。

## 维护与升级

- 更新代码时创建功能分支，通过 Pull Request 合并至 `main`。
- 在 [GitHub Actions](https://github.com/how2pl4y/R2-Explorer/actions) 查看构建和部署记录。
- 变更存储桶或域名时，同步修改对应 GitHub Variables；域名变更还需同步更新 1017K 应用登记。
- 新增账户或撤销应用权限时，在 1017K 服务管理中操作。
- 轮换 `APP_SECRET` 时同步更新认证中心和 Cloudflare Worker；`TX_SECRET` 由业务 Worker 管理。
- 保留原有 R2 桶及其中的对象、邮件和分享元数据。邮件存储在 `.r2-explorer/emails/`，分享元数据存储在 `.r2-explorer/sharable-links/`。

### 常见问题

| 现象 | 检查位置 |
| --- | --- |
| 网页跳转到 1017K 或 API 返回 401 | 登录状态、会话是否过期 |
| API 返回 403 | 账户权限组是否允许对应操作、写入请求是否通过 CSRF 校验 |
| 认证请求返回 503 | 1017K 服务状态、AUTH 绑定、应用密钥及域名配置 |
| 无法上传或删除文件 | 应用角色、`readonly` 配置、R2 绑定 |
| 看不到存储桶 | GitHub 变量 `R2EXPLORER_BUCKETS` 和 Cloudflare Worker 绑定 |
| 邮件未显示 | Email Routing 规则和 `emailRouting.targetBucket` |
| GitHub Actions 部署失败 | Deploy 工作流日志、GitHub Variables 和部署 Secrets |

## 本地开发

需要 Node.js 22 或更高版本和 pnpm 11。完整构建脚本使用 POSIX shell 命令，Windows 环境建议在 WSL 中运行。

```bash
git clone https://github.com/how2pl4y/R2-Explorer.git
cd R2-Explorer
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

常用命令。

| 命令 | 用途 |
| --- | --- |
| `pnpm lint` | 检查代码格式及质量 |
| `pnpm build-dashboard` | 构建 Dashboard |
| `pnpm build-worker` | 构建 Worker 软件包 |
| `pnpm test` | 执行 Worker 与 Dashboard 测试 |
| `pnpm exec playwright install chromium` | 安装端到端测试浏览器 |
| `pnpm test:e2e` | 执行浏览器端到端测试 |

### 项目结构

```text
.github/workflows/        GitHub Actions 构建、测试和部署
packages/dashboard/      Vue 3 + Quasar 文件管理界面
packages/worker/src/     Hono Worker API、认证中间件和邮件处理
packages/worker/vendor/  1017K 服务端 SDK
packages/github-action/  部署配置及入口生成脚本
packages/docs/           上游项目文档
template/                上游 Worker 项目模板
```

## 许可证与致谢

本项目基于 [G4brym/R2-Explorer](https://github.com/G4brym/R2-Explorer) 修改，遵循 [MIT License](LICENSE)。1017K SDK 来自 [1017-key](https://github.com/how2pl4y/1017-key) 提交 `ffd301478293ad9a5b1cc0cd2bb06150c8d47354`，其许可证位于 [packages/worker/vendor/1017k/LICENSE](packages/worker/vendor/1017k/LICENSE)。

相关资源：[R2-Explorer 上游文档](https://r2explorer.com/) · [问题反馈](https://github.com/how2pl4y/R2-Explorer/issues)
