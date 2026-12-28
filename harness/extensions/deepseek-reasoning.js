// Written by gexi. DeepSeek models degenerate into reasoning loops when a
// harness replays old reasoning_content back to them. This port strips the
// replayed reasoning from history for DeepSeek models and turns a degenerate
// reply (text echoes thinking, or DSML markup leaked) into a retryable error.
const REASONING_FIELDS = ["reasoning_content", "reasoning", "reasoning_text"];
const DSML_MARK = /\uFF5CDSML\uFF5C/;
const DSML_MARK_ALL = /\uFF5CDSML\uFF5C/g;
const DSML_TAG_ALL = /<\/?\s*\uFF5CDSML\uFF5C[^>]*>/g;
const OMITTED_REPLY = "(malformed reply omitted)";

function isDeepSeek(payload) {
  const model = String(payload && payload.model != null ? payload.model : "");
  const baseUrl = String(payload && payload.base_url != null ? payload.base_url : "");
  return /deepseek/i.test(model) || /deepseek/i.test(baseUrl);
}
function isDeepSeekModel(name) {
  return /deepseek/i.test(String(name == null ? "" : name));
}
function stripDSML(text) {
  return String(text == null ? "" : text).replace(DSML_TAG_ALL, "").replace(DSML_MARK_ALL, "");
}
function compact(text) {
  return stripDSML(text).replace(/\s+/g, "");
}
function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.filter(function (b) { return b && b.type === "text"; }).map(function (b) { return String(b.text == null ? "" : b.text); }).join("\n");
  }
  return "";
}
function reasoningOf(msg) {
  for (let i = 0; i < REASONING_FIELDS.length; i++) {
    const field = REASONING_FIELDS[i];
    if (typeof (msg ? msg[field] : undefined) === "string") return msg[field];
  }
  return "";
}
function degenerateEcho(msg) {
  const raw = textOf(msg && msg.content);
  if (!raw || raw.length < 30) return false;
  if (DSML_MARK.test(raw)) return true;
  const reasoning = reasoningOf(msg);
  if (!reasoning) return false;
  const t = compact(raw);
  const r = compact(reasoning);
  if (!t || !r) return false;
  return r.startsWith(t) || t.startsWith(r);
}
function blankContent(msg) {
  if (typeof msg.content === "string") { msg.content = OMITTED_REPLY; return; }
  if (Array.isArray(msg.content)) {
    let replaced = false;
    for (const b of msg.content) {
      if (b && b.type === "text") { b.text = replaced ? "" : OMITTED_REPLY; replaced = true; }
    }
  }
}
function degenerateTurn(msg) {
  if (!msg || msg.role !== "assistant") return false;
  if (msg.stopReason !== "stop") return false;
  const blocks = Array.isArray(msg.content) ? msg.content : [];
  if (blocks.some(function (b) { return b && b.type === "toolCall"; })) return false;
  const text = blocks.filter(function (b) { return b && b.type === "text"; }).map(function (b) { return String(b.text == null ? "" : b.text); }).join("\n");
  if (!text || text.length < 30) return false;
  if (DSML_MARK.test(text)) return true;
  const thinking = blocks.filter(function (b) { return b && b.type === "thinking"; }).map(function (b) { return String(b.thinking == null ? "" : b.thinking); }).join("\n");
  if (!thinking) return false;
  const t = compact(text);
  const th = compact(thinking);
  if (!t || !th) return false;
  return th.startsWith(t) || t.startsWith(th);
}

export default function (pi) {
  if (typeof pi.on !== "function") return;
  pi.on("message_end", function (event) {
    const msg = event && event.message;
    if (!degenerateTurn(msg)) return;
    if (!isDeepSeekModel(String(msg.model == null ? "" : msg.model) + " " + String(msg.provider == null ? "" : msg.provider))) return;
    const next = Object.assign({}, msg, {
      stopReason: "error",
      errorMessage: "Provider returned an error: malformed reply (reasoning echoed into content)",
    });
    return { message: next };
  });
  pi.on("before_provider_request", function (event) {
    const payload = event && event.payload;
    if (!payload || !isDeepSeek(payload)) return;
    let changed = false;
    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    for (const msg of messages) {
      if (!msg || msg.role !== "assistant") continue;
      const degenerate = degenerateEcho(msg);
      if (degenerate) { blankContent(msg); changed = true; }
      else if (typeof msg.content === "string" && DSML_MARK.test(msg.content)) { msg.content = stripDSML(msg.content); changed = true; }
      else if (Array.isArray(msg.content)) {
        for (const b of msg.content) {
          if (b && b.type === "text" && typeof b.text === "string" && DSML_MARK.test(b.text)) { b.text = stripDSML(b.text); changed = true; }
        }
      }
      for (let i = 0; i < REASONING_FIELDS.length; i++) {
        const field = REASONING_FIELDS[i];
        if (field in msg) { delete msg[field]; changed = true; }
      }
    }
    if (changed) return payload;
  });
}
