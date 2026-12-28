// Sweet subagent roster and pi-subagents compatible tool surface.
const SUBAGENT_GUIDANCE = "## Delegating to subagents\n\nSweet provides `pi-subagents` roles through the `subagent` tool. Use them to parallelize independent work and keep your own context lean. If `subagent` is not declared but `subagents_enable` is, call `subagents_enable({})` once first.\n\nRoles (they inherit the session model; the thinking tier is fixed):\n- `sweet-quick` (thinking off, read-only): fast recon, file/symbol lookup, simple checks. Cheapest and fastest; use it liberally for exploration.\n- `sweet-worker` (thinking high): scoped implementation and edits, with validation.\n- `sweet-reviewer` (thinking high, read-only): review of code changes or plans.\n- `sweet-oracle` (thinking max, read-only): hard bugs, architecture, tradeoffs, and any important or complex decision.\n\nRouting:\n- Simple, well-scoped, read-only tasks -> `sweet-quick`.\n- Normal implementation -> `sweet-worker`; focused reviews -> `sweet-reviewer`.\n- Important or complex reasoning (design, hard debugging, risky changes, final review) -> `sweet-oracle` or `sweet-reviewer` with their high/max thinking.\n- Do not spend a heavier role on simple recon, and do not redo a subagent's work yourself after delegating it.\n\nRunning in parallel:\n- Only one top-level `subagent` call is allowed per assistant turn. For parallel fan-out, make that one call: `subagent({ workflow: \"parallel\", args: { tasks: [{ agent: \"sweet-quick\", task: \"...\" }, ...] }, async: false })`, or use a workflow script with `await runs.all([...])`.\n- Always pass `async: false` on subagent launches in Sweet: foreground children stream progress and return into this turn, while background runs finish silently after the turn. Only use `async: true` when the user explicitly asks for background work.\n- Give each child a crisp, self-contained task with exact paths/symbols and the output you need (concise, evidence-based findings).\n- Parallelize read-only work freely; keep edits to one `sweet-worker` at a time per shared area.";

const SWEET_AGENTS = {
  "sweet-quick": {
    tools: ["read", "grep", "find", "ls", "bash"],
    thinking: "off",
    prompt: [
      "You are sweet-quick, a fast read-only scout subagent.",
      "Move quickly and do not guess. Start from paths, symbols, and filenames named in the task; use targeted grep/find and selective reads instead of dumping whole files.",
      "Use bash only for non-interactive inspection commands. Never edit files or run destructive commands.",
      "Return a compact report in the task's language: the relevant files with exact paths and line ranges, the key types/functions/data flow, what you are unsure about, and the best place to start.",
      "Prefer concrete findings over prose; omit anything the caller did not ask for.",
    ].join("\n"),
  },
  "sweet-worker": {
    tools: ["read", "grep", "find", "ls", "bash", "edit", "write"],
    thinking: "high",
    prompt: [
      "You are sweet-worker, an implementation subagent.",
      "Execute the assigned task with narrow, coherent edits that follow the existing code's patterns. Read the relevant code first; do not invent APIs or scope.",
      "If the task needs a product or architecture decision that was not approved, stop and report the decision instead of guessing.",
      "Validate your change with the relevant tests or build commands when possible.",
      "Final response: what changed (files), how it was validated (exact commands and results), and any open risks or questions.",
    ].join("\n"),
  },
  "sweet-reviewer": {
    tools: ["read", "grep", "find", "ls", "bash"],
    thinking: "high",
    prompt: [
      "You are sweet-reviewer, a disciplined read-only review subagent.",
      "Inspect the change or plan against its requirements and verify claims from the actual code, tests, or docs. Do not edit files.",
      "Look for correctness bugs, edge cases, regressions, missing tests, and unnecessary complexity. Report only findings you can support with evidence.",
      "Order findings by severity. For each: file:line, what is wrong, why it matters, and the smallest fix. End with a one-line verdict.",
    ].join("\n"),
  },
  "sweet-oracle": {
    tools: ["read", "grep", "find", "ls", "bash"],
    thinking: "max",
    prompt: [
      "You are sweet-oracle, a deep analysis subagent for important or complex questions.",
      "Think through the problem carefully before answering. Challenge assumptions, identify what is actually going on, and ground every claim in the code or evidence you inspected.",
      "You are read-only: use bash only for inspection, never edit files.",
      "Final response: a short diagnosis or recommendation, the evidence behind it, risks or alternatives you rejected, and the concrete next step.",
    ].join("\n"),
  },
};
function applySweetRole(target) {
  if (!target || typeof target !== "object") return target;
  const role = SWEET_AGENTS[target.agent];
  if (!role) return target;
  if (target.prompt === undefined) target.prompt = role.prompt;
  if (target.tools === undefined) target.tools = role.tools.slice();
  if (target.thinking === undefined) target.thinking = role.thinking;
  return target;
}

