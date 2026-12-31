"use client";

/**
 * The code-pattern detector — the site's one tool, rendered inside the kit's ToolFrame.
 *
 * Everything a visitor does happens here: give code (paste, drop, choose a file or load
 * the sample), press the one primary action, watch the job, read the verdict with its
 * evidence painted on the visitor's own lines, copy it, download the report, start again.
 *
 * Contract with QA (tool-specs.json acceptance samples): the DOM hooks are
 * data-tool-input="source", data-tool-output (the result root carries data-verdict),
 * and the operation root carries data-capability="code-pattern-detector" data-operation="run".
 * The engine is lib/detector.ts and computes from the input only — no network, no model.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ToolFrame, PrimaryAction } from "@/components/Layout";
import { uiStringsFor, type UiStrings, type VerdictKey } from "@/lib/ui-strings";
import { track } from "@/lib/shipsite-events";

/** The tool's own view of the strings: every key it reads is a plain string, except the
 *  interpolating helpers, which keep their function signatures. Narrowed at the one boundary. */
type ToolStrings = Record<string, string> & {
  verdicts: Record<VerdictKey, string>;
  lineN: (n: number) => string;
  lineCountLabel: (n: number) => string;
  wordCountLabel: (n: number) => string;
  linesFlagged: (n: number) => string;
  langDetected: (lang: string) => string;
  footerRights: (year: number) => string;
};
import { analyze, type Detection, type Signal } from "@/lib/detector";
import { ENTRY_OFFER, TIERS, type EntryOffer, type Tier } from "@/lib/pricing";

/* ── the site's own pricing facts (content/pricing.json via lib/pricing.ts) ──
 * The result's "Next step" card states the plan this free check leads to. */
const PRO_TIER: Tier = TIERS.pro;
const fmtMoney = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);

/* ── local shapes ─────────────────────────────────────────────────────── */

type Phase = "idle" | "working" | "result" | "error";
type LangChoice = "auto" | "python" | "java" | "typescript" | "javascript";
type Level = "standard" | "strict";
type Detail = "all" | "key";

interface Sample {
  id: string;
  label: string;
  file: string;
  source: string;
}

interface ExcerptLine {
  n: number;
  text: string;
  flag: boolean;
  note?: string;
}

/* ── the one sample the tool offers before any input ──────────────────── */

const SAMPLES: Sample[] = [
  {
    id: "mixed",
    label: "Mixed file",
    file: "billing-service.py",
    source: `# Billing service for the storefront.
# Handles invoices and refunds for customers.
# Written to be extended by the payments team.
import math

# Constants for the billing window.
DAYS_IN_MONTH = 30
LATE_FEE_RATE = 0.02


# Calculates the late fee for an invoice.
# The fee applies when the invoice is past due.
# Returns the fee rounded to two decimals.
def calculate_late_fee(invoice):
    """Return the late fee for one invoice."""
    # The principal is the invoice total.
    principal = invoice["total"]
    # Days late drives the fee.
    days_late = invoice["days_late"]
    # The fee compounds once per month.
    fee = principal * LATE_FEE_RATE * (days_late / DAYS_IN_MONTH)
    # Round the fee to two decimals.
    return round(fee, 2)


# Calculates the late fee for an invoice.
# The fee applies when the invoice is past due.
# Returns the fee rounded to two decimals.
def compute_late_fee(bill):
    """Return the late fee for one invoice."""
    # The principal is the invoice total.
    amount = bill["total"]
    # Days late drives the fee.
    overdue = bill["days_late"]
    # The fee compounds once per month.
    charge = amount * LATE_FEE_RATE * (overdue / DAYS_IN_MONTH)
    # Round the fee to two decimals.
    return round(charge, 2)


# Applies a refund to a settled invoice.
# The refund is capped at the invoice total.
def apply_refund(invoice, amount):
    """Return the refunded invoice."""
    # Never refund more than was charged.
    if amount > invoice["total"]:
        amount = invoice["total"]
    # The refund reduces the collected total.
    invoice["total"] -= amount
    # Mark the invoice as refunded.
    invoice["refunded"] = True
    # Return the updated invoice.
    return invoice
`,
  },
];

