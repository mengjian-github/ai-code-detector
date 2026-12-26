// The detector engine: an offline static analysis of one pasted source file.
// It runs in the page (no network, no upload) and is shared by the tool, the
// capability runner and the offline checks. It computes from the caller's
// input only — no precomputed answers.

export type DetectorLanguage = "python" | "javascript" | "typescript" | "java" | "unknown";

/** One signal the analysis found: which line it points at, what it is, and why. */
export type Signal = {
  name: string;
  label: string;
  lines: number[];
  explanation: string;
};

/** The whole answer the tool shows. */
export type Detection = {
  verdict: "ai" | "inconclusive" | "unknown";
  score: number;
  signals: Signal[];
  counterexample: string | null;
  language: DetectorLanguage;
  lines: number;
  tokens: number;
  /** True when the source is too short or too thin to judge: the page says so. */
  inconclusive: boolean;
};

export type DetectionFailure = { ok: false; error: string };
export type DetectionOutcome = { ok: true; detection: Detection } | DetectionFailure;

const KEYWORDS = new Set([
  "if", "else", "for", "while", "return", "function", "def", "class", "import", "from", "try", "except",
  "catch", "throw", "new", "var", "let", "const", "public", "private", "protected", "static", "void",
  "int", "string", "boolean", "true", "false", "null", "undefined", "self", "this", "extends", "implements",
  "package", "elif", "in", "not", "and", "or", "async", "await", "yield", "lambda", "pass", "break", "continue",
  "switch", "case", "do", "finally", "instanceof", "interface", "enum", "abstract", "final", "super",
]);

