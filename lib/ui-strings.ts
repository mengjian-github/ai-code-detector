// Every word the site's own code writes for a visitor — tool labels, states, errors, aria-labels, the
// chrome's words — lives here by key. Pages pass uiStringsFor(language) to client tools as props, and a
// client component never imports lib/site-config.

export type VerdictKey = "likely" | "mixed" | "human" | "inconclusive";

type Dict = Record<
  string,
  string | ((...args: never[]) => string) | Record<VerdictKey, string>
>;
export type UiStrings = Dict & { verdicts: Record<VerdictKey, string> };

/** Fill a function-string's interpolations; a plain string passes through. */
export function fill(str: unknown, ...args: unknown[]): string {
  return typeof str === "function" ? (str as (...a: unknown[]) => string)(...args) : String(str);
}

const EN: UiStrings = {
  toolLabel: "AI code detector",
  toolLede: "Paste code or drop a file. The analysis runs in this tab — nothing is uploaded.",
  toolFooterNote: "Free, no sign-up. Your code never leaves the browser.",

  inputLabel: "Code to check",
  inputAria: "Code to check: paste it or drop a file here",
  inputPlaceholder: "Paste Python, JavaScript, TypeScript or Java here, or drop a file…",
  dropHint: "Or drop a file anywhere in this box",
  lineCountLabel: (n: number) => `${n} line${n === 1 ? "" : "s"}`,
  wordCountLabel: (n: number) => `${n} word${n === 1 ? "" : "s"}`,

  btnChooseFile: "Choose file",
  fileAria: "Choose a code file to analyze",
  btnSample: "Try a sample",
  btnSampleLoaded: "Sample loaded",

  btnRun: "Analyze this code",
  btnWorking: "Analyzing…",
  btnRunAgain: "Analyze again",
  primaryHint: "Nothing leaves this tab.",
  primaryHintWait: "Add some code first.",

  progressLabel: "Analysis progress",
  statusIdle: "Paste code or choose a file to analyze.",
  statusReading: "Reading the file…",
  statusCounting: "Counting lines…",
  statusReady: "Ready to analyze.",

  moreOptions: "More options",
  langLabel: "Language",
  langAuto: "Detect automatically",
  langPython: "Python",
  langJava: "Java",
  langTypescript: "TypeScript",
  langJavascript: "JavaScript",
  langHint: "Auto-detect usually gets it right. Set it when a snippet mixes languages.",
  levelLabel: "Detection level",
  levelStandard: "Standard",
  levelStrict: "Strict",
  levelHint: "Standard flags the clear patterns. Strict also flags the subtle ones.",

  stageStripping: "Reading your code…",
  stageSignals: "Looking for AI patterns…",
  stageWeighing: "Weighing the evidence…",
  stageDone: "Finishing up…",

  verdict: "Verdict",
  verdicts: { likely: "Likely AI-written", mixed: "Mixed signals", human: "Looks human-written", inconclusive: "Inconclusive" },
  verdictAiHeadline: "These patterns point to AI-written code.",
  verdictUnknownHeadline: "Not enough pattern to call it either way.",
  badgeAi: "AI patterns likely",
  badgeInconclusive: "Inconclusive",
  badgeUnknown: "Not enough to judge",
  score: "Pattern score",
  ofTen: "of 10",
  signalsTitle: "Signals found",
  signalNone: "No flag — this code shows none of the patterns the tool looks for.",
  signalComment: "Comment patterns",
  lineN: (n: number) => `Line ${n}`,
  flaggedLines: (n: number) => `${n} lines flagged`,
  counterexampleHead: "Counterexample",
  signalRepeated: "Repeated structures",
  signalNaming: "Naming patterns",
  signalCommentDetail: "Comments that restate the code beneath them, or a comment density no working copy keeps.",
  signalRepeatedDetail: "Twin declarations whose bodies match almost token for token.",
  signalNamingDetail: "Identifiers that spell out their own task, and bodies that end far from where a reader would close them.",
  excerptHead: "Evidence on your lines",
  resultNote: "A verdict is a reading of patterns, not proof of who wrote the code. Use it as one signal.",
  feedbackInvite: "Did this result help you judge the file? Tell us what you were checking —",
  feedbackInviteLink: "send feedback",

  copyHeadline: "AI Code Detector — analysis report",
  copyNote: "A verdict is a reading of patterns, not proof of who wrote the code.",
  copyVerdict: "Verdict",
  copyScore: "Pattern score",
  copySignals: "Signals found",
  copyLines: "Lines",
  copyWords: "Words",
  copyLanguage: "Language",

  btnDownload: "Download report (.txt)",
  btnCopy: "Copy report",
  btnStartAgain: "Start again",
  copied: "Copied to clipboard.",

  exampleTitle: "No code at hand?",
  exampleBody: "Load a small sample file and see the verdict, the signals and the evidence together.",

  errEmpty: "Paste code to analyze — nothing to check yet.",
  errTooLarge: "That file is over 1 MB. Try a smaller one, or paste the part you want checked.",
  errFileRead: "That file could not be read as text. Try a plain source file.",
  errUnknown: "Something went wrong while analyzing. Your code is still here — try again.",
  errCopy: "The browser blocked the copy. Select the report and copy it manually.",
  errNotSupported: "This browser cannot run the analysis. Try a current version of Chrome, Firefox, Safari or Edge.",

  linesFlagged: (n: number) => `${n} line${n === 1 ? "" : "s"} flagged`,
  langDetected: (l: string) => `Detected language: ${l}`,

  /* chrome words */
  skipLink: "Skip to content",
  navMenu: "Menu",
  navOpen: "Open menu",
  navClose: "Close menu",
  footerTagline: "AI-written code, checked line by line in your browser.",
  footerRights: (year: number) => `© ${year} AI Code Detector`,
  footerLegal: "Legal",
  footerProduct: "Product",
  footerCompany: "Company",
  signIn: "Sign in",
  signOut: "Sign out",
  freePlan: "Free plan",
};