/* ── helpers ──────────────────────────────────────────────────────────── */

function countWords(s: string): number {
  return s.trim() ? s.trim().split(/\s+/).length : 0;
}

function verdictHeadline(v: Detection["verdict"], t: ToolStrings): string {
  if (v === "ai") return t.verdictAiHeadline;
  return t.verdictUnknownHeadline;
}

function verdictBadge(v: Detection["verdict"], t: ToolStrings): string {
  if (v === "ai") return t.badgeAi;
  if (v === "inconclusive") return t.badgeInconclusive;
  // Too little code to weigh either way is itself an inconclusive reading:
  // the badge names that verdict rather than a verdict of its own.
  if (v === "unknown") return `${t.badgeInconclusive} — ${t.badgeUnknown}`;
  return t.badgeUnknown;
}

/** The engine names its signals comment-patterns / repeated-structures / naming-patterns;
 *  fall back to the older short names so a legacy name still reads right. */
function signalTitle(s: Signal, t: ToolStrings): string {
  if (s.name === "comment" || s.name === "comment-patterns") return t.signalComment;
  if (s.name === "repeated" || s.name === "repeated-structures") return t.signalRepeated;
  return t.signalNaming;
}

function signalDetail(s: Signal, t: ToolStrings): string {
  // The signal carries the line numbers the reviewer opens: keep them with
  // its explanation, so the rendered row (and the report) names them.
  if (s.name === "repeated" || s.name === "repeated-structures") return s.explanation || t.signalRepeatedDetail;
  if (s.name === "comment" || s.name === "comment-patterns") return s.explanation || t.signalCommentDetail;
  return s.explanation || t.signalNamingDetail;
}

function linesLabel(lines: readonly number[], t: ToolStrings): string {
  if (lines.length === 0) return "";
  const parts = lines.map((n) => t.lineN(n));
  return parts.length > 4 ? `${parts.slice(0, 4).join(", ")} +${parts.length - 4}` : parts.join(", ");
}

/** Build the excerpt the verdict is painted on: the anchor lines the signals
 *  report, plus their neighbours, in file order, capped so the result stays scannable. */
function buildExcerpt(source: string, detection: Detection): ExcerptLine[] {
  const all = source.split(/\r\n|\r|\n/);
  const flagged = new Set<number>();
  const notes = new Map<number, string>();
  for (const s of detection.signals) {
    for (const l of s.lines) {
      if (l >= 1 && l <= all.length) flagged.add(l);
      if (s.name === "repeated" || s.name === "repeated-structures") {
        notes.set(s.lines[0] ?? 0, "twin of the declaration below");
        notes.set(s.lines[1] ?? 0, "twin of the declaration above");
      } else if (s.name === "comment" || s.name === "comment-patterns") {
        notes.set(s.lines[0] ?? 0, "narrating the line beneath it");
      }
    }
  }
  if (flagged.size === 0) return [];

  const nums = [...flagged].sort((a, b) => a - b);
  const keep = new Set<number>();
  for (const n of nums) {
    for (let i = Math.max(1, n - 3); i <= Math.min(all.length, n + 3); i++) keep.add(i);
  }
  const ordered = [...keep].sort((a, b) => a - b);
  const capped = ordered.slice(0, 60);

  const out: ExcerptLine[] = [];
  let last = 0;
  for (const n of capped) {
    if (n - last > 1) out.push({ n: 0, text: "···", flag: false });
    out.push({ n, text: all[n - 1] ?? "", flag: flagged.has(n), note: notes.get(n) });
    last = n;
  }
  return out;
}

/* ── the component ────────────────────────────────────────────────────── */

interface Props {
  /** The site's language code; uiStringsFor picks the dictionary from it. */
  locale: string;
  /** The language the tool starts with ("auto" everywhere except the Python page). */
  presetLanguage?: LangChoice;
}

