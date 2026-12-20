#!/usr/bin/env bash
# 发布插件到 npm。用法：
#   NPM_TOKEN=<你的 npm token> bash scripts/publish-npm.sh <包名>
# 例：
#   NPM_TOKEN=npm_xxx bash scripts/publish-npm.sh opencode-bohrium-gateway-auth
#
# 说明：
# - 包名不能是 @magpie-community/*（那是社区 org，外部账号无发布权限）。
# - token 只在本进程环境变量里用，不写进 .npmrc、不写进任何文件。
# - 发布的是仓库根目录包（main → plugin/opencode.mjs），files 已包含 plugin/ 整个目录。

set -euo pipefail

PKG="${1:-}"
if [ -z "$PKG" ]; then
  echo "用法: NPM_TOKEN=<token> bash scripts/publish-npm.sh <包名>" >&2
  exit 2
fi
if [ -z "${NPM_TOKEN:-}" ]; then
  echo "缺少 NPM_TOKEN 环境变量" >&2
  exit 2
fi
case "$PKG" in
  @magpie-community/*)
    echo "不能用 @magpie-community scope：那是社区 org，外部账号无发布权限" >&2
    exit 2
    ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# 临时把 package.json 的 name 改成目标包名，发布后恢复（trap 保证异常也恢复）
cp package.json package.json.publish-bak
restore() { mv -f package.json.publish-bak package.json; }
trap restore EXIT

python - "$PKG" <<'PY'
import json, sys
p = "package.json"
d = json.load(open(p, encoding="utf-8"))
d["name"] = sys.argv[1]
open(p, "w", encoding="utf-8").write(json.dumps(d, ensure_ascii=False, indent=2) + "\n")
PY

echo "发布 $PKG@$(python -c "import json;print(json.load(open('package.json'))['version'])") 到 npm ..."

# 用一次性 registry 配置带 token，不落盘到 .npmrc
npm publish --access public \
  --registry=https://registry.npmjs.org/ \
  --//registry.npmjs.org/:_authToken="$NPM_TOKEN"

echo "发布完成：$PKG"