const ZH: UiStrings = {
  toolLabel: "AI 代码检测器",
  toolLede: "粘贴代码或拖入文件。分析在这个标签页里运行——不会上传。",
  toolFooterNote: "免费、无需注册。代码永不离开浏览器。",

  inputLabel: "待检测的代码",
  inputAria: "待检测的代码：粘贴或拖入文件",
  inputPlaceholder: "在此粘贴 Python、JavaScript、TypeScript 或 Java 代码，或拖入文件……",
  dropHint: "也可以把文件拖进这个框",
  lineCountLabel: (n: number) => `${n} 行`,
  wordCountLabel: (n: number) => `${n} 词`,

  btnChooseFile: "选择文件",
  fileAria: "选择要分析的代码文件",
  btnSample: "试用示例",
  btnSampleLoaded: "示例已载入",

  btnRun: "分析这段代码",
  btnWorking: "分析中…",
  btnRunAgain: "再分析一次",
  primaryHint: "代码不离开这个标签页。",
  primaryHintWait: "先放入一些代码。",

  progressLabel: "分析进度",
  statusIdle: "粘贴代码或选择文件即可分析。",
  statusReading: "正在读取文件…",
  statusCounting: "正在统计行数…",
  statusReady: "可以分析了。",

  moreOptions: "更多选项",
  langLabel: "语言",
  langAuto: "自动识别",
  langPython: "Python",
  langJava: "Java",
  langTypescript: "TypeScript",
  langJavascript: "JavaScript",
  langHint: "自动识别通常就够了。片段混用语言时可手动指定。",
  levelLabel: "检测强度",
  levelStandard: "标准",
  levelStrict: "严格",
  levelHint: "标准只标记明确模式；严格还会标记较隐蔽的模式。",

  stageStripping: "正在读取代码…",
  stageSignals: "正在查找 AI 模式…",
  stageWeighing: "正在权衡证据…",
  stageDone: "即将完成…",

  verdict: "结论",
  verdicts: { likely: "疑似 AI", mixed: "混合", human: "像人写的", inconclusive: "无法判断" },
  score: "模式得分",
  ofTen: "/ 10",
  signalsTitle: "发现的信号",
  signalNone: "无标记 —— 这段代码没有出现工具查找的模式。",
  excerptHead: "你的行上的证据",
  resultNote: "结论是对模式的读取，不是谁写了这段代码的证明。把它当作一个信号。",
  feedbackInvite: "这个结果帮你判断了吗？告诉我们你在检查什么——",
  feedbackInviteLink: "发送反馈",

  copyLines: "行数",
  copyWords: "词数",
  copyLanguage: "语言",

  btnDownload: "下载报告 (.txt)",
  btnCopy: "复制报告",
  btnStartAgain: "重新开始",
  copied: "已复制到剪贴板。",

  exampleTitle: "手边没有代码？",
  exampleBody: "载入一个小示例文件，一次看全结论、信号与证据。",

  errEmpty: "请粘贴代码再分析——目前没有可检查的内容。",
  errTooLarge: "文件超过 1 MB。换个小一点的文件，或粘贴你想检查的部分。",
  errFileRead: "该文件无法按文本读取。请尝试纯源码文件。",
  errUnknown: "分析时出现问题。你的代码还在——请重试。",
  errCopy: "浏览器阻止了复制。请选中报告手动复制。",
  errNotSupported: "当前浏览器无法运行分析。请使用较新版本的 Chrome、Firefox、Safari 或 Edge。",

  linesFlagged: (n: number) => `${n} 行被标记`,
  langDetected: (l: string) => `识别语言：${l}`,

  skipLink: "跳到正文",
  navMenu: "菜单",
  navOpen: "打开菜单",
  navClose: "关闭菜单",
  footerTagline: "AI 写的代码，逐行在你的浏览器里检查。",
  footerRights: (year: number) => `© ${year} AI Code Detector`,
  footerLegal: "法律",
  footerProduct: "产品",
  footerCompany: "关于",
  signIn: "登录",
  signOut: "退出登录",
  freePlan: "免费计划",
};

const BY_LANG: Record<string, UiStrings> = { zh: ZH, "zh-CN": ZH, "zh-hans": ZH };

export function uiStringsFor(language: string | undefined): UiStrings {
  if (!language) return EN;
  const key = language.toLowerCase();
  return BY_LANG[key] ?? (key.startsWith("zh") ? ZH : EN);
}
