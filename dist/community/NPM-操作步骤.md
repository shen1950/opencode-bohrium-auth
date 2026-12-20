# npm 发布：你要做的操作

目标：拿到一个能发布包的 npm token，告诉我包名，我执行发布。预计 5 分钟。

## 第 0 步：确认你的 npm 用户名

打开 https://www.npmjs.com/ ，登录后点右上角头像 → Profile，地址栏就是用户名：
`https://www.npmjs.com/~<你的用户名>`

记下这个用户名，后面决定包名要用。

## 第 1 步：创建 granular token（classic token 已不能用）

npm 官方在 **2025 年 11 月移除了所有 legacy/classic token**，现在只能建 granular token。CLI 也建不了（`npm token` 只能查看/删除），**必须网页操作**。

1. 登录 https://www.npmjs.com/
2. 右上角头像 → **Access Tokens**
3. 点 **Generate New Token** → 选 **Granular Access Token**
4. 逐项填写：
   - **Token name**：`bohrium-magpie-publish`（随便起，方便认）
   - **Description**：`Publish Bohrium Magpie plugin`（可留空）
   - **Bypass two-factor authentication**：**勾选**（不勾的话发布时还要交互输 2FA 验证码，自动化过不去）
   - **Allowed IP Ranges**：留空（不限 IP）
   - **Packages and scopes → Permissions**：选 **Read and write (publish and stage)**
     * 注意别选成 `stage only`——那个不能直接发布，会报 `E_STAGE_REQUIRED`
   - **Select Packages**：选 **Only select packages and scopes**，然后在下拉里填下面第 2 步定好的包名
     * 包还没发布时下拉里搜不到，可以先选 **All Packages**（发布完再回收权限），或先发布后改 token
   - **Organizations**：Permissions 选 **No access**（不需要）
   - **Expiration**：选 **7 days** 或自定义（至少 1 天；发完即可删）
5. 点 **Generate Token**
6. **立刻复制 token**——完整 token 只在创建时显示一次，之后再来看只剩首尾 4 位

## 第 2 步：定包名（二选一）

发布到 npm 的包名必须你能发。`@magpie-community/*` 是社区 org，你没权限，不能用。

| 方案 | 包名 | 适用 |
|---|---|---|
| A（推荐，最省事） | `opencode-bohrium-gateway-auth` | 无 scope，已确认未被占用 |
| B | `@<你的npm用户名>/opencode-bohrium-gateway-auth` | 用你自己的 scope，需把 `<你的npm用户名>` 换成第 0 步查到的 |

两个都符合 Magpie 的搜索规则（名字含 `opencode` 和 `auth`）。

## 第 3 步：把 token 和包名发给我

格式：

```
token: npm_xxxxxxxxxxxx
包名: opencode-bohrium-gateway-auth
```

我会：
1. 用环境变量传 token，不写进 `.npmrc`、不写进任何文件
2. 跑 `scripts/publish-npm.sh`（临时改 package.json 的 name，发布后自动恢复）
3. `npm publish --access public` 发布
4. 用 npm 搜索 API 验证包名可见、版本正确
5. 告诉你在 Magpie 发现页搜什么词能看到

## 安全说明

- token 只在本次发布进程里用，发完建议你在 npm 网页上删除这个 token（7 天过期是兜底）
- 直发能力 2027 年 1 月会被 npm 移除，届时改走 stage 流程；这次发布不受影响
- 包名一旦发布不可改名（想换只能发新包 + deprecate 旧的），所以第 2 步先定好

## 如果你想自己发（不给我 token）

在 Git Bash 里：

```sh
cd "D:/Claude/人工智能产品测试/projects/01-agent-tooling/bohrium-magpie-plugin"
NPM_TOKEN='<你的token>' bash scripts/publish-npm.sh opencode-bohrium-gateway-auth
```

脚本会自动处理临时改名、token 传递和恢复。发完把输出贴给我，我验证发现页。
