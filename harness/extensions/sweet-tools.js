function shQuote(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
function alias(args, map) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const out = Object.assign({}, args);
  for (const from of Object.keys(map)) {
    const to = map[from];
    if (from in out && !(to in out)) out[to] = out[from];
    if (from in out) delete out[from];
  }
  return out;
}
const PATH_ALIASES = { file_path: "path", filePath: "path", filename: "path", file: "path", absolute_path: "path" };
function requireArgs(tool, args, params, required) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const missing = required.filter(function (n) { return args[n] === undefined; });
  if (!missing.length) return args;
  const unknown = Object.keys(args).filter(function (k) { return !(k in params); });
  const expected = Object.keys(params).map(function (n) { return n + " (" + params[n] + (required.indexOf(n) >= 0 ? ", required" : ", optional") + ")"; }).join(", ");
  throw new Error(tool + ": missing required argument " + missing.map(function (m) { return '"' + m + '"'; }).join(", ") + "." + (unknown.length ? " Unknown argument " + unknown.map(function (u) { return '"' + u + '"'; }).join(", ") + "." : "") + " " + tool + " takes: " + expected + ".");
}
function countLines(text) {
  if (text === "") return 0;
  let n = 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) n++;
  return n + (text.endsWith("\n") ? 0 : 1);
}
function utf8Bytes(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < text.length) {
      const c2 = text.charCodeAt(i + 1);
      if (c2 >= 0xDC00 && c2 <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00); i++; }
    }
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c < 0x10000) n += 3;
    else n += 4;
  }
  return n;
}
function collapseCarriageReturns(text) {
  if (text.indexOf("\r") < 0) return text;
  return text.replace(/\r\n/g, "\n").split("\n").map(function (line) {
    const parts = line.split("\r");
    for (let i = parts.length - 1; i >= 0; i--) if (parts[i] !== "") return parts[i];
    return "";
  }).join("\n");
}
function truncateMiddle(text, limit, fullPath) {
  if (text.length <= limit) return { text: text, truncated: false };
  const headBudget = Math.floor(limit / 3);
  const tailBudget = limit - headBudget;
  let headEnd = text.lastIndexOf("\n", headBudget);
  if (headEnd < headBudget / 2) headEnd = headBudget;
  else headEnd += 1;
  let tailStart = text.indexOf("\n", text.length - tailBudget);
  if (tailStart === -1 || tailStart - (text.length - tailBudget) > tailBudget / 2) tailStart = text.length - tailBudget;
  else tailStart += 1;
  const head = text.slice(0, headEnd);
  const tail = text.slice(tailStart);
  const firstOmitted = countLines(head) + (head.endsWith("\n") || head === "" ? 1 : 0);
  const totalLines = countLines(text);
  const lastOmitted = totalLines - countLines(tail) + (tail.startsWith("\n") ? 0 : text[tailStart - 1] === "\n" ? 0 : 1);
  const omittedChars = tailStart - headEnd;
  const where = fullPath ? " Full output (" + totalLines + " lines): " + fullPath + ". Search it with grep -n PATTERN " + fullPath + ", or print a range with sed -n 'START,ENDp' " + fullPath + "." : "";
  const marker = (head.endsWith("\n") ? "" : "\n") + "[... " + omittedChars + " chars omitted (lines " + firstOmitted + "-" + Math.max(firstOmitted, lastOmitted) + " of " + totalLines + ")." + where + " ...]\n";
  return { text: head + marker + tail, truncated: true };
}
function formatSeconds(s) { return s < 60 ? s.toFixed(1) + "s" : Math.floor(s / 60) + "m" + String(Math.round(s % 60)).padStart(2, "0") + "s"; }
function resourceHint(exitCode, output) {
  if (exitCode === 0 || exitCode === null || exitCode === undefined) return "";
  const killed = exitCode === 137 || /\b(?:Killed|Out of memory|Cannot allocate memory|OOM)\b/i.test(String(output || ""));
  if (!killed) return "";
  return "[resource hint] process was killed, which often means memory exhaustion (OOM) in a constrained container. Check available CPU/memory (nproc; /sys/fs/cgroup/memory.max) and lower build/test parallelism or run sequentially before retrying.";
}
function b64(str) {
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
      const c2 = str.charCodeAt(i + 1);
      if (c2 >= 0xDC00 && c2 <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00); i++; }
    }
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xC0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  const map = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += map[(n >> 18) & 63] + map[(n >> 12) & 63] + (i + 1 < bytes.length ? map[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? map[n & 63] : "=");
  }
  return out;
}
async function writeTextFile(pi, path, text) {
  const data = b64(text);
  const tmp = path + ".b64";
  const dir = path.indexOf("/") >= 0 ? path.slice(0, path.lastIndexOf("/")) : ".";
  await pi.exec("sh", ["-c", "mkdir -p " + shQuote(dir) + " && : > " + shQuote(tmp)], { timeout: 5000 });
  for (let i = 0; i < data.length; i += 12000) {
    const chunk = data.slice(i, i + 12000);
    await pi.exec("sh", ["-c", "printf %s " + shQuote(chunk) + " >> " + shQuote(tmp)], { timeout: 5000 });
  }
  await pi.exec("/usr/bin/python3", ["-c", "import base64,sys;open(sys.argv[1],'wb').write(base64.b64decode(open(sys.argv[2]).read()))", path, tmp], { timeout: 10000 });
  await pi.exec("sh", ["-c", "rm -f " + shQuote(tmp)], { timeout: 5000 });
}
async function envString(pi, names, fallback) {
  for (const name of names) {
    const v = await pi.env(name);
    if (v !== null && v !== undefined && String(v) !== "") return String(v);
  }
  return fallback;
}
async function envNum(pi, names, fallback) {
  for (const name of names) {
    const v = Number((await pi.env(name)) ?? "");
    if (Number.isFinite(v) && v > 0) return v;
  }
  return fallback;
}
async function envFraction(pi, name, fallback) {
  const raw = await pi.env(name);
  if (raw === null || raw === undefined || String(raw).trim() === "") return fallback;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 && v < 1 ? v : fallback;
}
async function envInt(pi, name, fallback) {
  const v = Number((await pi.env(name)) ?? "");
  return Number.isInteger(v) && v >= 1 ? v : fallback;
}
const SETUP_COMMAND_RE = /(?:^|[;&|]\s*|\n\s*)(?:sudo\s+)?(?:apt-get|apt|pip3?|python3?\s+-m\s+pip|npm|pnpm|yarn|brew|cargo|go|gem|composer|bundle|nvm|rustup)\s+(?:install|ci|add|update|upgrade)\b|(?:^|[;&|]\s*|\n\s*)(?:sudo\s+)?uv\s+(?:pip\s+)?(?:install|add)\b|(?:^|[;&|]\s*|\n\s*)(?:sudo\s+)?git\s+clone\b|(?:^|[;&|]\s*|\n\s*)(?:sudo\s+)?(?:curl|wget)\b/i;
function isSetupCommand(command) { return SETUP_COMMAND_RE.test(command); }
function budgetBlocked(text, details) {
  return { content: [{ type: "text", text: text }], details: Object.assign({ blocked: true }, details), isError: true };
}

