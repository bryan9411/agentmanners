#!/usr/bin/env bash
# 檢查說明文件：每個 Skill、mod 都有 README.md 並從主 README 連過去；所有 README 的相對連結和錨點都有效。
# 用法：bash scripts/check-docs.sh（在 repo 任何位置執行都可以）；有問題時列出並以 1 結束。
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

python3 - <<'PY'
import glob, os, re, sys, unicodedata

errors = []

# 1. 每個 Skill、mod 資料夾都要有 README.md，而且主 README 有連過去
main = open("README.md", encoding="utf-8").read()
for kind in ("skills", "mods"):
    for d in sorted(glob.glob(f"{kind}/*/")):
        d = d.rstrip("/")
        doc = f"{d}/README.md"
        if not os.path.isfile(doc):
            errors.append(f"{d}/ 缺少 README.md")
        elif f"]({doc})" not in main:
            errors.append(f"README.md 沒有連到 {doc}")

# 2. 相對連結和錨點要有效（錨點規則同 GitHub：轉小寫、去掉標點、空白換成 -）
def slug(heading):
    h = re.sub(r"`|\*\*", "", heading).strip().lower()
    h = "".join(c for c in h if c in " -_" or unicodedata.category(c)[0] in "LN")
    return h.replace(" ", "-")

def anchors(path):
    text = open(path, encoding="utf-8").read()
    text = re.sub(r"^```.*?^```", "", text, flags=re.S | re.M)
    return {slug(m) for m in re.findall(r"^#{1,6} (.+)$", text, re.M)}

docs = ["README.md"] + sorted(glob.glob("skills/*/README.md") + glob.glob("mods/*/README.md"))
for doc in docs:
    text = open(doc, encoding="utf-8").read()
    text = re.sub(r"^```.*?^```", "", text, flags=re.S | re.M)
    text = re.sub(r"`[^`\n]*`", "", text)
    for target in re.findall(r"\]\(([^)\s]+)\)", text):
        if re.match(r"^[a-z]+:", target):
            continue
        path, _, anchor = target.partition("#")
        dest = os.path.normpath(os.path.join(os.path.dirname(doc), path)) if path else doc
        if not os.path.exists(dest):
            errors.append(f"{doc}：連結 {target} 的檔案不存在")
        elif anchor and dest.endswith(".md") and anchor not in anchors(dest):
            errors.append(f"{doc}：連結 {target} 的錨點 #{anchor} 不存在")

if errors:
    print("\n".join(f"✗ {e}" for e in errors))
    sys.exit(1)
print(f"✓ 說明文件檢查通過（{len(docs)} 份 README）")
PY
