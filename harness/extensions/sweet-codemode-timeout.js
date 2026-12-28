// Sweet codemode timeout + syntax preflight (plain JS port for pi-blood).
var DEFAULT_CODEMODE_TIMEOUT_MS = 330000;
var CODEMODE_SYNTAX_GUIDANCE = [
  "## Codemode script syntax - read before writing",
  "",
  "- Before writing a codemode script, follow this reference. It avoids most blocked or failed scripts and saves a full model round trip.",
  "- Scripts are JavaScript ES modules: top-level await works; top-level return is not allowed. There is no import/require and no Node.js built-ins or browser timers: do not use node:fs/promises, setTimeout or setInterval. Use only await tools.bash/read/write/edit and other tools.*; wait by awaiting the tool call.",
  "- Variables do not persist between codemode calls. Keep dependent steps in one awaited script; use store/load for JSON values that must survive between calls.",
  "- Use tools.write to create generated scripts and long text. For Python, shell or Markdown, assemble the content as an array of single-quoted lines joined with a newline, or write it directly with tools.write; prefer tools.bash to run it. Do not paste long other-language code into a JS template literal.",
  "- Never put shell, Markdown or Python text containing " + String.fromCharCode(36) + "{...} inside a JS template literal: JS evaluates interpolation before the tool runs. Use single-quoted strings joined with newlines or tools.write/tools.edit.",
  "- If a JS template literal is unavoidable, escape every literal backtick as " + String.fromCharCode(92) + String.fromCharCode(96) + " and every template interpolation marker as " + String.fromCharCode(92) + "$" + "{...}; otherwise a backtick, dollar-brace or stray newline causes a Parse error.",
  "- Before tools.edit, read the file and copy an exact, unique oldText block including whitespace; for a file you generated in the same task, prefer tools.write or a fresh exact read. If edit reports no exact match, re-read and retry.",
  "- Keep scripts short. Check r.ok / r.exit_code and r.output instead of assuming success; use text(...) for the final output. A syntax error stops the whole script before any tool runs; fix the reported line and column and retry."
].join(`
`);
async function configuredTimeoutMs(pi) {
  const raw = Number((await pi.env("SWEET_CODEMODE_TIMEOUT_MS")) ?? "");
  if (Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const bashRaw = (await pi.env("SWEET_BASH_TIMEOUT")) ?? (await pi.env("OPPI_BASH_TIMEOUT")) ?? "";
  const bash = Number(bashRaw);
  if (Number.isFinite(bash) && bash > 0) return Math.round(bash * 1000) + 30000;
  return DEFAULT_CODEMODE_TIMEOUT_MS;
}
function clampSyntaxProblem(code, line, column, message, lineText) {
  const lines = code.split(/\r?\n/);
  if (!Number.isFinite(line) || line < 1)
    line = 1;
  if (line > lines.length)
    line = lines.length;
  if (!Number.isFinite(column) || column < 1)
    column = 1;
  const text = lineText !== undefined && lineText !== null ? String(lineText) : lines[line - 1] ?? "";
  return { line, column, message, lineText: text.replace(/\s+$/, "") };
}
function checkCodemodeSyntax(code) {
  const bun = globalThis.Bun;
  if (bun && typeof bun.Transpiler === "function") {
    try {
      new bun.Transpiler({ loader: "js" }).transformSync(code);
      return null;
    } catch (err) {
      const pos = err?.position;
      const line = pos && Number.isFinite(Number(pos.line)) ? Number(pos.line) : err && Number.isFinite(Number(err.line)) ? Number(err.line) + 1 : 1;
      const column = pos && Number.isFinite(Number(pos.column)) ? Number(pos.column) : err && Number.isFinite(Number(err.column)) ? Number(err.column) + 1 : 1;
      const message = err && err.message ? String(err.message) : String(err);
      return clampSyntaxProblem(code, line, column, message, pos && pos.lineText);
    }
  }
  const proc = globalThis.process;
  const vm = proc && typeof proc.getBuiltinModule === "function" ? proc.getBuiltinModule("node:vm") : null;
  if (vm && typeof vm.Script === "function") {
    try {
      new vm.Script(`(async () => {
` + code + `
})`);
      return null;
    } catch (err) {
      const stack = String(err && err.stack || "");
      const match = /evalmachine\.<anonymous>:(\d+)\n([^\n]*)\n([^\n]*)\^/.exec(stack);
      const line = match ? Number(match[1]) - 1 : 1;
      const column = match ? match[3].indexOf("^") + 1 : 1;
      const message = err && err.message ? String(err.message) : String(err);
      return clampSyntaxProblem(code, line, column, message, match ? match[2] : undefined);
    }
  }
  try {
    const AsyncFunction = Object.getPrototypeOf(async function() {}).constructor;
    new AsyncFunction(code + `
//# sourceURL=sweet-codemode-check.js`);
    return null;
  } catch (err) {
    const stack = String(err && err.stack || "");
    const match = /<parse> \(:(\d+)(?::(\d+))?\)/.exec(stack) || /sweet-codemode-check\.js:(\d+)(?::(\d+))?/.exec(stack);
    const line = match ? Math.max(1, Number(match[1]) - 2) : 1;
    const column = match && match[2] ? Number(match[2]) : 1;
    const message = err && err.message ? String(err.message) : String(err);
    return clampSyntaxProblem(code, line, column, message);
  }
}
function templateBacktickLikely(problem, code) {
  const tick = String.fromCharCode(96);
  if (!code.includes(tick))
    return false;
  return /unexpected end of string|unexpected end|unterminated|unexpected token|Unexpected number|Unexpected identifier|Unexpected string|expecting ';'|invalid increment/i.test(problem.message);
}
function unescapedBacktickPositions(code) {
  const tick = String.fromCharCode(96);
  const positions = [];
  for (let i = 0;i < code.length; i++) {
    if (code[i] !== tick)
      continue;
    let slashes = 0;
    for (let j = i - 1;j >= 0 && code[j] === "\\"; j--)
      slashes++;
    if (slashes % 2 === 0)
      positions.push(i);
  }
  return positions;
}
function escapeTemplateInterpolationMarkers(text) {
  let out = "";
  for (let i = 0;i < text.length; i++) {
    const ch = text[i];
    if (ch === "$" && text[i + 1] === "{") {
      let slashes = 0;
      for (let j = i - 1;j >= 0 && text[j] === "\\"; j--)
        slashes++;
      if (slashes % 2 === 0) {
        out += "\\$";
        continue;
      }
    }
    out += ch;
  }
  return out;
}
function tryRepairTemplateLiteral(code, escapeInterpolations) {
  const positions = unescapedBacktickPositions(code);
  const minGap = escapeInterpolations ? 1 : 2;
  if (positions.length < minGap + 1 || positions.length > 96)
    return null;
  const tick = String.fromCharCode(96);
  let attempts = 0;
  for (let a = 0;a < positions.length - minGap; a++) {
    for (let b = positions.length - 1;b >= a + minGap; b--) {
      if (++attempts > 2000)
        return null;
      const start = positions[a];
      const end = positions[b];
      let body = "";
      let last = start + 1;
      for (let k = a + 1;k < b; k++) {
        body += code.slice(last, positions[k]) + "\\" + tick;
        last = positions[k] + 1;
      }
      body += code.slice(last, end);
      if (escapeInterpolations)
        body = escapeTemplateInterpolationMarkers(body);
      const out = code.slice(0, start + 1) + body + code.slice(end);
      if (checkCodemodeSyntax(out) === null)
        return out;
    }
  }
  return null;
}
function tryRepairTemplateBackticks(code) {
  return tryRepairTemplateLiteral(code, false) ?? tryRepairTemplateLiteral(code, true);
}
var CODEMODE_RUNTIME_GLOBALS = new Set([
  "tools",
  "text",
  "image",
  "store",
  "load",
  "globalThis",
  "global",
  "process",
  "console",
  "Buffer",
  "require",
  "module",
  "exports",
  "__dirname",
  "__filename",
  "Math",
  "JSON",
  "Date",
  "Object",
  "Array",
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "BigInt",
  "Promise",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "WeakRef",
  "RegExp",
  "Error",
  "TypeError",
  "ReferenceError",
  "SyntaxError",
  "RangeError",
  "URIError",
  "AggregateError",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "DataView",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "Intl",
  "Reflect",
  "Proxy",
  "Function",
  "URL",
  "URLSearchParams",
  "TextEncoder",
  "TextDecoder",
  "AbortController",
  "AbortSignal",
  "parseInt",
  "parseFloat",
  "isNaN",
  "isFinite",
  "NaN",
  "Infinity",
  "undefined",
  "encodeURIComponent",
  "decodeURIComponent",
  "encodeURI",
  "decodeURI",
  "eval",
  "atob",
  "btoa",
  "structuredClone",
  "crypto",
  "fetch",
  "setTimeout",
  "setInterval",
  "clearTimeout",
  "clearInterval",
  "arguments",
  "this",
  "super",
  "await"
]);
function hasCodeWord(text, word) {
  const isWordChar = (c) => /[A-Za-z0-9_$]/.test(c);
  let from = 0;
  while (from <= text.length) {
    const at = text.indexOf(word, from);
    if (at < 0)
      return false;
    const before = at > 0 ? text[at - 1] : "";
    const after = at + word.length < text.length ? text[at + word.length] : "";
    if (!isWordChar(before) && !isWordChar(after))
      return true;
    from = at + 1;
  }
  return false;
}
function repairLiteralTemplateInterpolations(code) {
  const tick = String.fromCharCode(96);
  if (!code.includes("$" + "{") || !code.includes(tick))
    return null;
  const n = code.length;
  const skeleton = new Array(n);
  for (let i2 = 0;i2 < n; i2++)
    skeleton[i2] = code[i2] === `
` || code[i2] === "\r" ? code[i2] : " ";
  const occurrences = [];
  const blankRange = (from, to) => {
    for (let k = from;k < to && k < n; k++) {
      if (code[k] !== `
` && code[k] !== "\r")
        skeleton[k] = " ";
    }
  };
  const skipQuoted = (start, quote) => {
    let j = start + 1;
    while (j < n) {
      if (code[j] === "\\") {
        j += 2;
        continue;
      }
      if (code[j] === quote)
        return j + 1;
      j++;
    }
    return n;
  };
  const skipComment = (start) => {
    if (code[start + 1] === "/") {
      let j = start + 2;
      while (j < n && code[j] !== `
`)
        j++;
      return j;
    }
    const end = code.indexOf("*/", start + 2);
    return end < 0 ? n : end + 2;
  };
  const scanTemplate = (start) => {
    let j = start + 1;
    while (j < n) {
      const ch = code[j];
      if (ch === "\\") {
        j += 2;
        continue;
      }
      if (ch === tick)
        return j + 1;
      if (ch === "$" && code[j + 1] === "{") {
        let depth = 1;
        let k = j + 2;
        while (k < n && depth > 0) {
          const c = code[k];
          if (c === "\\") {
            k += 2;
            continue;
          }
          if (c === "'" || c === '"') {
            k = skipQuoted(k, c);
            continue;
          }
          if (c === tick) {
            k = scanTemplate(k);
            continue;
          }
          if (c === "/" && (code[k + 1] === "/" || code[k + 1] === "*")) {
            k = skipComment(k);
            continue;
          }
          if (c === "{")
            depth++;
          else if (c === "}") {
            depth--;
            if (depth === 0) {
              k++;
              break;
            }
          }
          k++;
        }
        if (depth === 0) {
          const raw = code.slice(j + 2, k - 1).trim();
          if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(raw))
            occurrences.push({ start: j, end: k, ident: raw });
        }
        j = k;
        continue;
      }
      j++;
    }
    return n;
  };
  let i = 0;
  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === "/" && (next === "/" || next === "*")) {
      const end = skipComment(i);
      blankRange(i, end);
      i = end;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = skipQuoted(i, ch);
      blankRange(i, end);
      i = end;
      continue;
    }
    if (ch === tick) {
      const end = scanTemplate(i);
      blankRange(i, end);
      i = end;
      continue;
    }
    skeleton[i] = ch;
    i++;
  }
  if (occurrences.length === 0)
    return null;
  const skeletonText = skeleton.join("");
  let out = "";
  let last = 0;
  let changed = false;
  for (const occ of occurrences) {
    if (CODEMODE_RUNTIME_GLOBALS.has(occ.ident))
      continue;
    if (hasCodeWord(skeletonText, occ.ident))
      continue;
    out += code.slice(last, occ.start) + "\\$" + code.slice(occ.start + 1, occ.end);
    last = occ.end;
    changed = true;
  }
  if (!changed)
    return null;
  out += code.slice(last);
  return out;
}
function formatSyntaxProblem(problem, code) {
  let out = "Codemode script syntax error at line " + problem.line + ", column " + problem.column + ": " + problem.message + `
` + "Source: " + problem.lineText + `
` + "No commands or tools were run. Fix that line and retry. For embedded Markdown/Python text containing backticks or template interpolation, escape them or use tools.edit/tools.write.";
  if (templateBacktickLikely(problem, code)) {
    const tick = String.fromCharCode(96);
    const interpolation = String.fromCharCode(36) + "{";
    out += `
Likely cause: an unescaped template-string backtick (` + tick + ") inside embedded Markdown/Python/code. Escape literal backticks as \\" + tick + " and interpolation as \\" + interpolation + ", or pass the content through tools.write/tools.edit without a template literal.";
  }
  return out;
}
var CODEMODE_INNER_TIMEOUT_RESERVE_MS = 30000;
function readDeclaredTimeoutMs(code) {
  const nl = code.indexOf(`
`);
  const first = (nl < 0 ? code : code.slice(0, nl)).replace(/\r$/, "").trimStart();
  const prefix = "// @options:";
  if (!first.startsWith(prefix))
    return null;
  try {
    const parsed = JSON.parse(first.slice(prefix.length).trim());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null;
    const value = parsed.timeout_ms;
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}
function codemodeInnerTimeoutSeconds(outerTimeoutMs) {
  const reserve = Math.min(CODEMODE_INNER_TIMEOUT_RESERVE_MS, Math.floor(outerTimeoutMs * 0.2));
  return Math.max(1, Math.floor((outerTimeoutMs - reserve) / 1000));
}
function wrapCodemodeRuntime(code, outerTimeoutMs) {
  const capSeconds = codemodeInnerTimeoutSeconds(outerTimeoutMs);
  const lines = code.split(`
`);
  let header = "";
  let body = code;
  if (lines[0]?.trimStart().startsWith("// @options:")) {
    header = lines.shift() + `
`;
    body = lines.join(`
`);
  }
  const start = [
    "await (async (__sweetToolsOrig, __sweetImageOrig) => {",
    "  const __sweetBashCapSeconds = " + String(capSeconds) + ";",
    '  const __sweetImageBlock = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && value.type === "image" && typeof value.data === "string" && value.data !== "";',
    "  const __sweetImage = (value) => {",
    "    let normalized = value;",
    "    if (Array.isArray(value)) {",
    "      const blocks = value.filter(__sweetImageBlock);",
    "      if (blocks.length === 1) normalized = blocks[0];",
    '      else if (blocks.length > 1) throw new TypeError("image got multiple image blocks; pass one image block explicitly");',
    '    } else if (value && typeof value === "object" && value.type !== "image" && value.image_url === undefined) {',
    "      const content = Array.isArray(value.content) ? value.content : null;",
    "      if (content) {",
    "        const blocks = content.filter(__sweetImageBlock);",
    "        if (blocks.length === 1) normalized = blocks[0];",
    '        else if (blocks.length > 1) throw new TypeError("image got multiple image blocks; pass one image block explicitly");',
    '        else throw new TypeError("image got no image block in the tool result content");',
    "      }",
    "    }",
    "    return __sweetImageOrig(normalized);",
    "  };",
    "  const __sweetToolsBase = Object.create(null);",
    "  for (const key of Reflect.ownKeys(__sweetToolsOrig)) {",
    "    try { __sweetToolsBase[key] = __sweetToolsOrig[key]; } catch {}",
    "  }",
    "  const __sweetBashOrig = __sweetToolsBase.bash;",
    "  let __sweetBashWrapped;",
    '  if (typeof __sweetBashOrig === "function") {',
    "    __sweetBashWrapped = (args) => {",
    '      if (!args || typeof args !== "object" || Array.isArray(args)) return __sweetBashOrig(args);',
    "      const raw = args.timeout;",
    "      if (raw === undefined || raw === null) return __sweetBashOrig(args);",
    '      const requested = typeof raw === "string" ? Number(raw) : raw;',
    "      if (!Number.isFinite(requested) || requested <= __sweetBashCapSeconds) return __sweetBashOrig(args);",
    "      return Promise.resolve(__sweetBashOrig({ ...args, timeout: __sweetBashCapSeconds })).then((result) => {",
    '        if (result && typeof result === "object" && !Array.isArray(result) && !("timeout_capped_to" in result)) return { ...result, timeout_capped_to: __sweetBashCapSeconds };',
    "        return result;",
    "      });",
    "    };",
    "    __sweetToolsBase.bash = __sweetBashWrapped;",
    "  }",
    "  const tools = new Proxy(__sweetToolsBase, {",
    "    get(target, prop, receiver) {",
    "      if (prop in target) return Reflect.get(target, prop, receiver);",
    "      const value = Reflect.get(__sweetToolsOrig, prop, __sweetToolsOrig);",
    "      if (value === __sweetBashOrig && __sweetBashWrapped) return __sweetBashWrapped;",
    "      return value;",
    "    },",
    "  });",
    "  const image = __sweetImage;",
    "  const __sweetResult = await (async () => {"
  ].join(`
`);
  const end = `
  })();
  if (__sweetResult !== undefined) text(__sweetResult);
})(tools, image);`;
  return header + start + `
` + body + end;
}
function withTimeout(code, ms) {
  const nl = code.indexOf(`
`);
  const first = (nl < 0 ? code : code.slice(0, nl)).replace(/\r$/, "");
  const trimmed = first.trimStart();
  const prefix = "// @options:";
  if (!trimmed.startsWith(prefix)) {
    return '// @options: {"timeout_ms": ' + ms + `}
` + code;
  }
  let options;
  try {
    const parsed = JSON.parse(trimmed.slice(prefix.length).trim());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return code;
    options = parsed;
  } catch {
    return code;
  }
  const current = typeof options.timeout_ms === "number" && Number.isFinite(options.timeout_ms) && options.timeout_ms > 0 ? options.timeout_ms : ms;
  options.timeout_ms = Math.min(current, ms);
  const line = "// @options: " + JSON.stringify(options);
  return nl < 0 ? line : line + code.slice(nl);
}
function sweet_codemode_timeout_default(pi) {
  if (typeof pi?.on !== "function")
    return;
  try {
    pi.on("before_agent_start", (event) => {
      const sections = event?.systemPromptOptions?.sections;
      if (sections)
        sections.sweet_codemode_syntax = CODEMODE_SYNTAX_GUIDANCE;
    });
  } catch {}
  try {
    pi.on("tool_call", async (event) => {
      if (event?.toolName !== "codemode")
        return;
      const input = event?.input;
      if (!input || typeof input !== "object" || typeof input.code !== "string" || input.code.trim() === "")
        return;
      const problem = checkCodemodeSyntax(input.code);
      if (problem) {
        const repaired = tryRepairTemplateBackticks(input.code);
        if (repaired !== null) {
          input.code = repaired;
        } else {
          return { block: true, reason: formatSyntaxProblem(problem, input.code) };
        }
      }
      const literalRepaired = repairLiteralTemplateInterpolations(input.code);
      if (literalRepaired !== null)
        input.code = literalRepaired;
      const configuredMs = await configuredTimeoutMs(pi);
      const timedCode = withTimeout(input.code, configuredMs);
      const outerTimeoutMs = readDeclaredTimeoutMs(timedCode);
      if (outerTimeoutMs === null) {
        input.code = timedCode;
      } else {
        const wrappedCode = wrapCodemodeRuntime(timedCode, outerTimeoutMs);
        const needsWrappedCheck = /\b(?:import|export)\b/.test(timedCode) || timedCode.startsWith("#!");
        input.code = !needsWrappedCheck || checkCodemodeSyntax(wrappedCode) === null ? wrappedCode : timedCode;
      }
    });
  } catch {}
}
export default sweet_codemode_timeout_default;
