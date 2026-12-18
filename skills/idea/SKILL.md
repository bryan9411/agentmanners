---
name: idea
description: Discuss a rough product or project idea with the user, 1 to 2 key questions per round with concrete options and a recommendation, covering performance and security, then judge feasibility and the chance of making money in the Taiwan market, and write a decision brief (docs/ideas/<slug>.md) that /mvp-spec can turn into a spec. Use only when the user explicitly invokes /idea.
disable-model-invocation: true
argument-hint: <rough idea>
metadata:
  installed-by: agentmanners
---

# /idea

Talk to the user in Traditional Chinese (Taiwan). Write the brief in Traditional Chinese (Taiwan) too.
Argument: a rough idea, e.g. `團購記帳網站`. If missing, ask for it once.
The only file this command writes is the brief, after `OK` in Step 4. Never write code, `SPEC.md`, or install anything.
Never read or print `.env*`, secret/credential files, or env vars.

## Step 1: Restate the idea

In at most 3 lines, say how you understand the idea: who it is for, what problem it solves, what is still undecided. Then start Step 2 in the same reply.
If the idea extends the project in the current folder, read only what you need to know its stack and limits. Otherwise do not read the project.

## Step 2: Discuss

Ask 1 to 2 questions per round, never more, then stop and wait for the answer.

- Ask the question whose answer changes the most first. Skip what the user already answered.
- Each question has 2 or 3 options written for this idea (not generic ones), each with its tradeoff in a few words. Put the recommended one first, mark it `（推薦）`, and say why in one line. The user can always type their own answer.
- If a multiple-choice question tool is available (e.g. AskUserQuestion), use it. Otherwise ask as numbered text and tell the user to reply like `1A 2B` or type their own.
- This is a discussion, not a form. Before the next question, respond to the last answer: say what it decides, and if it conflicts with an earlier decision, costs much more than it seems, or has a simpler alternative, say so. Do not agree just to be agreeable.
- If the user asks something back, answer it before asking anything new.
- If the user says "you decide", take the recommended option and record it as `（假設）`.
- Do not ask how to accept or test the result; the spec stage handles that.

Cover these topics, in whatever order fits:

1. **使用者與問題**: who uses it, what they do today instead.
2. **核心流程與範圍**: the one flow that must work, and what the first version leaves out.
3. **資料與整合**: main data, login, payments, third-party services.
4. **技術棧與部署**: the stack, where it runs, the monthly budget. `/mvp-spec` needs the stack, so it must be decided.
5. **商業模式**: who pays, for what, roughly how much.
6. **效能** (always discuss): expected users and data size, the slowest or most called operation, and what to do about it (pagination, indexes, caching, background work, limits on paid external calls).
7. **資安** (always discuss): what personal or sensitive data is stored and whether it can be avoided, who may see or change what, and how the likely abuse of this idea is stopped (e.g. reading other users' data, fake orders, spam, leaked keys).

For 效能 and 資安, name the concrete risk of this idea first, then ask. Size the advice to the expected scale; do not push large-scale architecture onto a small first version.

Go to Step 3 when every topic is decided or assumed, or as soon as the user says to wrap up. When wrapping up early, fill what is left with recommended options marked `（假設）`, including 效能 and 資安.

## Step 3: Judge feasibility and the Taiwan market

Give an honest judgment, not encouragement. Search the web first if a search tool is available: existing competitors in Taiwan and their prices, signs that people pay for this, and the rules or platform limits the idea depends on. Keep the searches few, and leave private details of the idea out of the queries.

- **可行性：高／中／低**: technical difficulty, outside dependencies (API access, platform rules, laws), and whether the user's time and budget fit. Name the one thing most likely to make it fail.
- **台灣市場變現機率：高／中／低**: who would pay and why, competitors and their prices, the hardest part of getting customers. Say what would raise the rating.
- Back each fact with a link. Mark anything you could not look up as `推論`. Never invent market size, prices, or a percentage chance.
- If the idea is not meant to make money (internal tool, learning), say so in one line and judge only whether it is worth building compared with existing tools.

Then give one recommendation: `做`, `調整後再做` (say what to change), or `先不要做` (say why, and the cheapest way to test demand first).
Ask whether to write the brief, change direction (back to Step 2 for the affected topics only), or stop here.

## Step 4: Write the brief

1. Show the full brief, at most 60 lines, and the path `docs/ideas/<slug>.md` (`<slug>`: short English kebab-case). If the file exists, say so and ask before overwriting.
2. Wait for `OK`. On changes, revise and show it again.
3. Write the file.

Keep every section; write `無` if one is empty. Never put keys, passwords, or real personal data in it.

```markdown
# <專案名稱>：點子簡報

> 給 /mvp-spec：以下都是已定案的決定，不要重問。先問「待決定」裡的項目；不足 3 題時，再補問簡報沒寫到、會影響範圍或資料模型的問題。效能與資安的決定要反映在 SPEC 的資料模型、API 或任務裡。

## 一句話介紹與技術棧
- 介紹：<誰> 可以 <做什麼>
- 技術棧：<前端、後端、資料庫、部署>

## 使用者與問題
- <角色>：<要解決的問題；現在怎麼做>

## 範圍
- 核心流程：<步驟 → 步驟 → 步驟>
- 第一版要有：<功能>
- 第一版不做：<功能>

## 資料與整合
- <主要資料>：<重要欄位與關係>
- 登入、金流、第三方：<決定>

## 效能
- 預估規模：<使用者數、資料量>
- <風險>：<做法>

## 資安
- 敏感資料：<存什麼、不存什麼>
- 權限：<誰能看、誰能改>
- <風險>：<做法>

## 可行性與台灣市場
- 可行性：<高／中／低>，<理由>
- 變現機率：<高／中／低>，<理由；誰付錢、付多少>
- 最大風險：<一件事>
- 來源：<連結；沒有查證的標「推論」>

## 待決定
- <還沒決定、會影響範圍或資料結構的問題>
```

Put `（假設）` after every decision the user did not make.

## Finish

Report briefly in Traditional Chinese (Taiwan), covering only: the file path, the two ratings, what is marked `（假設）`, and the next step: open a new conversation in the project folder and run
<!-- TOOL:claude,antigravity -->
`/mvp-spec @docs/ideas/<slug>.md`.
<!-- /TOOL -->
<!-- TOOL:codex -->
`$mvp-spec @docs/ideas/<slug>.md`.
<!-- /TOOL -->
If the idea is not a software project, say that `/mvp-spec` does not fit and skip that step.
