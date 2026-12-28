// Written by gexi. Reports Pi's lifecycle to the window over its control
// socket, the way Claude Code's hooks do. Plain JS port for pi-blood's QuickJS host.
const PY = [
  "import socket,sys,json",
  "sock=sys.argv[1]",
  "payload=sys.argv[2]",
  "try:",
  " s=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)",
  " s.settimeout(1.5)",
  " s.connect(sock)",
  " s.sendall(payload.encode()+b'\\n')",
  " buf=b''",
  " while b'\\n' not in buf:",
  "  chunk=s.recv(4096)",
  "  if not chunk: break",
  "  buf+=chunk",
  " line=buf.split(b'\\n',1)[0].decode()",
  " obj=json.loads(line)",
  " res=obj.get('result')",
  " if res is not None: sys.stdout.write(json.dumps(res,ensure_ascii=False))",
  "except Exception:",
  " pass",
].join("\n");

async function report(pi, kind, message = "") {
  const socket = (await pi.env("GEXI_SOCKET")) || "";
  const pane = (await pi.env("GEXI_PANE")) || "";
  if (!socket || !pane) return null;
  const params = { kind, agent: "pi", pane };
  if (message) params.message = message;
  const id = "pi-" + Date.now() + "-" + Math.floor(Math.random() * 1000000);
  const payload = JSON.stringify({ id, method: "event", params });
  try {
    const res = await pi.exec("/usr/bin/python3", ["-c", PY, socket, payload], { timeout: 3000 });
    const out = String(res && res.stdout ? res.stdout : "").trim();
    if (!out) return null;
    return JSON.parse(out);
  } catch (e) {
    return null;
  }
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const part of content) {
    if (part && part.type === "text" && typeof part.text === "string") parts.push(part.text);
  }
  return parts.join("\n");
}

export default async function (pi) {
  const pane = await pi.env("GEXI_PANE");
  if (!pane) return;
  const child = await pi.env("PI_SUBAGENT_CHILD");
  if (child === "1") return;
  const g = globalThis;
  if (g.__gexiPiEvents) return;
  g.__gexiPiEvents = true;

  let last = "";

  pi.on("session_start", () => report(pi, "session.start"));

  pi.on("input", async (event) => {
    if (event.source === "extension") return;
    last = "";
    const result = await report(pi, "turn.start", event.text);
    const context = result && typeof result.context === "string" ? result.context : "";
    if (context) return { action: "transform", text: event.text + "\n\n" + context };
  });

  pi.on("message_end", (event) => {
    if (!event.message || event.message.role !== "assistant") return;
    const text = textOf(event.message.content);
    if (text) last = text;
  });

  pi.on("agent_settled", () => report(pi, "turn.end", last));

  pi.on("ui_prompt_start", () => report(pi, "needs-input"));
  pi.on("ui_prompt_end", () => report(pi, "turn.start"));

  pi.on("session_shutdown", () => report(pi, "session.end"));
}