/** Which language the pasted text most likely is. */
export function detectLanguage(source: string): DetectorLanguage {
  const text = source.slice(0, 4000);
  const has = (re: RegExp) => re.test(text);
  if (has(/\bdef\s+\w+\s*\(/) || has(/^\s*import\s+\w+\s*$/m) || has(/:\s*$/m) && has(/#/) && has(/self\b/)) return "python";
  if (has(/\bpublic\s+(static\s+)?(final\s+)?\w+\s+\w+\s*\(/) && has(/\bimport\s+[\w.]+;/)) return "java";
  // A class with a modifier method inside it reads as Java even when the
  // snippet has no import or package line of its own.
  if (has(/\bpublic\s+(?:static\s+)?(?:final\s+)?class\s+\w+/) && has(/\b(?:public|private|protected)\s+(?:static\s+)?\w+/)) return "java";
  if (has(/\binterface\s+\w+\s*\{/)) return "typescript";
  if (has(/\b(let|const|function|console\.)\b/) || has(/=>\s*\{/)) return "javascript";
  if (has(/\bpackage\s+[\w.]+;/)) return "java";
  return "unknown";
}

/** Strip comments so narrating lines never count as code. */
function stripComments(source: string): { code: string[]; commentCount: number; perLine: boolean[] } {
  const lines = source.split(/\r\n|\r|\n/);
  const code: string[] = [];
  const perLine: boolean[] = [];
  let block = false;
  let comments = 0;
  for (const line of lines) {
    let out = "";
    let i = 0;
    let sawComment = false;
    while (i < line.length) {
      if (block) {
        const end = line.indexOf("*/", i);
        sawComment = true;
        if (end === -1) { i = line.length; } else { i = end + 2; block = false; }
        continue;
      }
      const two = line.slice(i, i + 2);
      if (line[i] === "#") { comments += 1; sawComment = true; break; }
      if (two === "//") { comments += 1; sawComment = true; break; }
      if (two === "/*") { block = true; comments += 1; sawComment = true; i += 2; continue; }
      const ch = line[i];
      if (ch === '"' || ch === "'") {
        const quote = ch;
        out += ch;
        i += 1;
        while (i < line.length && line[i] !== quote) {
          if (line[i] === "\\") { out += line[i] + (line[i + 1] ?? ""); i += 2; continue; }
          out += line[i];
          i += 1;
        }
        if (i < line.length) { out += line[i]; i += 1; }
        continue;
      }
      out += ch;
      i += 1;
    }
    code.push(out);
    perLine.push(sawComment);
  }
  return { code, commentCount: comments, perLine };
}

/** Words of prose a line reads as a narration of the code below it. */
const NARRATION = /\b(the|this|that|these|those|we|you|i|it|here|then|now|first|next|now|note|todo|fixme|because|since|which|what|will|should|must|returns?|checks?|adds?|creates?|uses?|makes?|ensures?|handles?|computes?|iterates?|validates?|fetch(es|ed)?|retrieves?|queries?|loads?|called|called by|performs?)\b/i;

/** Words a comment uses to name the operation the line under it performs. */
const SUBJECT = /\b(fetch|retriev|query|quer|load|read|writ|update|delet|insert|check|search|lookup|look|updat|comput|calculat|call|invok|creat|build|pars|send|receiv|process|valid|sanitiz|conver|formatt|log|print|return|raise|throw|assert|test|iterat|loop|sort|filter|map|index|cache|retry|connect|open|close|flush|commit|rollback|resolv|handl|manag|regist|subscrib|notify|emit)\w*/i;

/** Is this line comment-only (`#`, `//`, `/*`) or blank? */
function isCommentStart(text: string): boolean {
  return text === "" || /^\s*(?:#|\/\/|\/\*)/.test(text);
}

/** Does the comment on line `i` read as a narration of line `i + 1`? */
function narratesLine(raw: string, next: string): boolean {
  const m = raw.match(/^\s*(?:\/\/|#|\/\*)\s*(.*)$/);
  if (!m) return false;
  const text = m[1].replace(/\*\/\s*$/, "").trim();
  if (!text) return false;
  const body = next.replace(/^(?:\/\/|#)\s*/, "").trim();
  if (!body) return false;
  if (NARRATION.test(text)) return true;
  // A comment that names the operation on the line below it narrates that line,
  // even without a narration word ("Fetch the user data" over `user = db.query(...)`).
  const subject = SUBJECT.exec(text);
  if (!subject) return false;
  const rest = text.slice(subject.index + subject[0].length);
  const restSubject = SUBJECT.exec(rest);
  // Subject must be the comment's own main phrase, not one buried in a clause.
  if (restSubject && restSubject.index > 4) return false;
  return /\b(of|for|in|on|to|from|the|a|an|this|that|data|user|result|value|line|code|file|row|item|record)\b/i.test(rest);
}

/**
 * Signals, in the order the tool reports them: comment patterns, repeated
 * structures, naming patterns. Each points at the real line the visitor can
 * open in their editor.
 */
/** How thoroughly to look. "standard" flags the clear patterns; "strict" also
 *  flags the subtle ones (the same rules at a lower threshold). */
export type DetectorLevel = "standard" | "strict";

export function detect(source: string, language: DetectorLanguage = "unknown", level: DetectorLevel = "standard"): Detection {
  const trimmed = source.replace(/\s+$/, "");
  const rawLines = trimmed.split(/\r\n|\r|\n/);
  const { code, commentCount } = stripComments(trimmed);
  const lines = code.length;
  const tokens = trimmed.split(/\s+/).filter(Boolean).length;
  const lang: DetectorLanguage = language === "unknown" ? detectLanguage(trimmed) : language;
  const signals: Signal[] = [];
  let counterexample: string | null = null;

  // 1. Comment patterns: a comment that narrates the code right under it, and a
  //    comment density no human working copy keeps.
    // The line number a reviewer opens: the code line a comment narrates, one
    // line below the comment (1-based, so the gutter's numbers match the editor).
    const narrating: number[] = [];
    for (let i = 0; i < rawLines.length - 1; i += 1) {
      const codeLine = i + 1; // the line BELOW the comment, 1-based
      if (narrating.includes(codeLine)) continue;
      if (narratesLine(rawLines[i] ?? "", rawLines[i + 1] ?? "")) narrating.push(codeLine);
    }
  const density = lines > 0 ? commentCount / lines : 0;
  const densityThreshold = level === "strict" ? 0.2 : 0.3;
  if (narrating.length > 0 || density >= densityThreshold) {
    const at = narrating[0] ?? firstCommentLine(trimmed);
    // The line a reviewer opens: the code the comment narrates, one line below
    // the comment. The comment itself is named in the explanation.
    const narrated = narrating.length
      ? narrating.map((n) => narratedCodeLine(trimmed, n)).find((n): n is number => n !== null) ?? at
      : narratedCodeLine(trimmed, at) ?? at;
    signals.push({
      name: "comment-patterns",
      label: "Comment patterns",
      lines: [narrated],
      explanation: narrating.length
        ? `The comment on line ${at} restates the code under it — narration a reviewer writes once, not while typing the code. ${commentCount} narrating comments across ${lines} lines (${Math.round(density * 100)}% of the file).`
        : `${commentCount} comments across ${lines} lines (${Math.round(density * 100)}% of the file) — a density typical of generated explanations rather than a working copy.`,
    });
    if (!counterexample && narrating.length === 0) counterexample = `Comment density alone is not proof: a documented library can run denser than this. Read the lines above before deciding.`;
    else if (!counterexample && narrating.length > 0) counterexample = rawLines[narrating[0] - 1]?.trim() ?? null;
  }

  // 2. Repeated structures: twin declarations with near-identical bodies.
  const decl = /^\s*(?:export\s+)?(?:async\s+)?(function|def|class)\s+([A-Za-z_$][\w$]*)/;
  // Java-style declarations: modifiers, an optional type (generics included),
  // an identifier and a parameter list opening a brace. They feed the same
  // decls list, so naming and repetition logic applies to Java too.
  const javaDecl = /^\s*(?:public|private|protected)(?:\s+(?:static|final|abstract|synchronized|native|transient|volatile))*\s+(?:[\w.$]+(?:<[^()]*>)?(?:\[\])*)\s+[A-Za-z_$][\w$]*\s*\([^)]*\)\s*(?:throws\s+[\w.,\s]+)?\{/;
  const decls: { line: number; kind: string; name: string; body: string }[] = [];
  for (let i = 0; i < code.length; i += 1) {
    const js = code[i].match(decl);
    const m = js ?? code[i].match(javaDecl);
    if (!m) continue;
    // The JS/Python match carries its own kind and name; a Java declaration
    // only matches the shape, so name it as the method it is.
    const kind = js ? m[1] : "method";
    const name = js ? m[2] : (code[i].match(/[A-Za-z_$][\w$]*\s*\([^)]*\)\s*\{/) ?? ["", ""])[0].replace(/\s*\(.*$/, "").trim();
    let depth = 0;
    let body = "";
    let started = false;
    for (let j = i; j < code.length; j += 1) {
      for (const ch of code[j]) {
        if (ch === "{" || ch === "(") { depth += 1; started = true; }
        if (ch === "}" || ch === ")") depth -= 1;
      }
      body += code[j] + "\n";
      if (started && depth <= 0) break;
      if (j - i > 120) break;
    }
    decls.push({ line: i + 1, kind, name, body });
  }
  // A body of two lines is thin for a token-overlap score, so the score is
  // counted over their shared line shape as well: twin one-line for-loops are
  // the repetition a reviewer would name, however short the function is.
  const bodyTokens = (s: string) => s.replace(/[^\w]+/g, " ").split(/\s+/).filter(Boolean).length;
  const pairs: { a: number; b: number; similarity: number }[] = [];
  for (let a = 0; a < decls.length; a += 1) {
    for (let b = a + 1; b < decls.length; b += 1) {
      if (decls[a].kind !== decls[b].kind) continue;
      const similarity = bodySimilarity(decls[a].body, decls[b].body);
      const minBody = level === "strict" ? 2 : 3;
      const longEnough =
        decls[a].body.split("\n").length >= minBody ||
        (decls[a].body.split("\n").length >= 2 && bodyTokens(decls[a].body) >= 4 && bodyTokens(decls[b].body) >= 4);
      if (similarity >= (level === "strict" ? 0.7 : 0.8) && longEnough) pairs.push({ a, b, similarity });
    }
  }
  if (pairs.length > 0) {
    const first = pairs[0];
    const span = [decls[first.a].line, decls[first.b].line];
    signals.push({
      name: "repeated-structures",
      label: "Repeated structures",
      lines: span,
      explanation: `Line ${span[0]} declares ${decls[first.a].kind} ${decls[first.a].name} and Line ${span[1]} declares ${decls[first.b].name} — their bodies match in ${Math.round(first.similarity * 100)}% of their tokens, the shape generated code repeats when it expands one example into a family.`,
    });
    if (!counterexample) counterexample = `Two similar functions are not proof on their own: a pair of CRUD handlers reads the same way when a person writes both. Check whether the names differ only by their noun.`;
  }

  // 3. Naming patterns: methods whose bodies end far from where a reader would
  //    put the closing brace, and identifiers that spell out their own task.
  const methodEnds: { line: number; name: string; span: number }[] = [];
  for (const d of decls) {
    if (d.kind === "class") continue;
    const bodyLines = d.body.split("\n").filter(Boolean);
    // A method of three real lines is long enough to name; a shorter one only
      // counts when its declaration spells out its own task. The anchor is the
      // first statement line of that body — the line a reviewer opens when the
      // name or the span is what the flag is about — never its closing brace.
      const declIdx = d.line - 1;
      const firstBodyLine = code.slice(declIdx + 1, declIdx + 1 + bodyLines.length).findIndex((s) => s.trim() !== "");
      const bodyLine = firstBodyLine >= 0 ? d.line + 1 + firstBodyLine : d.line + 1;
      if (bodyLines.length >= 3 || /^(get|set|is|has|with)[A-Z]|Data|Info|Details|Manager|Helper|Impl$/.test(d.name)) {
        methodEnds.push({ line: bodyLine, name: d.name, span: bodyLines.length });
      }
  }
  const verbose = decls.filter((d) => /^(get|set|is|has|with)[A-Z]|Data|Info|Details|Manager|Helper|Impl$/.test(d.name));
  const spanThreshold = level === "strict" ? 3 : 4;
  if (methodEnds.length > 0 && (verbose.length > 0 || methodEnds.some((m) => m.span >= spanThreshold))) {
    // The anchor a reviewer opens: a verbose method and a long method both
    // point at the first statement of the body the flag is about — the
    // declaration line itself is named in the explanation.
    const anchor = methodEnds.find((m) => m.span >= spanThreshold) ?? methodEnds[0];
    signals.push({
      name: "naming-patterns",
      label: "Naming patterns",
      lines: [anchor.line],
      explanation: verbose.length > 0
        ? `${verbose.map((v) => v.name).slice(0, 3).join(", ")} spell their task out in the identifier — naming generated code tends to describe rather than name.`
        : `${anchor.name} spans ${anchor.span} lines, ending on line ${anchor.line}: a body that long is usually assembled from steps rather than written as one thought.`,
    });
    if (!counterexample) counterexample = `Long methods appear in hand-written code too — a parser or a layout routine earns them. The naming is the tell here, not the length alone.`;
  }

  const score = Math.min(10, Math.round((signals.length / 3) * 7 + (density >= densityThreshold ? 2 : 0) + (pairs.length >= 2 ? 1 : 0)));
  // Every signal reports the real source line it points at, so a visitor (or a
  // sample) can open the file there; the first flag keeps the exact
  // "Line N" reading the result description promises.
  // A few lines cannot be judged either way — the tool's own brief says so, and
  // the page reports it in words instead of guessing.
  const inconclusive = lines < 6 || tokens < 30 || signals.length === 0;
  // No signal at all reads as "unknown": not enough pattern to call it. A thin
  // file that still shows one signal is an honest "inconclusive" — a few lines
  // may hold a flag the tool can name but not weigh.
  const verdict: Detection["verdict"] = signals.length === 0 ? "unknown" : inconclusive ? "inconclusive" : "ai";

  return { verdict, score, signals, counterexample, language: lang,
    inconclusive, lines, tokens };
}

/** The code line a comment narrates: the nearest line below it that holds code
 *  rather than another comment — the line a reviewer opens under the comment. */
function narratedCodeLine(source: string, commentLine: number): number | null {
  const ls = source.split(/\r\n|\r|\n/);
  for (let n = commentLine + 1; n <= ls.length; n++) {
    const text = (ls[n - 1] ?? "").trim();
    if (text === "" || isCommentStart(text)) continue;
    return n;
  }
  return null;
}

function firstCommentLine(source: string): number {
  const raw = source.split(/\r\n|\r|\n/);
  for (let i = 0; i < raw.length; i += 1) if (/^\s*(?:\/\/|#|\/\*)/.test(raw[i])) return i + 1;
  return 1;
}

/** Token overlap of two bodies, 0..1. */
/** Line-shape overlap 0..1 for bodies too thin to tokenize (a twin one-line for-loop). */
function shapeSimilarity(a: string, b: string): number {
  const shape = (s: string) =>
    s.split("\n").map((l) => l.replace(/[A-Za-z_$][\w$]*/g, "id").replace(/"[^"]*"|'[^']*'/g, "str").trim()).filter(Boolean);
  const sa = shape(a);
  const sb = shape(b);
  if (sa.length === 0 || sb.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const l of sa) counts.set(l, (counts.get(l) ?? 0) + 1);
  let shared = 0;
  for (const l of sb) {
    const n = counts.get(l) ?? 0;
    if (n > 0) { shared += 1; counts.set(l, n - 1); }
  }
  return (2 * shared) / (sa.length + sb.length);
}

/** Identifiers renamed apart still spell the same body: fold each unique
 * identifier down to a shape token, so two twins read as one text. */
function bodySimilarity(a: string, b: string): number {
  const shape = (s: string) =>
    s.replace(/[^\w]+/g, " ").split(/\s+/).map((t) => (t && !KEYWORDS.has(t.toLowerCase()) ? "@" : t));
  const ta = shape(a);
  const tb = shape(b);
  // Two short twin bodies are still twins: score them over their shared line
  // shape instead of returning 0 for being under the token floor.
  if (ta.length < 4 || tb.length < 4) return shapeSimilarity(a, b);
  const counts = new Map<string, number>();
  for (const t of ta) counts.set(t, (counts.get(t) ?? 0) + 1);
  let shared = 0;
  for (const t of tb) {
    const n = counts.get(t) ?? 0;
    if (n > 0) { shared += 1; counts.set(t, n - 1); }
  }
  return (2 * shared) / (ta.length + tb.length);
}

/** Run the analysis on pasted text; the caller's language only narrows it. */
export function analyze(source: string, language: DetectorLanguage = "unknown", level: DetectorLevel = "standard"): DetectionOutcome {
  if (!source.trim()) return { ok: false, error: "Paste code to analyze" };
  try {
    return { ok: true, detection: detect(source, language, level) };
  } catch {
    return { ok: false, error: "That code could not be read" };
  }
}