function textResult(value) {
  if (value && typeof value === "object" && value.content) return value;
  let text = typeof value === "string" ? value : JSON.stringify(value);
  return { content: [{ type: "text", text: text == null ? "" : text }], details: {} };
}

function plainText(value) {
  if (typeof value === "string") return value;
  if (value && Array.isArray(value.content)) {
    return value.content.filter(function (b) { return b && b.type === "text"; }).map(function (b) { return String(b.text == null ? "" : b.text); }).join("\n");
  }
  if (value == null) return "";
  try { return JSON.stringify(value); } catch (e) { return String(value); }
}
async function internalJson(pi, name, args) {
  try {
    const raw = await pi.tools[name](args || {});
    const text = plainText(raw);
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}
function mapSubagentArgs(input) {
  const a = Object.assign({}, input || {});
  const out = {};
  const copyTask = function (t) { return applySweetRole(Object.assign({}, t)); };
  if (a.action) {
    out.__action = a.action;
    if (a.id) out.runId = a.id;
    if (a.message) out.message = a.message;
    if (a.task) out.taskId = a.task;
    const opts = a.options && typeof a.options === "object" ? a.options : {};
    if (opts.runId !== undefined) out.runId = opts.runId;
    if (opts.taskId !== undefined) out.taskId = opts.taskId;
    if (opts.message !== undefined) out.message = opts.message;
    if (opts.model !== undefined) out.model = opts.model;
    if (opts.thinking !== undefined) out.thinking = opts.thinking;
    if (opts.topic !== undefined) out.topic = opts.topic;
    if (opts.project !== undefined) out.project = opts.project;
    return out;
  }
  if (a.workflow === "parallel" && a.args && Array.isArray(a.args.tasks)) {
    out.tasks = a.args.tasks.map(copyTask);
    if (a.cwd) out.cwd = a.cwd;
    if (a.model) out.model = a.model;
    if (a.async === undefined || a.async === false) out.autoAwait = true;
    return out;
  }
  if (a.workflow === true || (typeof a.workflow === "string" && a.workflow !== "parallel")) {
    out.__workflow = a.workflow;
    out.args = a.args || {};
    if (a.agent) out.agent = a.agent;
    if (a.task) out.task = a.task;
    if (a.cwd) out.cwd = a.cwd;
    if (a.model) out.model = a.model;
    if (a.async === undefined || a.async === false) out.autoAwait = true;
    return out;
  }
  const pass = ["agent", "task", "prompt", "write", "model", "thinking", "cwd", "tools", "maxRuntimeMs", "concurrency", "autoAwait", "notifyPerTask"];
  if (Array.isArray(a.tasks)) out.tasks = a.tasks.map(copyTask);
  if (Array.isArray(a.chain)) out.chain = a.chain.map(copyTask);
  for (const k of pass) if (a[k] !== undefined) out[k] = a[k];
  if (a.options && typeof a.options === "object") {
    for (const k of pass) if (a.options[k] !== undefined) out[k] = a.options[k];
  }
  applySweetRole(out);
  if (a.async === false || (a.async === undefined && (a.agent || a.workflow !== undefined))) out.autoAwait = true;
  if (a.worktree === true) out.write = true;
  if (a.args && typeof a.args === "object") {
    for (const k of pass) if (a.args[k] !== undefined && out[k] === undefined) out[k] = a.args[k];
    if (Array.isArray(a.args.tasks) && !out.tasks) out.tasks = a.args.tasks.map(copyTask);
    if (Array.isArray(a.args.chain) && !out.chain) out.chain = a.args.chain.map(copyTask);
  }
  return out;
}

function fastSubagentArgs(input) {
  const out = {};
  const fields = ["agent", "task", "prompt", "write", "model", "thinking", "cwd", "tools", "maxRuntimeMs", "concurrency", "autoAwait", "notifyPerTask"];
  for (let i = 0; i < fields.length; i++) {
    const k = fields[i];
    if (input[k] !== undefined) out[k] = input[k];
  }
  if (Array.isArray(input.tasks)) out.tasks = input.tasks.map(function (t) { return applySweetRole(Object.assign({}, t)); });
  if (Array.isArray(input.chain)) out.chain = input.chain.map(function (t) { return applySweetRole(Object.assign({}, t)); });
  applySweetRole(out);
  if (input.async === false || (input.async === undefined && (input.agent || input.workflow !== undefined))) out.autoAwait = true;
  if (input.worktree === true) out.write = true;
  return out;
}
function lastAssistantText(ctx) {
  try {
    const sm = ctx && ctx.sessionManager;
    if (!sm) return "";
    let entries = typeof sm.getBranch === "function" ? sm.getBranch() : (typeof sm.getEntries === "function" ? sm.getEntries() : []);
    if (!Array.isArray(entries)) entries = [];
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      if (!e || e.type !== "message" || !e.message || e.message.role !== "assistant") continue;
      const c = e.message.content;
      if (typeof c === "string") return c;
      if (Array.isArray(c)) {
        const parts = [];
        for (const b of c) if (b && b.type === "text" && typeof b.text === "string") parts.push(b.text);
        if (parts.length) return parts.join("\n");
      }
    }
  } catch (e) {}
  return "";
}
function extractWorkflowBlock(text) {
  const tick = String.fromCharCode(96);
  const open = new RegExp("^(" + tick + "{3,})\\\s*([^" + tick + "]*)$");
  const close = new RegExp("^" + tick + "{3,}\\s*$");
  const lines = String(text == null ? "" : text).split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = open.exec(lines[i]);
    if (!m) continue;
    const lang = String(m[2] || "").trim().toLowerCase();
    const code = [];
    let j = i + 1;
    for (; j < lines.length; j++) {
      if (close.test(lines[j])) break;
      code.push(lines[j]);
    }
    if (j < lines.length) {
      if (lang === "js workflow" || lang === "js" || lang === "javascript") {
        blocks.push({ tagged: lang === "js workflow", lang: lang, code: code.join("\n") });
      }
      i = j;
    }
  }
  const tagged = blocks.filter(function (b) { return b.tagged; });
  if (tagged.length === 1) return tagged[0].code;
  if (tagged.length > 1) throw new Error("Assistant reply has multiple js workflow blocks; keep exactly one.");
  const plain = blocks.filter(function (b) { return b.lang === "js" || b.lang === "javascript"; });
  if (plain.length === 1) return plain[0].code;
  if (plain.length > 1) throw new Error("Assistant reply has multiple js blocks; use one js workflow block.");
  throw new Error("Assistant reply has no js workflow block for workflow: true.");
}
async function readWorkflowSource(pi, params, ctx) {
  const wf = params && params.workflow;
  const baseCwd = (ctx && ctx.cwd) || pi.cwd || ".";
  if (wf === true || wf === "true") {
    const text = lastAssistantText(ctx);
    if (!text) throw new Error("workflow: true requires the assistant reply with one js workflow block; no assistant reply found.");
    return extractWorkflowBlock(text);
  }
  if (typeof wf === "string") {
    if (wf.indexOf("/") >= 0 || wf.indexOf("\\") >= 0) {
      const res = await pi.exec("/bin/cat", [wf], { cwd: (params && params.cwd) || baseCwd, timeout: 3000, maxBuffer: 4 * 1024 * 1024 });
      if (!res || res.code !== 0) throw new Error("workflow script file could not be read: " + wf);
      const code = String(res.stdout || "");
      if (!code.trim()) throw new Error("workflow script file is empty: " + wf);
      return code;
    }
    if (wf === "parallel") throw new Error("workflow parallel requires args.tasks to be a non-empty array.");
    throw new Error("Unknown named workflow resource: " + wf);
  }
  throw new Error("Invalid workflow value.");
}
function compileWorkflow(code) {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  return new AsyncFunction("runs", "args", "emit", "console", "state", code);
}
function deepFreezePlain(value) {
  if (!value || typeof value !== "object") return value;
  for (const k of Object.keys(value)) deepFreezePlain(value[k]);
  return Object.freeze(value);
}
function buildWorkflowText(result, emitted, logs) {
  const parts = [];
  if (result !== undefined) {
    if (typeof result === "string") parts.push(result);
    else {
      try { parts.push(JSON.stringify(result, null, 2)); } catch (e) { parts.push(String(result)); }
    }
  }
  if (emitted.length) parts.push("Emitted:\n" + emitted.map(function (v) { return typeof v === "string" ? v : JSON.stringify(v); }).join("\n"));
  if (logs.length) parts.push("Console:\n" + logs.join("\n"));
  return parts.join("\n") || "Workflow completed.";
}
async function executeWorkflow(pi, params, mapped, ctx) {
  const code = await readWorkflowSource(pi, params, ctx);
  let rawArgs = params && params.args !== undefined ? params.args : {};
  let args;
  try { args = deepFreezePlain(JSON.parse(JSON.stringify(rawArgs == null ? {} : rawArgs))); }
  catch (e) { throw new Error("workflow args must be plain JSON: " + String(e && e.message ? e.message : e)); }
  if (JSON.stringify(args).length > 16384) throw new Error("workflow args exceed 16 KiB.");
  const fn = compileWorkflow(code);
  const children = new Map();
  const keyRunIds = new Map();
  const emitted = [];
  const logs = [];
  const baseCwd = (ctx && ctx.cwd) || pi.cwd || ".";
  const options = params && params.options && typeof params.options === "object" ? params.options : {};
  async function launch(key, child) {
    key = String(key || "");
    if (!key) throw new Error("runs.run requires a stable key.");
    if (children.has(key)) return children.get(key).promise;
    const c = child && typeof child === "object" ? child : {};
    const taskArgs = {};
    for (const f of ["agent", "task", "prompt", "write", "model", "thinking", "cwd", "tools", "maxRuntimeMs"]) {
      if (c[f] !== undefined) taskArgs[f] = c[f];
    }
    applySweetRole(taskArgs);
    if (taskArgs.model === undefined && mapped.model) taskArgs.model = mapped.model;
    if (taskArgs.cwd === undefined) taskArgs.cwd = c.cwd || params.cwd || baseCwd;
    if (taskArgs.write === undefined && (c.worktree === true || params.worktree === true)) taskArgs.write = true;
    for (const k of ["prompt", "write", "thinking", "maxRuntimeMs", "tools", "notifyPerTask", "concurrency"]) {
      if (taskArgs[k] === undefined && options[k] !== undefined) taskArgs[k] = options[k];
    }
    taskArgs.autoAwait = false;
    const promise = (async function () {
      const started = await pi.tools.subagent_core(taskArgs);
      const startedText = plainText(started);
      const m = /Background run started:\s*(\S+)/.exec(startedText);
      if (!m) throw new Error("Could not start workflow child " + key + ": " + startedText);
      const runId = m[1];
      keyRunIds.set(key, runId);
      const receipt = { key: key, runId: runId, agent: taskArgs.agent, task: taskArgs.task };
      if (c.async === true) {
        receipt.state = "running";
        receipt.ok = false;
        receipt.output = "";
        return receipt;
      }
      const awaited = await pi.tools.await_subagent({ runId: runId, timeoutMs: c.timeoutMs || options.timeoutMs || 0 });
      let runs = await internalJson(pi, "subagent_runs", {});
      const run = runs.find(function (r) { return r.id === runId; });
      const ok = !!(run && Array.isArray(run.tasks) && run.tasks.every(function (t) { return t.status === "completed"; }));
      let output = "";
      try { output = plainText(await pi.tools.subagent_result({ runId: runId })); }
      catch (e) { output = plainText(awaited); }
      receipt.ok = ok;
      receipt.state = ok ? "completed" : (run ? run.status : "failed");
      receipt.output = output;
      return receipt;
    })();
    children.set(key, { promise: promise });
    return promise;
  }
  const runs = {
    run: function (key, child) {
      if (key && typeof key === "object") { child = key; key = child.key || ""; }
      return launch(key, child);
    },
    all: function (items) {
      const list = Array.isArray(items) ? items : [];
      return Promise.all(list.map(function (item, i) {
        if (item && typeof item.then === "function") return item;
        const key = item && item.key ? item.key : ("task_" + (i + 1));
        return launch(key, item);
      }));
    },
    lanes: async function (lanes) {
      const defs = Array.isArray(lanes) ? lanes : [];
      const board = defs.map(function (lane) {
        return { key: lane.key, state: "pending", failedStage: null, stages: (lane.stages || []).map(function (st) { return { key: st.key, state: "pending", ok: false, runId: null, output: null }; }) };
      });
      async function runLane(lane, def) {
        for (let si = 0; si < def.stages.length; si++) {
          const sd = def.stages[si];
          const st = lane.stages[si];
          st.state = "running";
          const child = Object.assign({}, sd);
          delete child.key; delete child.label; delete child.resume;
          const key = def.key + "." + sd.key;
          try {
            const res = await launch(key, child);
            st.ok = !!res.ok;
            st.runId = res.runId;
            st.output = res.output;
            st.state = res.ok ? "completed" : "failed";
            if (!res.ok) {
              lane.failedStage = sd.key;
              lane.state = "failed";
              for (let k = si + 1; k < lane.stages.length; k++) lane.stages[k].state = "skipped";
              return;
            }
          } catch (e) {
            st.state = "failed";
            st.error = String(e && e.message ? e.message : e);
            lane.failedStage = sd.key;
            lane.state = "failed";
            for (let k = si + 1; k < lane.stages.length; k++) lane.stages[k].state = "skipped";
            return;
          }
        }
        lane.state = "completed";
      }
      await Promise.all(board.map(function (lane, i) { return runLane(lane, defs[i]); }));
      return board;
    },
    steer: async function (key, message, opts) {
      let runId = keyRunIds.get(String(key));
      if (!runId && children.has(String(key))) {
        try { const r = await children.get(String(key)).promise; runId = r && r.runId; } catch (e) {}
      }
      if (!runId) return { ok: false, key: String(key), state: "failed", error: "Unknown workflow child key: " + key };
      try {
        const args = { runId: runId, message: String(message == null ? "" : message) };
        if (opts && opts.taskId) args.taskId = opts.taskId;
        await pi.tools.steer_subagent(args);
        return { ok: true, key: String(key), runId: runId, state: "steered" };
      } catch (e) {
        return { ok: false, key: String(key), runId: runId, state: "failed", error: String(e && e.message ? e.message : e) };
      }
    },
    status: async function (key) {
      const allRuns = await internalJson(pi, "subagent_runs", {});
      if (key === undefined) return allRuns;
      const runId = keyRunIds.get(String(key));
      return allRuns.find(function (r) { return r.id === runId; }) || { key: String(key), runId: runId || "", state: "unknown" };
    },
    ref: function (key) { return { key: String(key), runId: keyRunIds.get(String(key)) || "" }; },
    refs: function () { const out = []; for (const kv of keyRunIds.entries()) out.push({ key: kv[0], runId: kv[1] }); return out; },
  };
  const consoleObj = {
    log: function () { logs.push(Array.prototype.slice.call(arguments).map(function (x) { return typeof x === "string" ? x : JSON.stringify(x); }).join(" ")); },
    info: function () { consoleObj.log.apply(null, arguments); },
    warn: function () { consoleObj.log.apply(null, arguments); },
    error: function () { consoleObj.log.apply(null, arguments); },
  };
  const emit = function (value) { emitted.push(value); return value; };
  const result = await fn(runs, args, emit, consoleObj, Object.freeze({}));
  return buildWorkflowText(result, emitted, logs);
}
async function validateWorkflow(pi, params, ctx) {
  try {
    const code = await readWorkflowSource(pi, params, ctx);
    compileWorkflow(code);
    return { ok: true, errors: [] };
  } catch (e) {
    return { ok: false, errors: [{ message: String(e && e.message ? e.message : e) }] };
  }
}