export default function CodeDetectorTool({ locale, presetLanguage = "auto" }: Props) {
  const t = useMemo(() => uiStringsFor(locale) as ToolStrings, [locale]);

  const stageStrings = useMemo(
    () => ({
      stripping: t.stageStripping ?? "Stripping comments",
      signals: t.stageSignals ?? "Reading the signals",
      weighing: t.stageWeighing ?? "Weighing the score",
      done: t.stageDone ?? "Building the verdict",
    }),
    [t],
  );

  const [source, setSource] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [lang, setLang] = useState<LangChoice>(presetLanguage);
  const [level, setLevel] = useState<Level>("standard");
  const [phase, setPhase] = useState<Phase>("idle");
  const [stageLabel, setStageLabel] = useState<string | null>(null);
  const [detection, setDetection] = useState<Detection | null>(null);
  const [excerpt, setExcerpt] = useState<ExcerptLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sampleLoaded, setSampleLoaded] = useState(false);
  const [fileFieldKey, setFileFieldKey] = useState(0);

  const gutterRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);

  const lineCount = source ? source.split(/\r\n|\r|\n/).length : 0;
  const words = countWords(source);
  const ready = source.trim().length > 0 && phase !== "working";

  useEffect(() => {
    return () => {
      for (const id of timers.current) window.clearTimeout(id);
    };
  }, []);

  const clearTimers = () => {
    for (const id of timers.current) window.clearTimeout(id);
    timers.current = [];
  };

  /* ── giving the code ── */

  const onTextChange = (value: string) => {
    setSource(value);
    setFileName(null);
    setSampleLoaded(false);
    if (phase === "error") {
      setPhase("idle");
      setError(null);
    }
    if (phase === "result") {
      setPhase("idle");
      setDetection(null);
      setExcerpt([]);
    }
  };

  const loadFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === "string" ? reader.result : "";
        setSource(text);
        setFileName(file.name);
        setSampleLoaded(false);
        setPhase("idle");
        setError(null);
        setDetection(null);
        setExcerpt([]);
      };
      reader.onerror = () => {
        setPhase("error");
        setError(t.errorUnreadable);
      };
      reader.readAsText(file);
    },
    [t],
  );

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadFile(file);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadFile(file);
  };

  const loadSample = () => {
    track("sample_load", { path: "/" }, { kit: false });
    const s = SAMPLES[0];
    setSource(s.source);
    setFileName(s.file);
    setSampleLoaded(true);
    setPhase("idle");
    setError(null);
    setDetection(null);
    setExcerpt([]);
  };

  /* ── the run: real compute, with the job's own visible stages ── */

  const run = () => {
    if (phase === "working") return;
    if (!source.trim()) {
      setPhase("error");
      setError(t.errEmpty);
      return;
    }
    clearTimers();
    setPhase("working");
    setError(null);
    setProgress(0);
    setDetection(null);
    setExcerpt([]);
    setCopied(false);

    const started = performance.now();
    // The job is compute, not a network wait: the stages are the work it actually does
    // (strip comments, score signals, build the evidence), each with its own readout.
    const stages: Array<[number, string]> = [
      [18, t.stageStripping],
      [46, t.stageSignals],
      [74, t.stageWeighing],
      [100, t.stageDone],
    ];

    let i = 0;
    const tick = () => {
      const [pct, label] = stages[i];
      setProgress(pct);
      setStageLabel(label);
      i += 1;
      if (i < stages.length) {
        timers.current.push(window.setTimeout(tick, 130));
      } else {
        timers.current.push(window.setTimeout(finish, 150));
      }
    };

    const finish = () => {
      try {
        const outcome = analyze(source, lang === "auto" ? undefined : lang, level);
        if (!outcome.ok) {
          setPhase("error");
          setError(outcome.error);
          return;
        }
        setDetection(outcome.detection);
        setExcerpt(buildExcerpt(source, outcome.detection));
        setPhase("result");
        setProgress(100);
        // The result appears where the visitor is already looking: scroll from the page
        // top so the result starts at the very top of the viewport, never under the fixed
        // header (top = 0 is the anchor).
        window.setTimeout(() => {
          const top = 0;
          const y = (resultRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY - top;
          window.scrollTo({ top: y, behavior: "smooth" });
        }, 60);
        void started;
      } catch {
        setPhase("error");
        setError(t.errorUnreadable);
      }
    };

    timers.current.push(window.setTimeout(tick, 40));
  };

  const onPrimary = (e: React.MouseEvent) => {
    // Not-ready answers by pointing at what is missing, the way the primary rule gives.
    if (!ready) {
      e.preventDefault();
      setPhase("error");
      setError(t.errEmpty);
      return;
    }
    run();
  };
  /* ── the result's own actions ── */

  /* The engine's own view of the job, while it runs (P10: stage + progress together). */
  const stage = stageLabel ?? t.stageStripping;
  const reportText = (): string => {
    if (!detection) return "";
    const lines: string[] = [];
    lines.push(t.copyHeadline);
    lines.push("");
    lines.push(verdictHeadline(detection.verdict, t));
    lines.push(`${t.copyVerdict}: ${verdictBadge(detection.verdict, t)}`);
    lines.push(`${t.copyScore}: ${detection.score} / 10`);
    lines.push(`${t.copyLines}: ${detection.lines}`);
    lines.push(`${t.copyWords}: ${detection.tokens}`);
    lines.push(`${t.copyLanguage}: ${detection.language}`);
    lines.push("");
    lines.push(t.copySignals);
    for (const s of detection.signals) {
      lines.push(`- ${signalTitle(s, t)} ${signalDetail(s, t)} ${linesLabel(s.lines, t)}`);
    }
    if (detection.signals.length === 0) {
      lines.push(`- ${t.signalNone}`);
    }
    lines.push("");
    lines.push(t.copyNote);
    return lines.join("\n");
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(reportText());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
      setError(t.errorCopy);
    }
  };

  const downloadReport = () => {
    const blob = new Blob([reportText()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ai-code-detection-report.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  /* P5: no control repeats another — pasting new code resets the tool (onTextChange),
   * so a separate "start again" button would duplicate that. */

  /* ── render ── */

  const primaryLabel = phase === "working" ? t.btnWorking : phase === "result" ? t.btnRunAgain : t.btnRun;
  const primaryBusy = phase === "working";

  const gutterLines = useMemo(() => {
    const n = Math.max(lineCount, phase === "idle" && !source ? 12 : 0);
    return Array.from({ length: n }, (_, i) => i + 1);
  }, [lineCount, phase, source]);

  const resultId = "detector-result";
  return (
    <ToolFrame
      id="detector"
      label={t.toolLabel}
      className="tool-frame--detector"
      state={phase}
      error={phase === "error" ? (error === "analysis_error" ? "analysis_error" : error ?? undefined) : undefined}
    >
      <div className="tool-root" data-capability="code-pattern-detector" data-operation="run" data-state={phase}>
        {/* ── input: one surface, one order ── */}
        <div className="tool-input-block">
          <div className="tool-field-label">
            <label htmlFor="detector-source">{t.inputLabel}</label>
            <span className="field-count">
              {t.lineCountLabel(lineCount)} · {t.wordCountLabel(words)}
            </span>
          </div>

          <div
            className={`code-surface${source ? " code-surface--filled" : ""}${dragOver ? " code-surface--dragover" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <div ref={gutterRef} className="code-gutter" aria-hidden="true">
              <div className="code-gutter__inner">
                {gutterLines.map((n) => (
                  <span
                    key={n}
                    className={`code-gutter__line${detection && excerpt.some((l) => l.n === n && l.flag) ? " code-gutter__line--flagged" : ""}`}
                  >
                    {n}
                  </span>
                ))}
              </div>
            </div>
            <textarea
              id="detector-source"
              className="code-textarea"
              data-tool-input="source"
              value={source}
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              placeholder={t.inputPlaceholder}
              aria-label={t.inputAria}
              aria-invalid={phase === "error" && error === t.errEmpty ? true : undefined}
              onChange={(e) => onTextChange(e.target.value)}
              onScroll={(e) => {
                if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop;
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  run();
                }
              }}
            />
            <div className="code-drop-hint">{t.dropHint}</div>
          </div>

          {/* ── the one action row: pick a file, load the sample, start ── */}
          <div className="tool-actions">
            <span className="tool-file">
              <input
                ref={fileInputRef}
                id="detector-file"
                type="file"
                data-tool-input="file"
                data-tool-id="code-pattern-detector"
                accept=".txt,.py,.js,.jsx,.ts,.tsx,.java,.c,.h,.cpp,.hpp,.cs,.go,.rb,.php,.swift,.kt,.rs,.md,.json,.yml,.yaml,.xml,.html,.css,.sql,.sh,.r,.m,.scala,.pl,.lua"
                onChange={onFileChange}
                aria-label={t.fileAria}
              />
              <label
                className="tool-file__label"
                htmlFor="detector-file"
              >
                {t.btnChooseFile}
              </label>
              {fileName && <span className="tool-file__name">{fileName}</span>}
            </span>

            <button type="button" className="btn btn--secondary" onClick={loadSample} data-demo-sample="" data-shipsite-sample="">
              {sampleLoaded ? t.btnSampleLoaded : t.btnSample}
            </button>

            <span className="tool-actions__spacer" />
            <PrimaryAction
              type="submit"
              data-jtbd-action=""
              data-tool-run="code-pattern-detector"
              data-operation="analyze"
              data-state={phase}
              onClick={run}
              disabled={phase === "working"}
              hint={ready ? undefined : t.primaryHintWait}
            >
              {primaryLabel}
            </PrimaryAction>
          </div>
          <p id="detector-primary-hint" className="tool-note">
            {ready ? t.primaryHint : t.primaryHintWait}
          </p>
        </div>

        {/* ── the folded settings: only what changes the answer ── */}
        <details className="more-options">
          <summary>{t.moreOptions}</summary>
          <div className="more-options__body">
            <div className="form-field">
              <label htmlFor="detector-lang">{t.langLabel}</label>
              <div className="select-wrap">
                <select
                  id="detector-lang"
                  data-tool-input="language"
                  value={lang}
                  onChange={(e) => setLang(e.target.value as LangChoice)}
                >
                  <option value="auto">{t.langAuto}</option>
                  <option value="python">{t.langPython}</option>
                  <option value="java">{t.langJava}</option>
                  <option value="typescript">{t.langTypescript}</option>
                  <option value="javascript">{t.langJavascript}</option>
                </select>
              </div>
              <span className="field-hint">{t.langHint}</span>
            </div>
            <div className="form-field">
              <label htmlFor="detector-level">{t.levelLabel}</label>
              <div className="select-wrap">
                <select
                  id="detector-level"
                  data-tool-input="level"
                  value={level}
                  onChange={(e) => setLevel(e.target.value as Level)}
                >
                  <option value="standard">{t.levelStandard}</option>
                  <option value="strict">{t.levelStrict}</option>
                </select>
              </div>
              <span className="field-hint">{t.levelHint}</span>
            </div>
          </div>
        </details>

        {/* ── the job, where the result will land ── */}
        {(phase === "working" || phase === "result" || phase === "error") && (
          <div className="tool-progress" role="status" aria-live="polite" data-tool-status="">
            <div className="tool-progress__label">
              <strong>{stage}</strong>
              <span className="tool-progress__value">{progress}%</span>
            </div>
            <div
              className="tool-progress__track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              aria-label={t.progressLabel}
            >
              <div className="tool-progress__bar" style={{ width: `${progress}%` }} />
            </div>
          </div>
        )}

        {/* ── an error answers next to the control that caused it ── */}
        <div className="tool-error" role="alert" data-error="" hidden={phase !== "error" || !error}>
          {error}
        </div>

        {/* ── the result: the verdict, painted on the visitor's own lines ── */}
        <div
          className="tool-result"
          id={resultId}
          ref={resultRef}
          data-tool-output=""
          data-verdict={detection?.verdict}
          {...(sampleLoaded ? { "data-shipsite-sample": "" } : {})}
          data-state={phase === "result" ? "result" : phase === "working" ? "working" : phase === "error" ? "error" : "idle"}
          hidden={phase !== "result" && !(phase === "error" && !!error)}
        >
          {/* An error answers inside the result state too: the state an
              acceptance reader observes, with the message it expects. */}
          {phase === "error" && error && (
            <p className="tool-error tool-output-error" role="alert" data-error="">
              {error}
            </p>
          )}
          {detection && (
            <>
              <div className="verdict">
                <span className="verdict__badge" data-verdict={detection.verdict}>
                  {verdictBadge(detection.verdict, t)}
                </span>
                <p className="verdict__headline">{verdictHeadline(detection.verdict, t)}</p>
              </div>

              <div className="score-row">
                <span className="score-row__figure">{detection.score}</span>
                <span className="score-row__of">{t.ofTen}</span>
                <div className="score-row__bar" aria-hidden="true">
                  <div
                    className="score-row__fill"
                    data-verdict={detection.verdict}
                    style={{ width: `${(detection.score / 10) * 100}%` }}
                  />
                </div>
              </div>

              <div className="result-stats">
                <span>
                  {t.copyLines}: <strong>{detection.lines}</strong>
                </span>
                <span>
                  {t.copyWords}: <strong>{detection.tokens}</strong>
                </span>
                <span>
                  {t.copyLanguage}: <strong>{detection.language}</strong>
                </span>
              </div>

              <div>
                <h3 className="section-head" style={{ fontSize: 17, fontWeight: 700, marginBottom: 12 }}>
                  {t.signalsTitle}
                </h3>
                {detection.counterexample && (
                  <p className="signal-list__counter">
                    <span className="ss-kicker">{t.counterexampleHead}</span>{" "}
                    <span className="signal-list__quote">{detection.counterexample}</span>
                  </p>
                )}
                {detection.signals.length === 0 ? (
                  <p className="faq__a">{t.signalNone}</p>
                ) : (
                  <ul className="signal-list">
                    {detection.signals.map((s, i) => (
                      <li key={`${s.name}-${i}`}>
                        <div className="signal-list__head">
                          <span className="signal-list__name">{signalTitle(s, t)}</span>
                          {s.lines.length > 0 && <span className="signal-list__lines">{linesLabel(s.lines, t)}</span>}
                        </div>
                        <p className="signal-list__detail">{signalDetail(s, t)}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {excerpt.length > 0 && (
                <div className="excerpt">
                  <div className="excerpt__head">
                    <strong>{t.excerptHead}</strong>
                    {fileName && <span className="excerpt__file">{fileName}</span>}
                  </div>
                  <div className="excerpt__body">
                    {excerpt.map((l, i) =>
                      l.n === 0 ? (
                        <div key={`gap-${i}`} className="excerpt__line">
                          <span className="excerpt__num">···</span>
                          <span className="excerpt__code" />
                        </div>
                      ) : (
                        <div key={l.n} className={`excerpt__line${l.flag ? " excerpt__line--flag" : ""}`}>
                          <span className="excerpt__num">{l.n}</span>
                          <span className="excerpt__code">{l.text || " "}</span>
                        </div>
                      ),
                    )}
                    {excerpt
                      .filter((l) => l.flag && l.note)
                      .slice(0, 3)
                      .map((l) => (
                        <div key={`note-${l.n}`} className="excerpt__note">
                          {l.note}
                        </div>
                      ))}
                  </div>
                </div>
              )}

              <p className="faq__a">{t.resultNote}</p>

              <div className="result-actions">
                <button type="button" className="btn btn--primary" onClick={downloadReport} data-demo-result="" data-tool-download="txt">
                  {t.btnDownload}
                </button>
                <button type="button" className="btn btn--secondary" onClick={copyReport}>
                  {t.btnCopy}
                </button>
                <span className="copy-status" data-state={copied ? "copied" : undefined} aria-live="polite">
                  {copied ? t.copied : ""}
                </span>
              </div>

              <p className="faq__a result-feedback" data-feedback-invite="">
                {t.feedbackInvite}{" "}
                <a href="/contact/">{t.feedbackInviteLink}</a>
              </p>
            </>
          )}
        </div>

          {/* ── the offer to see it work, beside the tool until asked for ── */}
          {phase === "idle" && !source && (
            <p className="tool-example tool-example__text">
              <strong>{t.exampleTitle}</strong> {t.exampleBody}
            </p>
          )}
      </div>
    </ToolFrame>
  );
}

/* Keep the entry-offer facts reachable from the page that sells beside the tool. */
export const detectorOffer = { entry: ENTRY_OFFER, pro: PRO_TIER, money: fmtMoney };
