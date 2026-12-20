# STATUS — bohrium-magpie-plugin

- **目标**：给 Magpie 做一个玻尔▪科学空间的 provider 插件，支持 API key / 登录账号，读额度与到期时间，参与路由（额度优先）；并发布到 GitHub 与 Magpie 插件社区。
- **当前状态**：插件已完成、装机验证、脱敏，并已开源推送（2026-12-15/17）。
  - **GitHub 公开仓库**：https://github.com/shen1950/opencode-bohrium-auth （MIT，走本机 git credential/HTTPS，未用 PAT、未写任何凭据到仓库）。
  - **收录方式**：已打 `magpie-plugin` topic（实测 topics 读回 `['magpie-plugin']`），出现在 Magpie「插件 → 发现 → Unofficial/未审核」；社区 registry 不接受外部新包，故不走 registry PR。根目录 `package.json` 作为 topic 安装入口（`main` → `plugin/opencode.mjs`），`plugin/` 子目录保持原样供本机已装实例使用。
  - 插件：`plugin/`（provider id `bohrium-gateway`，3 种登录方式，`auth.loader`/`auth.usage`/`provider.models`/`config`）。
  - 已装：`magpie plugin add …/plugin`；已登录账号方式（读本机客户端 `.cookies`）与 API key 方式（key 明文不入库）。
  - 实测：`magpie provider test bohrium-gateway deepseek-v4.1-flash-1214` ✓；`scripts/selftest.mjs` 全过（联网输出也只打印窗口结构，不打印账号名/额度数字/key）；账号信息、额度数字与 key 已从公开文件移除。
  - 社区发布件：`dist/community/bohrium-gateway/`，`registry.json` 条目草稿在 `dist/community/registry-entry.json`，PR 手册在 `dist/community/PR.md`。
  - 本地校验：社区风格校验 `✓ ports / ✓ page icons / ✓ bohrium-gateway / ✓ registry.json`；`opencode2.mjs` 与社区脚本字节一致。
  - Git：`main` 分支已推送到 GitHub，commit `c21c706`（含 `fd86d08` 初始提交）；公开内容手机号/凭据/本机路径扫描 0 命中。
- **下一步**：
  1. 等 Magpie 拉取 GitHub topic（最多 10 分钟），在「插件 → 发现」搜「玻尔」确认出现，卡片带「包自己的话 / 未审核」是正常状态。
  2. 可选：发布到 npm 让「npm 上的插件」也能搜到；可选：把本机路由组里的 `open-bohrium/*` 成员换成 `bohrium-gateway/*`（需用户确认）。
  3. `dist/community/PR.md` 是早期误判方案的留存（社区仓库不接受外部包），已不再作为发布路径。
- **已知坑**：
  - 玻尔额度接口只认 `Cookie: sso-brmToken=<jwt>`（单独 `brmToken` 401），且要 `X-Bohrium-Platform: bohrium-account`。
  - 没有「用 API Key 查额度」的官方接口；32 位 AccessKey 可经 `/openapi/v1/ak/get` 认 `user_id`，与本机登录态同 uid 时可借额度；`cpa_…` 不行。
  - 登录态 JWT 无 refresh，有效期由服务端授予；过期重登。