async function readFileForHint(pi, cwd, filePath) {
  try {
    const res = await pi.exec("/bin/cat", [String(filePath == null ? "" : filePath)], { cwd: cwd, timeout: 2000, maxBuffer: 4 * 1024 * 1024 });
    if (!res || res.code !== 0) return null;
    return String(res.stdout || "");
  } catch (e) {
    return null;
  }
}
function lineBigrams(text) {
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  const grams = new Map;
  for (let i = 0;i + 1 < normalized.length; i++) {
    const g = normalized.slice(i, i + 2);
    if (g.trim().length === 0)
      continue;
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  return grams;
}
function lineSimilarity(a, b) {
  if (a.trim() === b.trim())
    return 1;
  const ga = lineBigrams(a), gb = lineBigrams(b);
  let overlap = 0, total = 0;
  for (const n of ga.values())
    total += n;
  for (const n of gb.values())
    total += n;
  for (const [g, n] of ga)
    overlap += Math.min(n, gb.get(g) ?? 0);
  return total === 0 ? 0 : 2 * overlap / total;
}
function normalizeFuzzyText(text) {
  return text.normalize("NFKC").split(`
`).map((line) => line.trimEnd()).join(`
`).replace(/[\u2018\u2019\u201A\u201B]/g, "'").replace(/[\u201C\u201D\u201E\u201F]/g, '"').replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-").replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");
}
function findEditOccurrences(content, oldText) {
  const normalized = content.replace(/\r\n?/g, `
`);
  const wanted = oldText.replace(/\r\n?/g, `
`);
  if (!wanted)
    return [];
  const scan = (hay, needle) => {
    const found = [];
    let at = 0;
    while (at <= hay.length) {
      const index = hay.indexOf(needle, at);
      if (index < 0)
        break;
      found.push({ index, line: hay.slice(0, index).split(`
`).length });
      at = index + Math.max(1, needle.length);
    }
    return found;
  };
  const exact = scan(normalized, wanted);
  if (exact.length > 0)
    return exact;
  return scan(normalizeFuzzyText(normalized), normalizeFuzzyText(wanted));
}
function formatLineSnippet(lines, first, last, maxLines = 7) {
  const from = Math.max(1, first);
  const to = Math.min(lines.length, Math.max(from, last), from + maxLines - 1);
  const out = [];
  for (let lineNo = from;lineNo <= to; lineNo++) {
    let text = lines[lineNo - 1] ?? "";
    if (text.length > 220)
      text = text.slice(0, 217) + "...";
    out.push(String(lineNo).padStart(4) + " | " + text);
  }
  return out.join(`
`);
}
function leadingWhitespaceText(line) {
  return /^[ \t]*/.exec(line)?.[0] ?? "";
}
function describeWhitespaceCount(text) {
  if (text === "")
    return "none";
  const tabs = (text.match(/\t/g) ?? []).length;
  const spaces = (text.match(/ /g) ?? []).length;
  const parts = [];
  if (tabs > 0)
    parts.push(`${tabs} tab${tabs === 1 ? "" : "s"}`);
  if (spaces > 0)
    parts.push(`${spaces} space${spaces === 1 ? "" : "s"}`);
  return parts.join(" + ");
}
function visibleLinePart(line, around, radius = 64) {
  const from = Math.max(0, around - radius);
  const to = Math.min(line.length, around + radius);
  return (from > 0 ? "…" : "") + JSON.stringify(line.slice(from, to)) + (to < line.length ? "…" : "");
}
function describeEditLineMismatch(expected, actual, oldLine, fileLine) {
  if (expected === actual)
    return "";
  const label = `oldText line ${oldLine} vs file line ${fileLine}`;
  const expectedLeading = leadingWhitespaceText(expected);
  const actualLeading = leadingWhitespaceText(actual);
  if (expected.slice(expectedLeading.length) === actual.slice(actualLeading.length)) {
    return `  ${label}: leading whitespace differs (oldText: ${describeWhitespaceCount(expectedLeading)}; file: ${describeWhitespaceCount(actualLeading)}). Use the file line exactly.`;
  }
  if (expected.trimEnd() === actual.trimEnd()) {
    return `  ${label}: trailing whitespace differs (oldText ${expected.length} chars, file ${actual.length} chars).`;
  }
  let column = 0;
  while (column < expected.length && column < actual.length && expected[column] === actual[column])
    column++;
  const expAt = expected[column] === undefined ? "<end of line>" : JSON.stringify(expected[column]);
  const actAt = actual[column] === undefined ? "<end of line>" : JSON.stringify(actual[column]);
  return [
    `  ${label}: first difference at column ${column + 1} (oldText has ${expAt}, file has ${actAt}).`,
    `    oldText: ${visibleLinePart(expected, column)}`,
    `    file:    ${visibleLinePart(actual, column)}`
  ].join(`
`);
}
async function editFailureHint(pi, cwd, filePath, edits, message) {
  const relevant = /Could not find|Found \d+ occurrences|overlap in|No changes made|must not be empty/.test(message);
  if (!relevant || edits.length === 0)
    return "";
  const text = await readFileForHint(pi, cwd, filePath);
  if (text === null) return "";
  const lines = text.replace(/\r\n?/g, `
`).split(`
`);
  const noWrite = "No changes from this edit call were written; earlier tool calls remain.";
  const editText = (index) => index >= 0 && index < edits.length && typeof edits[index]?.oldText === "string" ? edits[index].oldText : "";
  let match = message.match(/Could not find edits\[(\d+)\]/);
  if (match || message.includes("Could not find the exact text")) {
    const index = match ? Number(match[1]) : 0;
    const oldText = editText(index).replace(/\r\n?/g, `
`);
    const oldLines = oldText.split(`
`);
    const firstOldLine = oldLines.findIndex((line) => line.trim() !== "");
    const wanted = firstOldLine >= 0 ? oldLines[firstOldLine] : "";
    if (!wanted)
      return `
[edit hint] edits[${index}] was not found. Provide a non-empty exact oldText. ${noWrite}`;
    const scored = [];
    for (let i = 0;i < lines.length; i++) {
      const score = lineSimilarity(lines[i], wanted);
      if (score >= 0.2)
        scored.push({ line: i, score });
    }
    if (scored.length === 0) {
      return `
[edit hint] edits[${index}] was not found in ${String(filePath ?? "")}. Re-read the intended lines with tools.read; oldText must match the current file exactly. ${noWrite}`;
    }
    scored.sort((a, b) => b.score - a.score || a.line - b.line);
    const best = scored[0];
    const bestScore = best.score;
    const candidates = scored.filter((item) => item.score >= bestScore - 0.08).slice(0, 3).sort((a, b) => a.line - b.line);
    const maxSnippetLines = Math.min(Math.max(1, oldLines.length), 4);
    const blocks = candidates.map((item) => {
      const first = Math.max(1, item.line);
      const last = item.line + 1 + maxSnippetLines;
      const scoreLabel = item.score >= 0.999 && lines[item.line] !== wanted ? "100% text match; whitespace/case differs" : `${Math.round(item.score * 100)}% line match`;
      return `  line ${item.line + 1} (${scoreLabel}):
${formatLineSnippet(lines, first, last, 6)}`;
    }).join(`
`);
    let mismatch = "";
    const fileBase = best.line - firstOldLine;
    for (let i = Math.max(0, firstOldLine);i < oldLines.length; i++) {
      const fileIndex = fileBase + i;
      if (fileIndex < 0 || fileIndex >= lines.length) {
        mismatch = `  oldText line ${i + 1} is past the end of the file (${lines.length} lines).`;
        break;
      }
      mismatch = describeEditLineMismatch(oldLines[i], lines[fileIndex], i + 1, fileIndex + 1);
      if (mismatch)
        break;
    }
    const readOffset = Math.max(1, best.line - 1);
    const readLimit = Math.min(200, Math.max(1, oldLines.length + 4));
    const mismatchBlock = mismatch ? `
Likely mismatch:
${mismatch}
Re-read this range with tools.read({path: ${JSON.stringify(String(filePath ?? ""))}, offset: ${readOffset}, limit: ${readLimit}}), then copy oldText exactly from the current file (including indentation and JS/string escaping).` : `
Re-read this range with tools.read({path: ${JSON.stringify(String(filePath ?? ""))}, offset: ${readOffset}, limit: ${readLimit}}) and copy oldText exactly with enough surrounding context.`;
    return `
[edit hint] edits[${index}] was not found in ${String(filePath ?? "")}. Closest actual lines (line numbers in the current file):
${blocks}${mismatchBlock} ${noWrite}`;
  }
  match = message.match(/Found (\d+) occurrences of edits\[(\d+)\]/);
  const singleDup = message.match(/Found (\d+) occurrences of the text/);
  if (match || singleDup) {
    const count = Number((match || singleDup)[1]);
    const index = match ? Number(match[2]) : 0;
    const oldText = editText(index);
    const found = findEditOccurrences(text, oldText);
    const lineList = found.slice(0, 6).map((item) => "line " + item.line).join(", ");
    const extra = found.length > 6 ? `, and ${found.length - 6} more` : found.length === 0 ? "locations unavailable" : "";
    const blocks = found.slice(0, 3).map((item) => `--- line ${item.line} ---
${formatLineSnippet(lines, item.line - 1, item.line + 1, 3)}`).join(`
`);
    return `
[edit hint] edits[${index}] matches ${count} places${lineList ? " (" + lineList + extra + ")" : ""}. Add 2-3 surrounding lines that differ around the intended match to make oldText unique.` + (blocks ? `
${blocks}` : "") + `
${noWrite}`;
  }
  const overlap = message.match(/edits\[(\d+)\] and edits\[(\d+)\] overlap/);
  if (overlap) {
    return `
[edit hint] edits[${overlap[1]}] and edits[${overlap[2]}] overlap. Merge them into one edit covering both spans or make the oldText blocks disjoint. ${noWrite}`;
  }
  return "";
}

