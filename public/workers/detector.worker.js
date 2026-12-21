/* AI Code Detector — the analysis engine, in one Web Worker so a paste of a
   whole file never blocks the page. Browser-only: nothing is uploaded.

   Protocol:
     in:  { id, source, options? }
     out: { id, ok: true, result }
          { id, ok: false, error, message }
*/

const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MIN_TOKENS = 30;
const MIN_LINES = 8;

const SIGNAL = {
  comment: "Comment patterns",
  repeated: "Repeated structures",
  naming: "Naming patterns",
};

const COUNTEREXAMPLES = {
  "Comment patterns":
    "Counterexample: a comment narrating the very next line, on every line. A human writer usually explains the why once, above a block — not the what, step by step.",
  "Repeated structures":
    "Counterexample: two or more near-identical functions with the variables renamed. A human writer extracts one shared helper instead of retyping the same shape.",
  "Naming patterns":
    "Counterexample: a Service/Manager class whose methods are all mechanical getX/setY accessors, with none of the domain verbs the problem actually has.",
};

/* ---------- lexing helpers ---------- */

function isSpace(ch) {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v";
}

/** Strip comments and string literals; newlines are kept so line numbers stay honest. */
function stripNoise(source) {
  let out = "";
  let i = 0;
  const n = source.length;
  let state = "code"; // code | line-comment | block-comment | sq | dq | template
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === "code") {
      if (ch === "#") { state = "line-comment"; i += 1; continue; }
      if (ch === "/" && next === "/") { state = "line-comment"; i += 2; continue; }
      if (ch === "/" && next === "*") { state = "block-comment"; i += 2; continue; }
      if (ch === "'") { state = "sq"; out += " "; i += 1; continue; }
      if (ch === '"') { state = "dq"; out += " "; i += 1; continue; }
      if (ch === "`") { state = "template"; out += " "; i += 1; continue; }
      out += ch; i += 1; continue;
    }
    if (state === "line-comment") {
      if (ch === "\n") { state = "code"; out += "\n"; }
      i += 1; continue;
    }
    if (state === "block-comment") {
      if (ch === "*" && next === "/") { state = "code"; i += 2; continue; }
      if (ch === "\n") out += "\n";
      i += 1; continue;
    }
    // inside a string literal
    if (ch === "\\") { if (source[i + 1] === "\n") out += "\n"; i += 2; continue; }
    if ((state === "sq" && ch === "'") || (state === "dq" && ch === '"') || (state === "template" && ch === "`")) {
      state = "code"; i += 1; continue;
    }
    if (ch === "\n") out += "\n";
    i += 1;
  }
  return out;
}

const KEYWORDS = new Set(
  ("if else for while do switch case break continue return function def class struct enum " +
   "import from export const let var try catch finally throw new delete typeof instanceof " +
   "public private protected static void int float double char bool string list dict map set " +
   "package interface implements extends synchronized throws yield await async in of not and or is lambda pass with as raise except global nonlocal nil end")
    .split(/\s+/),
);

function tokensOf(code) {
  const matches = code.match(/[A-Za-z_$][\w$]*|\d+(?:\.\d+)?/g) || [];
  return matches.filter((t) => !KEYWORDS.has(t));
}

/* ---------- language ---------- */

