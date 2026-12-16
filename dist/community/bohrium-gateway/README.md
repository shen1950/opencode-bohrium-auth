# @magpie-community/opencode-bohrium-gateway-auth

OpenCode & Magpie provider plugin for **玻尔▪科学空间（Bohrium / SciX，`bohrium.com`）**.

Provider id: `bohrium-gateway`.

不做客户端反代：全部走玻尔官方 HTTP 接口——模型走开放平台的模型网关，额度和到期时间走账号的 `platform-gateway`。

## 与已有 Bohrium 条目的差异

社区已有 `bohrium-bridge`（provider id `bohrium`）和 `magpie-bohr`（provider id `bohr`）。本包不是它们的改名版：

| 维度 | 本包 `bohrium-gateway` | 已有条目 |
|---|---|---|
| 凭据 | 账号登录态（本机客户端 / 粘贴 Token）+ API Key（`cpa_…` / 32 位 AccessKey） | `bohrium-bridge` 以 AccessKey 为主；`magpie-bohr` 以玻尔账号登录为主 |
| 模型端点 | 官方开放平台模型网关 `open.bohrium.com/openapi/model-gateway/v1` | `bohrium-bridge` 同为模型网关但按密钥计费；`magpie-bohr` 走 Sigma 网关 |
| 额度 / 到期 | 账号方式读光子额度、会员到期，并生成 Magpie 路由窗口 | `bohrium-bridge` 不读账号额度；`magpie-bohr` 显示余额但面向 Sigma |
| 模型目录 | 保留 `/models` 全协议：chat / images / embeddings / rerank / videos / audio / decision | 侧重点各不相同 |
| OpenCode 2.x | 附带社区标准 `opencode2.mjs` 适配器 | 视原包而定 |

同平台上不同账号/密钥可能消耗同一光子池；请把本条目的路由窗口和现有 Bohrium 条目一起看待。

## 功能

- **三种接入方式**（可同时用，Magpie 里每个都是一条独立账号，可加多个）：
  1. **玻尔账号（读取本机客户端登录态）** —— 只读本机玻尔客户端（`com.bohrium.scix`）的 `.cookies`（`sso-brmToken` / `brmToken`，RS256 JWT），开箱即用。
  2. **粘贴玻尔登录 Token / Cookie** —— 手工粘贴 `sso-brmToken`、`brmToken`、整段 Cookie 或纯 JWT（适合多账号 / 远程账号）。
  3. **玻尔 API Key（模型网关）** —— 粘贴模型网关的 `cpa_…` key 或账号的 32 位 AccessKey。
- **账号登录方式**会用该账号的官方 `AccessKey` 调模型网关（没有 AccessKey 时调用官方设置页同款「创建 AccessKey」接口 `POST /bohrapi/v1/ak/add` 建一个，然后缓存）。
- **动态模型目录**：`GET https://open.bohrium.com/openapi/model-gateway/v1/models`，**保留全部协议类型**（46 个）：32 个 chat（对话）、6 个 images（图像模型）、3 个 embeddings（嵌入模型）、2 个 rerank（重排序模型）、1 个 videos、1 个 audio、1 个 decision；按 `protocols` 填 `capabilities`（视觉输入、图像/视频/音频输出）与 thinking effort 档位。
- **光子额度 + 会员到期时间**（`auth.usage`）：
  - `总光子`（非 aside，路由用）：`已用 /（本月套餐 + 额外）`，`resetsAt` = 下次重置日，取不到则用会员到期日；`runsOutAt/runsOut` = 会员到期时会作废的剩余套餐光子。
  - `本月套餐光子`、`额外光子`（aside:true，只展示）。
  - 顶层 `plan`（如 `Plus（免费）`）、`until`（会员到期日）、`user`（账号名）。

## 路由：如何参与「额度优先」

Magpie 的 **额度优先（Quota first）** 按「一个账号计数该模型的窗口里，已用比例最大的那个窗口」来排：<90% 的账号里，**额度最早续期/到期的那一个先上**，同档再按已用比例。

本插件只让 `总光子` 窗口参与路由（其余两窗设了 `aside: true`，不参与）：

| 字段 | 值 |
|---|---|
| `used` / `amount` / `limit` | `(总额 − 剩余) / 总额`（单位：光子） |
| `resetsAt` | `nextResetDate` 若接口给了，否则会员到期日 `membership.expireDate`（当天 23:59:59 +08:00） |
| `runsOutAt` / `runsOut` | 会员到期日 / 届时作废的本月套餐剩余光子（`extraExpireTime` 更早时改用它和 `extraNextExpireAmount`） |
| `until`（顶层） | 会员到期日 |

所以：多个玻尔账号会先挑**到期最早**的，同到期按**剩余最多**的；「到期前用完 / 到期前逐个用完」也能按到期日算 pace。

## 图标

`package.json` → `magpie.icon`：由玻尔客户端 `scix-launcher.ico` 里的 256×256 PNG 转成的 `data:image/png;base64,…`（Magpie 只认 `https://` 或 `data:` URI，不认本地路径）。改完 `package.json` 后重跑一次 `magpie plugin add <本目录>` 让 Magpie 重新收录图标。

## 安装

