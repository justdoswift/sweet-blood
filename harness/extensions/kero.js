// Installed by Kero (kero skill setup). Plain JS port for pi-blood's QuickJS host.
const KERO = "/Users/gepeng/Library/Application Support/kero/bin/kero";
const AGENT = "pi";

function shQuote(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

async function hook(pi, sessionID) {
  const payload = JSON.stringify({ hook_event_name: "SessionStart", session_id: sessionID || "" });
  const script = "printf '%s' " + shQuote(payload) + " | " + shQuote(KERO) + " hook " + AGENT;
  try {
    const res = await pi.exec("/bin/sh", ["-c", script], { timeout: 5000 });
    const out = String(res && res.stdout ? res.stdout : "");
    try {
      const v = JSON.parse(out);
      return (v && v.hookSpecificOutput && v.hookSpecificOutput.additionalContext) || "";
    } catch (e) {
      return "";
    }
  } catch (e) {
    return "";
  }
}

async function fileExists(pi, path) {
  try {
    const res = await pi.exec("/bin/test", ["-f", path], { timeout: 1000 });
    return !!(res && res.code === 0);
  } catch (e) {
    return false;
  }
}

export default async function (pi) {
  const pane = await pi.env("KERO_PANE");
  if (!pane) return;
  let context = "";
  let reported;

  const sync = async (ctx) => {
    if (!ctx || (ctx.mode !== "tui" && ctx.mode !== "print")) return;
    let sessionID;
    try {
      const file = ctx.sessionManager.getSessionFile();
      if (ctx.mode === "tui" && file && await fileExists(pi, file)) {
        sessionID = ctx.sessionManager.getSessionId();
      }
    } catch (e) {}
    if (sessionID === undefined && context) return;
    if (sessionID !== undefined) {
      if (sessionID === reported) return;
      reported = sessionID;
    }
    context = await hook(pi, sessionID);
  };

  pi.on("session_start", (_event, ctx) => sync(ctx));
  pi.on("session_switch", (_event, ctx) => sync(ctx));
  pi.on("agent_end", (_event, ctx) => sync(ctx));
  pi.on("turn_end", (_event, ctx) => sync(ctx));

  pi.on("before_agent_start", (event) => {
    if (!context) return;
    const sections = event && event.systemPromptOptions && event.systemPromptOptions.sections;
    if (sections) {
      sections.kero = context;
      return;
    }
    if (event && Array.isArray(event.systemPrompt)) {
      return { systemPrompt: event.systemPrompt.concat([context]) };
    }
  });
}
