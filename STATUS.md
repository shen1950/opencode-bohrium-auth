# STATUS — bohrium-magpie-plugin

- **目标**：给 Magpie 做一个玻尔▪科学空间的 provider 插件，支持 API key / 登录账号，读额度与到期时间，参与路由（额度优先）；并发布到 GitHub 与 Magpie 插件社区。
- **当前状态**：插件已完成、装机验证、脱敏，并已开源推送（2026-12-15/17）。
  - **GitHub 公开仓库**：https://github.com/shen1950/opencode-bohrium-auth （MIT，走本机 git credential/HTTPS，未用 PAT、未写任何凭据到仓库）。
  - **收录方式**：已打 `magpie-plugin` topic，并已出现在 Magpie「插件 → 发现」（卡片带「包自己的话 / 未审核」）。社区 registry 不接受外部新包，故不走 registry PR。根目录 `package.json` 作为 topic 安装入口（`main` → `plugin/opencode.mjs`）；图标用 jsDelivr URL（根包从 58KB 缩到 1186 字节，避免 raw.githubusercontent.com 慢导致 Magpie 拉 package.json 超时被跳过）。
  - 插件：`plugin/`（provider id `bohrium-gateway`，3 种登录方式，`auth.loader`/`auth.usage`/`provider.models`/`config`）。
  - **已装（同化后）**：本地路径 spec 已移除，`plugins.json` 只保留 `github:shen1950/opencode-bohrium-auth`，`autoUpdate: on`（Magpie 每小时自动拉 GitHub 最新提交）。账号保留：oauth `Reinforcement-Learning` + API key 两条；provider 的 `off:true` 旧记录已改回 false，模型 48 个、额度窗口正常。
  - 实测：`magpie provider test bohrium-gateway deepseek-v4.1-flash-1214` ✓；`scripts/selftest.mjs` 全过（联网输出也只打印窗口结构，不打印账号名/额度数字/key）；账号信息、额度数字与 key 已从公开文件移除。
  - **npm 发布**：`@shen1950/opencode-bohrium-gateway-auth@0.1.0`（public；registry 已入库，latest=0.1.0；关键词搜索索引更新后出现在「npm 上的插件」区）。本机仍以 GitHub 源安装，不要从 npm 再装一份以免 spec 重复。
  - 社区发布件：`dist/community/bohrium-gateway/`，`registry.json` 条目草稿在 `dist/community/registry-entry.json`，PR 手册在 `dist/community/PR.md`（已作废，留存）。
  - 本地校验：社区风格校验 `✓ ports / ✓ page icons / ✓ bohrium-gateway / ✓ registry.json`；`opencode2.mjs` 与社区脚本字节一致。
  - Git：`main` 已推送到 GitHub（含初始提交 `fd86d08`）；公开内容手机号/凭据/本机路径扫描 0 命中。
- **下一步**：
  1. 后续改插件：改 `plugin/` → commit + push 到 GitHub `main`；Magpie 自动更新（最多约 1 小时），想立刻生效跑 `magpie plugin update`。发 npm 新版本时改版本号后 `NPM_TOKEN=… bash scripts/publish-npm.sh @shen1950/opencode-bohrium-gateway-auth`。
  2. 可选：把路由组里 `open-bohrium/*` 换成 `bohrium-gateway/*`。
  3. 发现页卡片显示「安装」是因为此前本地路径 spec 与 GitHub spec 不同；现已同化为 GitHub 源，卡片应显示已安装状态。
- **已知坑**：
  - 玻尔额度接口只认 `Cookie: sso-brmToken=<jwt>`（单独 `brmToken` 401），且要 `X-Bohrium-Platform: bohrium-account`。
  - 没有「用 API Key 查额度」的官方接口；32 位 AccessKey 可经 `/openapi/v1/ak/get` 认 `user_id`，与本机登录态同 uid 时可借额度；`cpa_…` 不行。
  - 登录态 JWT 无 refresh，有效期由服务端授予；过期重登。