```sh
magpie plugin add ./            # 本目录（或 magpie plugin add <绝对路径>）
magpie plugin login bohrium-gateway     # 选 1 / 2 / 3
magpie quota                    # 看卡片
magpie provider test bohrium-gateway deepseek-v4.1-flash-1214
```

## 已知限制

- **API Key 方式读不到额度/到期时间**：玻尔没有用 API Key 查账号额度或到期的接口（模型网关只暴露 `/models`、`/models/{id}`、`/chat/completions`、`/responses`、`/messages`，`/quota`、`/usage`、`/me` 等都 404；`www.bohrium.com` 的额度接口只认 Cookie）。
  - 例外：如果这把 key 是账号的 **32 位 AccessKey**（`/openapi/v1/ak/get` 能认出 `user_id`），且本机客户端登录着同一账号（`user_id` 相同），卡片会借用本机登录态显示真实额度并参与路由。
  - `cpa_…` 这类模型网关专用 key 无法识别账号，卡片会写明原因，路由里按「未知额度」账号排在已知账号之后。
  - 想让它参与额度路由：改用方式 1 或 2 添加同一个账号即可。
- 登录态（JWT）有效期由服务端授予，没有 refresh；过期后用 `magpie plugin login bohrium-gateway` 重新登录。
- chat 模型走模型网关的 `/chat/completions`；图像 / 嵌入 / 重排序等非 chat 模型由 Magpie 按其类型走对应端点（`/v1/embeddings`、`/v1/rerank`、`/v1/images/generations` 等，模型网关实测都 200）。非 chat 模型在 provider.models 条目里的 `capabilities.output` 对应 image/video/audio；嵌入/重排序模型的 `capabilities.output` 五项全 `false`（Magpie 的 `pluginTalks` 见 text 就当对话模型，全 false 才让它按 id 里 embedding/rerank 归类）。
- **Magpie 0.1.4916 的缺口：插件型 provider 的「嵌入模型 / 重排序模型」两栏是空的**。GUI 这两栏的 `embedIds`/`rerankIds` 来自 `gateway.RetrievalModels()` = `catalog.LiveServing(p.ID, kind)`（读缓存 `<magpie-cache>/models/<provider>.json`，只有内置/自定义供应商拉列表时才写）或 preset 的 `PlanRetrieval`；它**没有 `if p.IsPlugin()` 分支**（对比 `DrawersOf` / `AudioModelsWithAvailable` 有，所以「图像模型 / 视频模型」能显示）。
  - 临时 workaround：把同网关的缓存复制一份给插件 provider —— `cp "<magpie-cache>/models/open-bohrium.json" "<magpie-cache>/models/bohrium-gateway.json"`（该缓存含 `Serves: embedding/rerank/speech` 与 `Draws: true`）。之后 GUI 两栏会出现（刷新供应商页），`/v1/embeddings`、`/v1/rerank` 实测 200。代价：属于 Magpie 缓存级兼容，清缓存/换机后要重放一次；长期应等 Magpie 在 `RetrievalModels` 补 plugin 分支。
- OpenCode 2.x 通过 `opencode2.mjs` 适配（`exports["."]` → 默认 `{ id, setup }`），Magpie / OpenCode 1.x 仍走 `main: opencode.mjs`。2.x 没有 usage/checkin 的位置，所以额度路由能力只在 Magpie 1.x 宿主里可用。

## 实测记录（2026-12-15，Windows，Magpie 0.1.4916；账号信息已脱敏）

- 账号登录方式返回 3 个 usage 窗口：`总光子` 非 aside，`本月套餐光子` / `额外光子` 为 `aside: true`；`until` 与 `resetsAt` 取会员到期日。
- `magpie provider test bohrium-gateway deepseek-v4.1-flash-1214` → `✓ chat`（本机实测 304 ms）。
- 模型目录：46 个（32 chat + 6 images + 3 embeddings + 2 rerank + 1 video + 1 audio + 1 decision）。chat 例：DeepSeek V4.1 Flash 1214、GLM-5.4、Qwen4-Max、Kimi K3.1 Pro、Step-5、MiniMax-M3.1-Flash、Hunyuan 4；图像：Doubao-Seedream-5.5/4.5/5.0-Lite/5.0-Pro、Qwen-Image-3.0-Pro、reference2image（Vidu Q1 参考生图）；嵌入：qwen3.7-text-embedding、qwen3.7-text-embedding-flash、text-embedding-v4；重排序：qwen3-rerank、qwen3.7-text-rerank。
- 关键接口细节：
  - `GET https://www.bohrium.com/bohrapi/v1/account/info`、`/bohrapi/v1/ak/list`、`/platform-gateway/v1/benefits/quota/info`、`/platform-gateway/v1/membership/info` 必须带 `Cookie: sso-brmToken=<jwt>`（单独 `brmToken` 会 401）。
  - 模型网关 `Authorization: Bearer <key>`：`cpa_…` 和 32 位 AccessKey 都能调 `GET /openapi/model-gateway/v1/models` 与 `POST .../chat/completions`；本机 Cookie 调网关会 401（"A single Bohrium Bearer AccessKey is required"）。
  - `GET https://open.bohrium.com/openapi/v1/ak/get`（Bearer）→ `{data:{bizCode, orgId, userType, user_id}}`（只认 32 位 AccessKey；`cpa_…` 401）。