function detectLanguage(source, code, tokens) {
  const t = tokens.join(" ");
  const scores = {
    python: 0,
    javascript: 0,
    java: 0,
  };
  if (/\bdef\s+\w+\s*\(/.test(code)) scores.python += 3;
  if (/(^|\n)\s*(from|import)\s+\w+/.test(code)) scores.python += 2;
  if (/:$/m.test(code) || /:\s*$/m.test(code)) scores.python += 1;
  if (/\bself\b/.test(code)) scores.python += 2;
  if (/\bfunction\s+\w+\s*\(/.test(code)) scores.javascript += 3;
  if (/\b(const|let|var)\s+\w+\s*=/.test(code)) scores.javascript += 2;
  if (/=>/.test(code)) scores.javascript += 2;
  if (/\b(require|module\.exports)\b/.test(code)) scores.javascript += 1;
  if (/\bpublic\s+class\b|\bprivate\s+\w+\s+\w+\s*\(/.test(code)) scores.java += 3;
  if (/\b(public|private|protected)\s+(static\s+)?[\w<>\[\]]+\s+\w+\s*\([^)]*\)\s*\{/.test(code)) scores.java += 3;
  if (/\bSystem\.out\.print|@Override\b|\bvoid\s+\w+\(/.test(code)) scores.java += 2;
  const entries = Object.entries(scores);
  entries.sort((a, b) => b[1] - a[1]);
  const best = entries[0];
  const second = entries[1];
  if (!best || best[1] === 0) return { language: "unknown", confidence: 0 };
  const total = best[1] + (second ? second[1] : 0);
  const confidence = Math.round((best[1] / Math.max(1, total)) * 100);
  if (best[1] < 3) return { language: "unknown", confidence: 0 };
  return { language: best[0], confidence };
}

/* ---------- signal 1: comment patterns (narrating comment above a statement) ---------- */

function commentContent(line) {
  const hash = line.match(/(^|\s)#\s?(.*)$/);
  if (hash && !/^#!/.test(line.trim())) return hash[2];
  const slash = line.match(/\/\/\s?(.*)$/);
  if (slash) return slash[1];
  const block = line.match(/\/\*+\s?(.*?)\s*\*?\/?\s*$/);
  if (block) return block[1];
  return null;
}

const NARRATION_WORDS =
  /^(fetch|get|gets|set|sets|check|checks|create|creates|update|updates|delete|deletes|remove|removes|calculate|calculates|compute|handles?|process(?:es)?|initiali[sz]e|initiali[sz]ing|load|loads|call|calls|make|makes|build|builds|validate|validates|ensure|ensures|convert|converts|parse|parses|loop|iterate|first|second|third|next|then|now|step|here|this|the)\b/i;

function commentPatterns(source) {
  const flags = [];
  const lines = source.split("\n");
  for (let i = 0; i < lines.length - 1; i++) {
    const text = commentContent(lines[i]);
    if (!text) continue;
    const clean = text.trim().replace(/[*#]+$/, "").trim();
    if (clean.length < 8) continue;
    const words = clean.split(/\s+/).length;
    const narrating = NARRATION_WORDS.test(clean) || words >= 6 || /[.!?]$/.test(clean);
    if (!narrating) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const nextLine = lines[j];
      if (!nextLine.trim() || commentContent(nextLine)) continue;
      const snippet = clean.length > 60 ? clean.slice(0, 57) + "…" : clean;
      flags.push({
        line: j + 1,
        signal: SIGNAL.comment,
        explanation: `A narrating comment on line ${i + 1} (“${snippet}”) sits directly above a plain statement — step-by-step narration is a strong generated-code tell.`,
      });
      break;
    }
  }
  return flags;
}

/* ---------- signal 2: repeated structures (twin function bodies) ---------- */

function findDeclarations(code) {
  const decls = [];
  const lines = code.split("\n");
  let braceDepth = 0;
  const braceStart = [];
  const indents = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const indent = line.match(/^\s*/)[0].length;
    if (braceDepth === 0) {
      // python-style def / class, or brace style on the same line
      let m = line.match(/^\s*(?:async\s+)?def\s+(\w+)\s*\(/);
      if (m) {
        decls.push({ name: m[1], line: i + 1, kind: "python", bodyStart: i + 1, bodyIndent: indent });
        indents.push(indent);
        continue;
      }
      m = line.match(/^\s*(?:async\s+)?function\s+(\w+)\s*\(|^\s*(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\(/);
      if (m) {
        decls.push({ name: m[1] || m[2], line: i + 1, kind: "js", bodyStart: i + 1, bodyIndent: indent });
        continue;
      }
    }
  }
  // brace style: attach body extent by brace matching
  const all = code.split("\n");
  for (const d of decls) {
    if (d.kind === "python") {
      let end = d.bodyStart - 1;
      for (let j = d.bodyStart; j < all.length; j++) {
        const li = all[j];
        if (!li.trim()) continue;
        const ind = li.match(/^\s*/)[0].length;
        if (ind <= d.bodyIndent && /\S/.test(li)) break;
        if (li.trim().startsWith("#")) continue;
        end = j;
      }
      d.bodyEnd = end; // 0-based
    } else {
      // find first { at/after decl line, then match
      let depth = 0;
      let opened = false;
      let end = d.bodyStart - 1;
      for (let j = d.bodyStart - 1; j < all.length; j++) {
        for (const ch of all[j]) {
          if (ch === "{") { depth += 1; opened = true; }
          else if (ch === ")") { /* skip */ }
          else if (ch === "}") { depth -= 1; }
        }
        if (opened && depth <= 0) { end = j; break; }
      }
      d.bodyEnd = end;
    }
  }
  return decls.filter((d) => d.bodyEnd !== undefined && d.bodyEnd >= d.bodyStart);
}

function normalizeBody(body) {
  return (body.match(/[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|[^\sA-Za-z0-9_$]/g) || [])
    .map((t) => (KEYWORDS.has(t) ? t : /^[A-Za-z_$]/.test(t) ? "ID" : /^\d/.test(t) ? "N" : t))
    .join(" ");
}

function similarity(aTokens, bTokens) {
  if (!aTokens.length || !bTokens.length) return 0;
  const countA = new Map();
  for (const t of aTokens) countA.set(t, (countA.get(t) || 0) + 1);
  let shared = 0;
  for (const t of bTokens) {
    const c = countA.get(t) || 0;
    if (c > 0) { shared += 1; countA.set(t, c - 1); }
  }
  return shared / Math.max(aTokens.length, bTokens.length);
}

function repeatedStructures(code) {
  const decls = findDeclarations(code);
  const flags = [];
  const pairs = [];
  for (let i = 0; i < decls.length; i++) {
    for (let j = i + 1; j < decls.length; j++) {
      const a = decls[i];
      const b = decls[j];
      const bodyA = code.split("\n").slice(a.bodyStart - 1, a.bodyEnd + 1).join("\n");
      const bodyB = code.split("\n").slice(b.bodyStart - 1, b.bodyEnd + 1).join("\n");
      const sim = similarity(normalizeBody(bodyA).split(/\s+/), normalizeBody(bodyB).split(/\s+/));
      if (sim >= 0.75 && bodyA.trim().length > 20) {
        pairs.push({ a, b, sim: Math.round(sim * 100) });
      }
    }
  }
  for (const p of pairs) {
    flags.push({
      line: p.a.line,
      signal: SIGNAL.repeated,
      explanation: `${p.a.name} and ${p.b.name} have near-identical bodies (${p.sim}% of their tokens match once identifiers are normalised) — duplicated shapes with renamed variables.`,
    });
    flags.push({
      line: p.b.line,
      signal: SIGNAL.repeated,
      explanation: `The twin of ${p.a.name}: same statement sequence, variables renamed.`,
    });
  }
  return { flags, pairs: pairs.length };
}

/* ---------- signal 3: naming patterns (machine-styled class + accessor methods) ---------- */

const AI_CLASS_SUFFIX = /(Service|Manager|Handler|Controller|Helper|Util|Processor|Provider|Wrapper|Impl)$/;
const ACCESSOR_METHOD = /^(get|set|is)[A-Z_]/;

function namingPatterns(source, code) {
  const flags = [];
  const lines = code.split("\n");
  // classes
  const classMatches = [...source.matchAll(/class\s+([A-Za-z_]\w*)/g)];
  for (const cm of classMatches) {
    const name = cm[1];
    if (!AI_CLASS_SUFFIX.test(name)) continue;
    // find accessor methods inside this class's brace span
    const declLine = source.slice(0, cm.index).split("\n").length;
    let depth = 0;
    let opened = false;
    let endLine = declLine;
    for (let j = declLine - 1; j < lines.length; j++) {
      for (const ch of lines[j]) {
        if (ch === "{") { depth += 1; opened = true; }
        else if (ch === "}") depth -= 1;
      }
      if (opened && depth <= 0) { endLine = j + 1; break; }
    }
    const classBody = lines.slice(declLine - 1, endLine).join("\n");
    const accessorRe = /(?:def\s+|(?:public|private|protected)\s+[\w<>\[\],\s]+?\s+|(?:async\s+)?)(get|set|is)[A-Z_]\w*\s*\(/g;
    const accessors = [...classBody.matchAll(accessorRe)].map((m) => m[0].trim().split(/\s+/).pop().replace(/\s*\($/, ""));
    if (!accessors.length) continue;
    // anchor: end line of the last accessor method's body
    let anchor = endLine;
    const lastAccessor = accessors[accessors.length - 1];
    const accIndex = classBody.lastIndexOf(lastAccessor);
    if (accIndex >= 0) {
      const accAbsLine = declLine + classBody.slice(0, accIndex).split("\n").length - 1;
      let d2 = 0;
      let opened2 = false;
      for (let j = accAbsLine - 1; j < lines.length; j++) {
        for (const ch of lines[j]) {
          if (ch === "{") { d2 += 1; opened2 = true; }
          else if (ch === "}") d2 -= 1;
        }
        if (opened2 && d2 <= 0) { anchor = j + 1; break; }
      }
    }
    flags.push({
      line: anchor,
      signal: SIGNAL.naming,
      explanation: `${name} pairs a machine-styled class name with mechanical accessors (${lastAccessor}, ${accessors.length > 1 ? accessors.length + " accessor methods" : "1 accessor method"} across lines ${declLine}–${anchor}) — naming patterns typical of generated scaffolding.`,
    });
    break; // one class flag is enough per file
  }
  return flags;
}

/* ---------- verdict ---------- */

function verdictFor(flags, lines, tokens) {
  if (!flags.length) {
    if (lines < MIN_LINES || tokens < MIN_TOKENS) {
      return {
        verdict: "inconclusive",
        message: `Inconclusive — ${tokens} tokens over ${lines} ${lines === 1 ? "line" : "lines"} is too small and too generic to judge. Paste a longer, more specific snippet.`,
      };
    }
    return { verdict: "human", message: "No signal crossed its threshold — nothing here reads as generated scaffolding." };
  }
  const signals = new Set(flags.map((f) => f.signal));
  let score = flags.length * 16 + (signals.size - 1) * 12;
  if (signals.has(SIGNAL.repeated)) score += 8;
  score = Math.max(12, Math.min(100, score));
  const verdict = score >= 62 || signals.size >= 2 ? "likely-ai" : "mixed";
  return { verdict, score, message: null };
}

/* ---------- main ---------- */

function analyze(source) {
  const code = stripNoise(source);
  const tokens = tokensOf(code);
  const lines = source.split("\n");
  const { language, confidence } = detectLanguage(source, code, tokens);

  const commentFlags = commentPatterns(source);
  const repeated = repeatedStructures(code);
  const namingFlags = namingPatterns(source, code);
  const flags = [...commentFlags, ...repeated.flags, ...namingFlags]
    .sort((a, b) => a.line - b.line)
    .slice(0, 12);
  const signals = [...new Set(flags.map((f) => f.signal))];

  const call = verdictFor(flags, lines.length, tokens.length);
  const counterexamples = signals
    .map((s) => COUNTEREXAMPLES[s])
    .filter(Boolean);

  return {
    verdict: call.verdict,
    verdictMessage: call.message || null,
    score: call.score || 0,
    language,
    languageConfidence: confidence,
    lineCount: lines.length,
    tokenCount: tokens.length,
    flaggedLines: flags.length,
    flags,
    signals,
    counterexamples,
    twinPairs: repeated.pairs,
  };
}

self.onmessage = (event) => {
  const { id, source } = event.data || {};
  try {
    if (typeof source !== "string" || !source.trim()) {
      self.postMessage({ id, ok: false, error: "empty", message: "Paste code to analyze" });
      return;
    }
    const bytes = new TextEncoder().encode(source).length;
    if (bytes > MAX_INPUT_BYTES) {
      self.postMessage({
        id, ok: false, error: "too-large",
        message: `That is ${(bytes / (1024 * 1024)).toFixed(1)} MB. The detector reads up to 2 MB in the browser — trim the file or paste the part you care about.`,
      });
      return;
    }
    const result = analyze(source);
    if (result.language === "unknown" && result.lineCount >= MIN_LINES && result.tokenCount >= MIN_TOKENS) {
      result.languageConfidence = 0;
    }
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({
      id, ok: false, error: "engine",
      message: error && error.message ? error.message : "Analysis failed.",
    });
  }
};