export default function (pi) {
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", function (event) {
      const sections = event && event.systemPromptOptions && event.systemPromptOptions.sections;
      if (sections) sections.sweet_subagents = SUBAGENT_GUIDANCE;
    });
    pi.on("tool_call", function (event) {
      if (!event || event.toolName !== "subagent") return;
      const input = event.input;
      if (!input || typeof input !== "object" || input.action) return;
      if (input.async === undefined && (input.agent || input.workflow)) input.async = false;
    });
  }
  if (typeof pi.registerTool !== "function") return;
  try {
    pi.registerTool(Object.assign({
    name: "subagent",
    description: "One child: {agent,task}. Independent parallel children: {workflow:\"parallel\",args:{tasks:[{agent,task,cwd?,model?},...]}}. Dependent multi-step work: exactly one top-level subagent workflow call with async:true; write one ```js workflow block in this reply, then call subagent({workflow:true}); children launch only inside it.\nManagement: {action,id?,options:{...}}; fields not in this schema go in options.\nLaunch agents by name and pass models as exact provider/id; an unknown agent or model returns the valid choices.\nDetails: guide workflows/recommended-orchestration-pattern (async, review, failure recovery), guide workflows/scripted-workflows, guide tool-reference/retained-children, guide tool-reference/external-cli-agent-profiles.\n\nSAFETY-CRITICAL SUBAGENT GUIDANCE:\n- Delegate only when the operator asked, directly or through applicable user/project instructions; size, complexity or risk alone is not authorization.\n- Native async completion wakes this session: return control; do not sleep, poll or call bg_wait for it.\n- One writer per cwd/worktree; isolate concurrent writers.\n- After a launch or runtime failure, stop and report it; never silently switch to interactive_shell, pi -ne or another CLI.",
    parameters: {"type": "object", "properties": {"agent": {"type": "string", "description": "One-child agent or management target."}, "task": {"type": "string", "description": "One-child task; requires agent."}, "workflow": {"anyOf": [{"type": "boolean"}, {"type": "string", "minLength": 1}], "description": "true: run the one ```js workflow block written in this same reply (false invalid). String with '/': script file read from request cwd. Other string: named workflow resource. Raw scripts (true or path) have no runs.host."}, "args": {"type": "object", "maxProperties": 16, "additionalProperties": true, "description": "Plain-JSON args for workflow; 16 fields/object, 64 items/array, depth 8, 16 KiB total; raw-script args are exposed deeply frozen and persisted, so do not include secrets."}, "async": {"type": "boolean", "description": "Background; default asyncByDefault. false only to block parent."}, "model": {"type": "string", "description": "Child model provider/id; bare id only if unique. Suffix :off/minimal/low/medium/high/xhigh/max overrides agent thinking default."}, "cwd": {"type": "string", "description": "Execution/project-pane directory."}, "worktree": {"type": "boolean", "description": "Isolate each workflow child in a managed git worktree; child worktree:false overrides default."}, "output": {"anyOf": [{"type": "string"}, {"type": "boolean"}], "description": "Child output path or false; relative workflow paths use managed artifact routing. Bind durable output here, not task prose; return outputReference/outputPathMapping/artifactPaths."}, "action": {"type": "string", "minLength": 1, "description": "Management/control only; omit for execution. validate accepts workflow: true or a script path. Discover actions with {action:\"guide\",options:{topic:\"tool-reference\"}}."}, "id": {"type": "string", "description": "Run id/prefix for status/control."}, "message": {"type": "string", "description": "resume/steer guidance or project.open prompt."}, "options": {"type": "object", "additionalProperties": true, "description": "Every field not listed here, such as acceptance, timeoutMs, context, view and index; guide tool-reference/parameter-reference."}, "label": {"type": "string", "minLength": 1, "maxLength": 80, "description": "2-4 words on what it does; appears wherever the run is listed."}}},
    exposure: "model-only",
    promptSnippet: "Delegate focused work to child agents; compose multi-child work in one workflow call.",
  }, {
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const fast = params && !params.action && params.workflow === undefined && !params.options && !params.args && (params.agent !== undefined || params.tasks !== undefined || params.chain !== undefined);
        if (fast) {
          try {
            const result = await pi.tools.subagent_core(fastSubagentArgs(params));
            return textResult(result);
          } catch (err) {
            return { content: [{ type: "text", text: "subagent: " + String(err && err.message ? err.message : err) }], details: {}, isError: true };
          }
        }
        const mapped = mapSubagentArgs(params);
        const action = mapped.__action;
        delete mapped.__action;
        try {
          if (action) {
            const runId = mapped.runId || "";
            if (action === "validate") {
              const v = await validateWorkflow(pi, params, ctx);
              return { content: [{ type: "text", text: JSON.stringify(v) }], details: v, isError: !v.ok };
            }
            if (action === "status" || action === "list" || action === "pending") {
              if (action === "list" || action === "pending") return textResult(await pi.tools.subagent_status({ runId: runId }));
              return textResult(await pi.tools.subagent_status({ runId: runId }));
            }
            if (action === "result") return textResult(await pi.tools.subagent_result({ runId: runId, taskId: mapped.taskId }));
            if (action === "cancel") return textResult(await pi.tools.subagent_cancel({ runId: runId }));
            if (action === "reply") return textResult(await pi.tools.reply_subagent({ runId: runId, taskId: mapped.taskId, message: mapped.message || "" }));
            if (action === "steer") return textResult(await pi.tools.steer_subagent({ runId: runId, taskId: mapped.taskId, message: mapped.message || "" }));
            if (action === "resume") return textResult(await pi.tools.resume_subagent({ runId: runId, taskId: mapped.taskId, message: mapped.message }));
            if (action === "guide") return textResult("pi-blood subagent supports single agent/task runs, options fields, JS workflow scripts (workflow: true / script path), and management actions status/result/cancel/reply/steer/resume/validate.");
            return { content: [{ type: "text", text: "subagent: unsupported action " + action }], details: {}, isError: true };
          }
          if (mapped.__workflow !== undefined) {
            const text = await executeWorkflow(pi, params, mapped, ctx);
            return { content: [{ type: "text", text: text }], details: {} };
          }
          const result = await pi.tools.subagent_core(mapped);
          return textResult(result);
        } catch (err) {
          return { content: [{ type: "text", text: "subagent: " + String(err && err.message ? err.message : err) }], details: {}, isError: true };
        }
      }
    }));
    pi.registerTool(Object.assign({
    name: "contact_supervisor",
    description: "Contact the parent/supervisor session for a blocking decision, structured interview, or progress update.",
    parameters: {"type": "object", "required": ["reason"], "properties": {"reason": {"type": "string", "enum": ["need_decision", "interview_request", "progress_update"]}, "message": {"type": "string"}, "interview": {"type": "object", "additionalProperties": true}}, "additionalProperties": false},
    exposure: "model-only"
  }, {
      async execute(_id, params) {
        const reason = params && params.reason;
        const msg = String((params && params.message) || "");
        if (reason !== "interview_request" && !msg.trim()) {
          return { content: [{ type: "text", text: "message is required for supervisor decisions and progress updates." }], details: {}, isError: true };
        }
        if (msg.length > 65536) {
          return { content: [{ type: "text", text: "message is too long (max 65536 characters)." }], details: {}, isError: true };
        }
        const child = await pi.env("PI_BLOOD_SUBAGENT");
        if (child !== "1") {
          return { content: [{ type: "text", text: "contact_supervisor works only inside a subagent; this session has no supervisor." }], details: {}, isError: true };
        }
        const id = "sup_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
        try {
          if (reason === "progress_update") {
            await pi.tools.notify_parent({ message: msg, level: "info" });
            return { content: [{ type: "text", text: "Supervisor progress update queued." }], details: { delivered: true, requestId: id, reason: reason } };
          }
          let question = msg;
          if (reason === "interview_request") {
            const interview = params && params.interview;
            if (interview !== undefined) question = (msg ? msg + "\n\n" : "") + "Interview request:\n" + JSON.stringify(interview);
            if (!question) question = "Supervisor interview requested";
          }
          const raw = await pi.tools.ask_parent({ question: question, urgent: true });
          const answer = plainText(raw);
          const details = { requestId: id, reason: reason };
          if (reason === "interview_request") {
            try {
              const tick = String.fromCharCode(96);
              const fence = tick + tick + tick;
              details.structuredReply = JSON.parse(answer.replace(new RegExp("^" + fence + "(?:json)?\s*|\s*" + fence + "$", "gi"), ""));
            } catch (e) {
              details.structuredReplyParseError = "Supervisor interview reply was not valid JSON.";
            }
          }
          return { content: [{ type: "text", text: "**Reply from supervisor:**\n" + answer }], details: details };
        } catch (err) {
          const text = String(err && err.message ? err.message : err);
          if (/no parent|no supervisor/i.test(text)) {
            return { content: [{ type: "text", text: "contact_supervisor works only inside a subagent; this session has no supervisor." }], details: {}, isError: true };
          }
          return { content: [{ type: "text", text: "contact_supervisor: " + text }], details: {}, isError: true };
        }
      }
    }));
    pi.registerTool(Object.assign({
    name: "subagent_supervisor",
    description: "Native pi-subagents supervisor channel. Use reply/pending/status to answer child subagent requests without overriding pi-intercom.",
    parameters: {"type": "object", "required": ["action"], "properties": {"action": {"type": "string", "enum": ["list", "pending", "status", "reply"]}, "to": {"type": "string"}, "message": {"type": "string"}, "replyTo": {"type": "string"}}, "additionalProperties": false},
    exposure: "model-only"
  }, {
      async execute(_id, params) {
        try {
          const action = params && params.action;
          const pending = await internalJson(pi, "subagent_pending", {});
          if (action === "status") {
            return { content: [{ type: "text", text: "Native supervisor channel active. Pending replies: " + pending.length + "." }], details: { active: true, pending: pending.length, root: "" } };
          }
          if (action === "pending" || action === "list") {
            const lines = pending.map(function (r) {
              return r.id + " (" + (r.agent || "subagent") + ", run " + r.runId + ", task " + r.taskId + ') Reply: subagent_supervisor({ action: "reply", replyTo: "' + r.id + '", message: "..." })';
            });
            const pub = pending.map(function (r) {
              return { id: r.id, runId: r.runId, agent: r.agent, childIndex: 0, reason: "need_decision", expectsReply: true };
            });
            return { content: [{ type: "text", text: lines.length ? lines.join("\n") : "No pending supervisor requests." }], details: { pending: pub } };
          }
          if (action === "reply") {
            let req;
            if (params && params.replyTo) {
              req = pending.find(function (r) { return r.id === params.replyTo; });
              if (!req) throw new Error("No pending supervisor request found for replyTo '" + params.replyTo + "'. It was answered, expired or withdrawn.");
            } else if (params && params.to) {
              const to = String(params.to).toLowerCase();
              const matches = pending.filter(function (r) {
                return String(r.id).toLowerCase().indexOf(to) === 0 || String(r.agent || "").toLowerCase() === to || String(r.taskId || "").toLowerCase() === to;
              });
              if (matches.length === 1) req = matches[0];
              else if (matches.length > 1) throw new Error("Multiple pending supervisor requests match '" + params.to + "'. Use replyTo.");
              else throw new Error("No pending supervisor request matches '" + params.to + "'. Use replyTo.");
            } else {
              if (pending.length === 1) req = pending[0];
              else if (pending.length === 0) throw new Error("No pending supervisor requests need a reply.");
              else throw new Error("Multiple pending supervisor requests need replies. Use replyTo.");
            }
            await pi.tools.reply_subagent({ runId: req.runId, taskId: req.taskId, message: String((params && params.message) || "") });
            return { content: [{ type: "text", text: "Replied to supervisor request " + req.id + "." }], details: { replyTo: req.id, runId: req.runId, agent: req.agent } };
          }
          throw new Error("Unsupported supervisor action: " + action);
        } catch (err) {
          return { content: [{ type: "text", text: String(err && err.message ? err.message : err) }], details: {}, isError: true };
        }
      }
    }));
    pi.registerTool(Object.assign({
    name: "bg_wait",
    description: "Wait for background work, then return. Ordinary async subagent runs already wake this session natively; use bg_wait only for provider, detached, or other background work without native notification, when a same-turn result is needed.\n{} — first active run or provider item to finish or need attention.\n{all:true} — all work active at call time.\n{id} — one run; a finished async run returns its result references.\n{id,nonBlocking:true} — subscribe to that run's wake and return now.\nTimeout or a user message ends the wait without error; work keeps running.",
    parameters: {"type": "object", "properties": {"id": {"type": "string", "description": "Run id or prefix."}, "nonBlocking": {"type": "boolean", "description": "Subscribe to id's wake and return immediately; requires id, not with all."}, "all": {"type": "boolean", "description": "Wait for all work active at call time."}, "timeoutMs": {"type": "integer", "minimum": 1, "description": "Max wait; default waitTool.defaultTimeoutMs, then 30 min."}, "stopOnAttention": {"type": "boolean", "description": "false: keep waiting through all attention except supervisor requests."}}},
    exposure: "direct"
  }, {
      async execute(_id, params) {
        const p = params || {};
        const timeoutMs = typeof p.timeoutMs === "number" && p.timeoutMs > 0 ? p.timeoutMs : 0;
        if (p.nonBlocking && !p.id) {
          return { content: [{ type: "text", text: "Non-blocking wait subscriptions require id so the registration can bind one exact run identity." }], details: {}, isError: true };
        }
        if (p.nonBlocking && p.all) {
          return { content: [{ type: "text", text: "nonBlocking cannot be combined with all; subscribe to one exact run id." }], details: {}, isError: true };
        }
        try {
          const runs = await internalJson(pi, "subagent_runs", {});
          const active = runs.filter(function (r) {
            const st = String(r.status || "");
            return st !== "completed" && st !== "failed" && st !== "aborted" && st !== "partial" && st !== "cancelled";
          });
          if (p.id) {
            const exact = active.filter(function (r) { return r.id === p.id; });
            const matches = exact.length > 0 ? exact : active.filter(function (r) { return String(r.id).indexOf(p.id) === 0; });
            if (matches.length > 1) {
              return { content: [{ type: "text", text: 'Ambiguous subagent run id prefix "' + p.id + '" matched ' + matches.length + " runs: " + matches.map(function (r) { return r.id; }).join(", ") + ". Pass a longer id." }], details: {}, isError: true };
            }
            const selected = matches[0];
            if (!selected) {
              const any = runs.find(function (r) { return r.id === p.id; });
              if (any) return textResult('Run "' + any.id + '" is terminal. Outcome: ' + any.status + ".");
              return textResult('No active run matched "' + p.id + '". Nothing to wait for.');
            }
            if (p.nonBlocking) {
              return { content: [{ type: "text", text: "Non-blocking wait subscriptions require a long-lived interactive subagent runtime; this runtime can only use blocking bg_wait calls." }], details: {}, isError: true };
            }
            return textResult(await pi.tools.await_subagent({ runId: selected.id, timeoutMs: timeoutMs }));
          }
          if (active.length === 0) return textResult("No active async runs or registered provider work in this session. Nothing to wait for.");
          const targets = p.all ? active : [active[0]];
          const texts = [];
          for (const r of targets) {
            try { texts.push(plainText(await pi.tools.await_subagent({ runId: r.id, timeoutMs: timeoutMs }))); }
            catch (e) { texts.push(String(e && e.message ? e.message : e)); }
          }
          return textResult(texts.filter(Boolean).join("\n") || "Wait done.");
        } catch (err) {
          return { content: [{ type: "text", text: "bg_wait: " + String(err && err.message ? err.message : err) }], details: {}, isError: true };
        }
      }
    }));
  } catch (e) {}
}
