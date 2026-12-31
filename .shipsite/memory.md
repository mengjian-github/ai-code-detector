# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-29 · 单项检测没有独立评分：结果只保留判定、总分、样例和下载，去掉悬空的评分后缀。 — owner's words: "首页与两处工具内页保留原判定、总分、样例和下载，单项没有独立评分，仅去掉悬空的评分后缀。" — why: 单项评分后缀无依据，悬空会误导访客。 (from owner)
- 2026-12-25 · Mount the Google sign-in bridge and Stripe relay into the existing worker.mjs without creating pages or changing pricing. — owner's words: "Mount the platform unified Google sign-in bridge and verified Stripe relay modules in worker.mjs on the current code (exact provided files), sharing the site fulfillment logic; never create pages or change pricing" — why: The operator wants the modules integrated into the current code's fulfillment logic, not new pages or pricing edits. (from owner)

## Never do
_(none yet)_

## Product decisions
- 2026-12-21 · Maker chose build: The version compiles and deploys: `next build` (including tsc type-check and RSC graph) passes with zero TypeScript errors and zero "export doesn't exist" error — why: The build check failed at the code layer, not the plan or design layer: all 13+ blocking lines are TypeScript/RSC compile errors inside four components (CodeDetectorTool, PricingPage, HomePage, StaticShellPage) — properties read off types t (from run_a4de3919-691)

## Open issues
- 2026-12-29 · QA keeps finding: site-outcome:checkout-manage-missing: the site sells a subscription and its pricing page offers no way to manage or cancel it, on the page or in its menus (a control marked data-shipsite-billing-portal  — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_c49ac01a-9b4-infra-qa)

## Lessons
- 2026-12-31 · The two detector pages (/ai-code-tester/, /ai-code-detector-python/) number their Point lists with the two-digit index prop; put `data-numbered` on their <ol class="ss-points"> so the kit (app/frame.css) suppresses the o — why: Owner ask orq_r1tmmci5rf: keep the two-digit number, remove the duplicate sequence number beside it, styles only. The earlier globals.css :not([data-numbered]) hack was the duplicate source and a second copy of a kit rule. (from run_ed7693cb-727)
- 2026-12-26 · 免费首发规则禁止任何登录/购买入口 — why: 2026-12-26 页头 AccountArea/Sign in 修复连续多轮触发 free_first_entry_points 失败（run_0674e86e、run_4331b1f1、run_38bf702f、run_5d2873df）。 (from dijiang:turn_17b5e4a022514efd98c7)
- 2026-12-21 · 2026-12 版本因约 45 个 TS 编译错误未部署：CodeDetectorTool 的 Signal/Detection 字段与类型不符、state 变量重复声明、缺 ENTRY_OFFER/PRO_TIER/fmtMoney 定义、PricingPage 引入 lib/content 不存在的 inlineText；工程师轮次用尽时是"代码写了一半"而不是计划问题。 — why: build_check 全部 13+ 阻塞行都是这四个组件的 TS/RSC 编译错误；计划文件中搜不到这些标识符，说明是代码层缺陷，build 一次修复即可，无需上游重做。 (from run_a4de3919-691)
- 2026-12-21 · check_design 的 components（primary/secondary/not-ready/upload/input/select/slider）检查不读契约里的 components 字段，只认 prose 正文里带这些英文短语的控件小节；契约字段照写但必须同时在 prose 里写一节英文控件状态说明才能通过。 — why: AI Code Detector 设计阶段三轮 check 均报 components 缺失，契约内补别名无效；在 prose 加「Components（控件与状态）」英文小节后立即通过（2026-12）。 (from run_cc205f3f-57d-design)
