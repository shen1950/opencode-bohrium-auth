# 发布与社区 PR 手册

本文件里的 PAT 只在本地环境变量里使用，不要写进文件、提交信息或 shell 历史。

## 1. 先决条件

- 已脱敏源码：本仓库根目录（不要提交 `_scratch/`）。
- 社区发布包：`dist/community/bohrium-gateway/`。
- 社区 registry 条目：`dist/community/registry-entry.json`。
- provider id：`bohrium-gateway`（`bohrium` 已被 `bohrium-bridge` 占用，`bohr` 已被 `magpie-bohr` 占用）。

## 2. 创建 GitHub 仓库并推送

在 Git Bash 中设置一次性环境变量：

```sh
read -rsp 'GitHub PAT: ' GH_PAT; export GH_PAT
```

创建公开仓库：

```sh
curl -sS --fail \
  -H "Authorization: Bearer $GH_PAT" \
  -H "Accept: application/vnd.github+json" \
  https://api.github.com/user/repos \
  -d '{"name":"opencode-bohrium-auth","description":"Bohrium SciX provider plugin for OpenCode and Magpie","private":false,"has_issues":true,"has_wiki":false}'
```

本地初始化并推送（把 `<OWNER>` 换成 API 返回的 `login`）：

```sh
git init -b main
git add .gitignore LICENSE README.md STATUS.md plugin scripts dist/community
git commit -m "Initial release: Bohrium model-gateway provider plugin"
git branch -M main
git remote add origin https://github.com/<OWNER>/opencode-bohrium-auth.git
git push -u origin main
```

PAT 不写进 remote URL；如果 Git 弹验证，Username 用 `x-access-token`，Password 粘贴 PAT。

## 3. 提交 Magpie 社区 PR

Fork `magpie-community/plugins`，然后：

```sh
git clone https://github.com/<OWNER>/plugins.git
cd plugins
git checkout -b add-bohrium-gateway
mkdir -p packages
cp -R "<本仓库>/dist/community/bohrium-gateway" packages/bohrium-gateway
python - <<'PY'
import json
p = 'registry.json'
r = json.load(open(p, encoding='utf-8'))
entry = json.load(open('<本仓库>/dist/community/registry-entry.json', encoding='utf-8'))
r['plugins'] = [e for e in r['plugins'] if e.get('package') != entry['package']] + [entry]
open(p, 'w', encoding='utf-8').write(json.dumps(r, ensure_ascii=False, indent=2) + '\n')
PY
bun scripts/check.mjs bohrium-gateway
git add packages/bohrium-gateway registry.json
git commit -m "Add Bohrium model-gateway provider plugin"
git push -u origin add-bohrium-gateway
```

然后打开 `https://github.com/magpie-community/plugins/compare/main...<OWNER>:plugins:add-bohrium-gateway` 提 PR。

如果本机没有 Bun，可先只跑本仓库的 Node 兼容校验（本仓库 `_scratch/release-prep/community/` 已验证过 `✓ ports / ✓ page icons / ✓ bohrium-gateway / ✓ registry.json`），但正式 PR 前仍应以社区 Bun 校验为准。

## 4. PR 说明（可直接粘贴）

```text
Add a Bohrium SciX provider plugin with provider id `bohrium-gateway`.

Why this is not a duplicate:
- `bohrium-bridge` owns `bohrium` and signs in with an AccessKey for key-billed model-gateway access.
- `magpie-bohr` owns `bohr` and uses a Bohrium login against the Sigma gateway.
- This package signs in with the desktop session / pasted Token or a `cpa_`/AccessKey API key, calls the official model gateway directly, reads photon quota and membership expiry for Magpie quota-first routing, and exposes the full `/models` catalog including images, embeddings, rerank, video and audio.

It ships the community-standard OpenCode 2.x adapter (`opencode2.mjs`) and keeps OpenCode 1.x / Magpie as `main`. No client reverse proxy is used. Accounts and keys on the same vendor account may share the same photon pool; the README and registry summary say so.

Checks: `bun scripts/check.mjs bohrium-gateway` passes locally. The `on-npm` check is expected to note a first version until npm publishing is completed; per the community README this does not block merge because dist serves new `@magpie-community` packages.
```