export default async function (pi) {
  if (typeof pi.registerTool !== "function") return;
  const cwd = pi.cwd || ".";
  const readBase = typeof pi.createReadTool === "function" ? pi.createReadTool(cwd) : null;
  const bashBase = typeof pi.createBashTool === "function" ? pi.createBashTool(cwd) : null;
  const editBase = typeof pi.createEditTool === "function" ? pi.createEditTool(cwd) : null;
  const writeBase = typeof pi.createWriteTool === "function" ? pi.createWriteTool(cwd) : null;
  const DEFAULT_TIMEOUT_S = await envNum(pi, ["SWEET_BASH_TIMEOUT", "OPPI_BASH_TIMEOUT"], 300);
  const MAX_TIMEOUT_S = 24 * 3600;
  const MAX_OUTPUT_CHARS = await envNum(pi, ["SWEET_MAX_OUTPUT_CHARS", "OPPI_MAX_OUTPUT_CHARS"], 12000);
  const OUTPUT_DIR = await envString(pi, ["SWEET_OUTPUT_DIR", "OPPI_OUTPUT_DIR"], "/tmp/sweet-output");
  const EDIT_SNIPPET_CHARS = 3000;
  let budgetStartedAt = Date.now();
  let setupSeconds = 0;
  let setupFailures = 0;
  let runCounter = 0;
  const resetBudgetClock = function () { budgetStartedAt = Date.now(); setupSeconds = 0; setupFailures = 0; };
  const budgetSnapshot = async function () {
    const budget = await envNum(pi, ["SWEET_TIME_BUDGET_SEC"], 0);
    if (!(budget > 0)) return null;
    const elapsed = Math.max(0, (Date.now() - budgetStartedAt) / 1000);
    const remaining = Math.max(0, budget - elapsed);
    const reserve = budget * await envFraction(pi, "SWEET_BUDGET_RESERVE_FRACTION", 0.2);
    return { budget: budget, elapsed: elapsed, remaining: remaining, reserve: reserve };
  };


  if (readBase) pi.registerTool(Object.assign({
    name: "read",
    description: "Read a text file (up to 2000 lines or 50KB per call; use offset/limit for more) or an image (jpg, png, gif, webp, bmp), which is returned with its path.",
    parameters: {"type": "object", "required": ["path"], "properties": {"path": {"type": "string", "description": "Path to the file to read (relative or absolute)"}, "offset": {"type": "number", "description": "Line number to start reading from (1-indexed)"}, "limit": {"type": "number", "description": "Maximum number of lines to read"}}},
    constrainedSampling: {"type": "json_schema", "strict": "prefer"},
    promptGuidelines: ["Use read to examine files instead of cat or sed."],
    outputSchema: {"anyOf": [{"type": "string"}, {"type": "object", "properties": {"type": {"const": "image"}, "data": {"type": "string"}, "mimeType": {"type": "string"}, "note": {"type": "string"}}, "required": ["type", "data", "mimeType", "note"]}]},
  }, {
    label: "read",
    prepareArguments: function (args) {
      let out = alias(args, Object.assign({}, PATH_ALIASES, { start_line: "offset", line: "offset", lines: "limit", max_lines: "limit" }));
      return requireArgs("read", out, { path: "string", offset: "first line, 1-based", limit: "number of lines" }, ["path"]);
    },
    async execute(id, params, signal, onUpdate, ctx) {
      const result = await readBase.execute(id, params, signal, onUpdate, ctx);
      const content = (result.content || []).map(function (block) {
        return block && block.type === "text" && typeof block.text === "string" && block.text.indexOf("Read image file [") === 0
          ? Object.assign({}, block, { text: block.text.replace(/^Read image file \[/, "Image " + params.path + " [") })
          : block;
      });
      return Object.assign({}, result, { content: content });
    }
  }));

  if (bashBase) pi.registerTool(Object.assign({
    name: "bash",
    description: "Run a bash command in a fresh shell in the working directory and return its combined stdout and stderr. Stopped after 300s unless timeout is set; background jobs (cmd > log 2>&1 &) keep running. Set background: true to start a long-running command detached and return immediately with pid, log_path and status_path instead of waiting. Output over 12000 chars keeps the start and end, and the full output is saved to a file.",
    parameters: {"type": "object", "required": ["command"], "properties": {"command": {"type": "string", "description": "Bash command to run"}, "timeout": {"type": "number", "description": "Seconds before a foreground command is stopped (default 300); ignored with background: true"}, "background": {"type": "boolean", "description": "Start detached and return immediately with pid, log_path and status_path instead of waiting for completion"}}},
    promptGuidelines: ["bash stops a foreground command after 300s by default; start long-running services in the background and they keep running after the call returns.", "Use tools.bash({command, background: true}) for commands that may take more than about 20s (builds, tests, releases, CI/Jenkins waits). It returns pid, log_path and status_path immediately. Do other independent work, then check each job at most once in a single short bash call (cat status_path; tail log_path); start all independent jobs first and check them together. Never wait with multi-minute sleep or polling loops (sleep 250, while kill -0, for i in $(seq ...)): do not wrap long commands in for/while sleep polling loops. Keep any explicit foreground wait under about 20s per call (sleep <= 20); if a loop is unavoidable, use an interval of at least 20s and one bounded pass rather than rapid polling.", "When iterating on edits, run only the affected tests/packages and keep caches enabled (for Go omit -count=1 while iterating); run the full suite once at the end on the final tree. Never rerun an unchanged full test or build after formatting, docs, or git-status checks.", "Before launching parallel builds or test workers, check available CPU/memory and cap concurrency to fit with headroom; if a command is killed by SIGKILL or exit 137 without output, assume OOM and reduce parallelism or run sequentially before retrying."],
    outputSchema: {"type": "object", "properties": {"output": {"type": "string", "description": "Combined stdout and stderr"}, "truncated": {"type": "boolean"}, "full_output_path": {"type": "string"}, "exit_code": {"type": "number"}, "wall_time_seconds": {"type": "number"}, "timed_out": {"type": "boolean"}, "background": {"type": "boolean"}, "pid": {"type": "number"}, "log_path": {"type": "string"}, "status_path": {"type": "string"}, "running": {"type": "boolean"}}, "required": ["output", "truncated", "wall_time_seconds"]},
  }, {
    label: "bash",
    promptSnippet: "Run bash commands",
    prepareArguments: function (args) {
      let out = alias(args, { cmd: "command", script: "command", timeout_seconds: "timeout", timeoutSeconds: "timeout", timeout_sec: "timeout", run_in_background: "background", runInBackground: "background", detached: "background" });
      if (out && typeof out.timeout === "string" && /^\d+(\.\d+)?$/.test(out.timeout)) out.timeout = Number(out.timeout);
      if (out && typeof out.background === "string") {
        if (out.background === "true") out.background = true;
        else if (out.background === "false") out.background = false;
      }
      return requireArgs("bash", out, { command: "string", timeout: "seconds", background: "boolean" }, ["command"]);
    },
    async execute(id, params, signal, onUpdate, ctx) {
      const requested = params && params.timeout;
      if (requested !== undefined && (!Number.isFinite(requested) || requested <= 0)) {
        throw new Error("Invalid timeout " + requested + ": give a positive number of seconds (default " + DEFAULT_TIMEOUT_S + ", max " + MAX_TIMEOUT_S + ").");
      }
      let timeoutS = Math.min(requested === undefined ? DEFAULT_TIMEOUT_S : requested, MAX_TIMEOUT_S);
      const where = (ctx && ctx.cwd) || cwd;
      const budget = await budgetSnapshot();
      const setup = isSetupCommand(params.command);
      let budgetNote;
      if (budget) {
        if (budget.remaining <= 0) {
          return budgetBlocked("Time budget exhausted (" + Math.round(budget.elapsed) + "s of " + Math.round(budget.budget) + "s used). Stop running commands and write the required output or final answer now.", { budgetRemainingSec: 0, setupSeconds: Math.round(setupSeconds), setupFailures: setupFailures });
        }
        const cap = budget.remaining > budget.reserve ? budget.remaining - budget.reserve : Math.max(1, Math.min(5, budget.remaining));
        if (timeoutS > cap) { timeoutS = cap; budgetNote = "[timeout capped to " + formatSeconds(timeoutS) + " by the time budget]"; }
        if (setup) {
          const setupBudget = budget.budget * await envFraction(pi, "SWEET_SETUP_BUDGET_FRACTION", 0.25);
          const maxFailures = await envInt(pi, "SWEET_SETUP_MAX_FAILURES", 2);
          if (setupSeconds >= setupBudget || setupFailures >= maxFailures) {
            return budgetBlocked("Setup budget exhausted (" + Math.round(setupSeconds) + "s of " + Math.round(setupBudget) + "s used, " + setupFailures + " failed/timed-out install or download). Do not start more installs or downloads; use tools already available or a simpler approach, and finish the required output.", { budgetRemainingSec: Math.round(budget.remaining), setupSeconds: Math.round(setupSeconds), setupFailures: setupFailures });
          }
        }
      }
      if (params && params.background === true) {
        if (budget && setup) {
          return budgetBlocked("Setup commands cannot run in the background while a time budget is active; run this install or download in the foreground so the setup budget applies.", { budgetRemainingSec: Math.round(budget.remaining), setupSeconds: Math.round(setupSeconds), setupFailures: setupFailures });
        }
        const startedAt = Date.now();
        const tag = "bg-" + Date.now() + "-" + (++runCounter);
        const script = OUTPUT_DIR + "/" + tag + ".sh";
        const log = OUTPUT_DIR + "/" + tag + ".log";
        const status = OUTPUT_DIR + "/" + tag + ".status";
        const line = "mkdir -p " + shQuote(OUTPUT_DIR) + " && printf '%s' " + shQuote(params.command) + " > " + shQuote(script) + " && cd " + shQuote(where) + " && (nohup bash " + shQuote(script) + " > " + shQuote(log) + " 2>&1; echo $? > " + shQuote(status) + ") </dev/null >/dev/null 2>&1 & echo $!";
        const res = await pi.exec("sh", ["-c", line], { timeout: 5000 });
        const pidText = String(res && res.stdout ? res.stdout : "").trim();
        const pid = Number(pidText);
        let exitCode;
        try {
          const st = await pi.exec("sh", ["-c", "cat " + shQuote(status) + " 2>/dev/null"], { timeout: 1000 });
          const raw = String(st && st.stdout ? st.stdout : "").trim();
          if (/^\d+$/.test(raw)) exitCode = Number(raw);
        } catch (e) {}
        const running = exitCode === undefined;
        const logLine = "log: " + log;
        const statusLine = "status: " + status;
        const text = running
          ? "[background] started pid " + pid + "; running detached. " + logLine + "; " + statusLine + ". Continue other work, then check once later: cat status_path for the exit code and tail log_path for output. Do not poll with a sleep loop."
          : "[background] finished pid " + pid + "; exit code " + exitCode + ". " + logLine + "; " + statusLine + ".";
        const seconds = Math.round((Date.now() - startedAt) * 10) / 10;
        const sc = { output: "", truncated: false, wall_time_seconds: seconds, background: true, pid: pid, log_path: log, status_path: status, running: running };
        if (!running) sc.exit_code = exitCode;
        return { content: [{ type: "text", text: text }], details: { background: true, pid: pid, running: running, exitCode: exitCode, logPath: log, statusPath: status }, structuredContent: sc };
      }
      let result;
      try {
        result = await bashBase.execute(id, { command: params.command, timeout: timeoutS }, signal, onUpdate, ctx);
      } catch (err) {
        const message = String(err && err.message ? err.message : err);
        if (/timed out/i.test(message)) {
          const text = message + "\n[timed out after " + formatSeconds(timeoutS) + ": the command was stopped; background jobs it started are still running. If it needs longer, run it again with a larger timeout (seconds), or start it detached with background: true (or nohup CMD > /tmp/NAME.log 2>&1 &) and check status/log once later.]";
          return { content: [{ type: "text", text: text }], details: { exitCode: null, timedOut: true, seconds: timeoutS, fullOutputPath: undefined }, isError: false, structuredContent: { output: message, truncated: false, exit_code: -1, wall_time_seconds: timeoutS, timed_out: true } };
        }
        throw err;
      }
      const sc = result && result.structuredContent;
      if (!sc || typeof sc !== "object") return result;
      const rawOutput = collapseCarriageReturns(String(sc.output == null ? "" : sc.output));
      let fullPath;
      let output = rawOutput;
      const truncated = output.length > MAX_OUTPUT_CHARS;
      if (truncated) {
        if (sc.full_output_path) fullPath = String(sc.full_output_path);
        else {
          fullPath = OUTPUT_DIR + "/run-" + Date.now() + "-" + (++runCounter) + ".full.log";
          try { await writeTextFile(pi, fullPath, rawOutput); } catch (e) { fullPath = undefined; }
        }
        output = truncateMiddle(output, MAX_OUTPUT_CHARS, fullPath).text;
      }
      const notes = [];
      const exitCode = typeof sc.exit_code === "number" ? sc.exit_code : (result.isError ? 1 : 0);
      const timedOut = sc.timed_out === true;
      const seconds = typeof sc.wall_time_seconds === "number" ? sc.wall_time_seconds : 0;
      if (timedOut) {
        notes.push(budgetNote ? "[timed out after " + formatSeconds(timeoutS) + ": the time budget capped this command; do not retry with a larger timeout. Use current evidence and write the required output or answer.]" : "[timed out after " + formatSeconds(timeoutS) + ": the command was stopped; background jobs it started are still running. If it needs longer, run it again with a larger timeout (seconds), or start it detached with background: true (or nohup CMD > /tmp/NAME.log 2>&1 &) and check status/log once later.]");
      } else if (exitCode !== 0) notes.push("[exit code " + exitCode + "]");
      const resource = timedOut ? "" : resourceHint(exitCode, rawOutput);
      if (resource) notes.push(resource);
      const structuredOutput = resource ? (rawOutput.trim() === "" ? resource : rawOutput.replace(/\n+$/, "") + "\n" + resource) : rawOutput;
      if (budgetNote && !timedOut) notes.push(budgetNote);
      if (!timedOut && seconds >= 30) notes.push("[took " + formatSeconds(seconds) + "]");
      const body = output.trim() === "" ? "(no output)" : output.replace(/\n+$/, "");
      const text = notes.length ? body + "\n" + notes.join(" ") : body;
      if (budget && setup) {
        setupSeconds += seconds;
        if (timedOut || exitCode !== 0) setupFailures++;
        else setupFailures = 0;
      }
      const structuredContent = { output: structuredOutput, truncated: truncated, exit_code: timedOut ? -1 : exitCode, wall_time_seconds: Math.round(seconds * 10) / 10 };
      if (truncated && fullPath) structuredContent.full_output_path = fullPath;
      if (timedOut) structuredContent.timed_out = true;
      return { content: [{ type: "text", text: text }], details: { exitCode: exitCode, timedOut: timedOut, seconds: seconds, fullOutputPath: fullPath }, isError: result.isError || (!timedOut && exitCode !== 0), structuredContent: structuredContent };
    }
  }));

  if (editBase) pi.registerTool(Object.assign({
    name: "edit",
    description: "Edit one file by exact text replacement. Read the target lines first with tools.read and copy each edits[].oldText exactly from the current file, including indentation and JS/string escaping; it must match exactly once in the original file. Keep edits disjoint and put all changes to one file in a single call. The result shows the changed lines.",
    parameters: {"type": "object", "required": ["path", "edits"], "properties": {"path": {"type": "string"}, "edits": {"type": "array", "items": {"type": "object", "required": ["oldText", "newText"], "properties": {"oldText": {"type": "string"}, "newText": {"type": "string"}}}}}},
    constrainedSampling: {"type": "json_schema", "strict": "prefer"},
    promptGuidelines: ["Use edit for targeted changes. Batch changes to one file in a single call.", "Each edits[].oldText must exactly and uniquely match the original file. Keep matches short and non-overlapping; merge nearby changes without including large unchanged regions."],
  }, {
    label: "edit",
    prepareArguments: function (args) {
      let out = alias(args, PATH_ALIASES);
      out = alias(out, { old_string: "oldText", new_string: "newText", old_str: "oldText", new_str: "newText", old: "oldText", new: "newText" });
      if (out && typeof out.oldText === "string" && out.edits === undefined) out.edits = [{ oldText: out.oldText, newText: out.newText }];
      if (out && Array.isArray(out.edits)) {
        out.edits = out.edits.map(function (e) {
          if (!e || typeof e !== "object") return e;
          const c = alias(e, { old_string: "oldText", new_string: "newText", old_str: "oldText", new_str: "newText", old: "oldText", new: "newText" });
          return c;
        });
      }
      return requireArgs("edit", out, { path: "string", edits: "list of {oldText, newText}" }, ["path", "edits"]);
    },
    async execute(id, params, signal, onUpdate, ctx) {
      let result;
      try {
        result = await editBase.execute(id, params, signal, onUpdate, ctx);
      } catch (err) {
        const message = String(err && err.message !== undefined ? err.message : err);
        const edits = params && Array.isArray(params.edits) ? params.edits : [];
        const hint = await editFailureHint(pi, (ctx && ctx.cwd) || cwd, params && params.path, edits, message);
        if (hint) throw new Error(message + hint);
        throw err;
      }
      let details = result && result.details;
      if (typeof details === "string") { try { details = JSON.parse(details); } catch (e) { details = {}; } }
      const diff = details && typeof details.diff === "string" ? details.diff : "";
      let snippet = diff.length > EDIT_SNIPPET_CHARS ? diff.slice(0, EDIT_SNIPPET_CHARS) + "\n[... diff cut; read the file to see the rest]" : diff;
      snippet = snippet ? "\n" + snippet : "";
      const n = params && Array.isArray(params.edits) ? params.edits.length : 1;
      return Object.assign({}, result, { content: [{ type: "text", text: "Edited " + params.path + " (" + n + " replacement" + (n === 1 ? "" : "s") + "). Changed lines (- old, + new):" + snippet }] });
    }
  }));

  if (writeBase) pi.registerTool(Object.assign({
    name: "write",
    description: "Write content to a file. Creates the file if it doesn't exist, overwrites if it does. Automatically creates parent directories.",
    parameters: {"type": "object", "required": ["path", "content"], "properties": {"path": {"type": "string", "description": "Path to the file to write (relative or absolute)"}, "content": {"type": "string", "description": "Content to write to the file"}}},
    constrainedSampling: {"type": "json_schema", "strict": "prefer"},
    promptGuidelines: ["Use write only for new files or complete rewrites."],
  }, {
    label: "write",
    prepareArguments: function (args) {
      let out = alias(args, Object.assign({}, PATH_ALIASES, { contents: "content", text: "content", data: "content" }));
      return requireArgs("write", out, { path: "string", content: "string" }, ["path", "content"]);
    },
    async execute(id, params, signal, onUpdate, ctx) {
      const result = await writeBase.execute(id, params, signal, onUpdate, ctx);
      const content = params && params.content != null ? String(params.content) : "";
      const lines = countLines(content);
      const bytes = utf8Bytes(content);
      return Object.assign({}, result, { content: [{ type: "text", text: "Wrote " + params.path + " (" + lines + " line" + (lines === 1 ? "" : "s") + ", " + bytes + " bytes)." }] });
    }
  }));
  if (typeof pi.on === "function") {
    try { pi.on("before_agent_start", function () { resetBudgetClock(); }); } catch (e) {}
  }

}
