// Sweet's task checklist tool.
const CHECKLIST_GUIDANCE = [
  "## Task checklist",
  "",
  "- For a normal task that needs several distinct steps, create the checklist before starting with the whole plan: usually 3-8 short, verifiable items, and fewer for small tasks. This is part of ordinary work, not a separate plan mode.",
  "- In Sweet's default codemode environment, call it inside a codemode script: `const r = await tools.checklist({ todos: [{ text: \"Read the code\", status: \"in_progress\" }, { text: \"Run tests\", status: \"pending\" }] }); text(r);`. If a direct checklist tool is exposed, call that instead.",
  "- Every call sends the complete ordered list and replaces the previous list; statuses are pending, in_progress or completed. Keep exactly one in_progress while working, mark each item completed as soon as it is done, and update the list when the plan changes or clear it with todos: [].",
  "- Skip the checklist for trivial single-step requests and pure questions; never let maintaining it delay the actual work.",
].join("\n");

const CHECKLIST_STATUS_VALUES = "pending | in_progress | completed";
const CHECKLIST_EXAMPLE = 'tools.checklist({ todos: [{ text: "Read the code", status: "in_progress" }] })';

function validateChecklistArgs(args) {
  const todos = args && args.todos;
  if (!Array.isArray(todos)) throw new Error("checklist: todos must be an array of { text, status }. Example: " + CHECKLIST_EXAMPLE);
  for (let i = 0; i < todos.length; i++) {
    const item = todos[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("checklist: todos[" + i + "] must be an object { text, status }. Example: " + CHECKLIST_EXAMPLE);
    if (typeof item.text !== "string" || item.text.trim() === "") throw new Error("checklist: todos[" + i + "].text must be a non-empty string. Example: " + CHECKLIST_EXAMPLE);
    if (item.status === undefined || item.status === null || item.status === "") throw new Error("checklist: todos[" + i + "].status is required; allowed values: " + CHECKLIST_STATUS_VALUES + ". Example: " + CHECKLIST_EXAMPLE);
    if (item.status !== "pending" && item.status !== "in_progress" && item.status !== "completed") throw new Error("checklist: todos[" + i + "].status " + JSON.stringify(item.status) + " is invalid; allowed values: " + CHECKLIST_STATUS_VALUES + ". Example: " + CHECKLIST_EXAMPLE);
  }
}
function normalize(items) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const raw of items) {
    const text = String(raw && raw.text != null ? raw.text : "").trim();
    if (!text) continue;
    const status = raw && (raw.status === "completed" || raw.status === "in_progress") ? raw.status : "pending";
    out.push({ text: text, status: status });
    if (out.length >= 100) break;
  }
  return out;
}
function summary(todos) {
  if (todos.length === 0) return "Checklist cleared.";
  const done = todos.filter(function (t) { return t.status === "completed"; }).length;
  const lines = todos.map(function (t, i) {
    const mark = t.status === "completed" ? "[x]" : t.status === "in_progress" ? "[>]" : "[ ]";
    return mark + " " + (i + 1) + ". " + t.text;
  });
  return "Checklist " + done + "/" + todos.length + " completed.\n" + lines.join("\n");
}

export default function (pi) {
  if (typeof pi.registerTool !== "function") return;
  pi.registerTool({
    name: "checklist",
    label: "Checklist",
    description: "Maintain the user-visible task checklist shown by Sweet's terminal UI. Pass the complete ordered list in todos every time; it replaces the previous list ([] clears it). In Sweet's default codemode environment call it as await tools.checklist({ todos: [...] }) inside a codemode script. Use it for ordinary multi-step tasks before starting: keep exactly one item in_progress, mark each item completed immediately when done, and remove or add items when the plan changes. Skip it for trivial single-step requests.",
    parameters: {
      type: "object",
      properties: {
        todos: {
          type: "array",
          description: "The complete ordered checklist. Every call replaces the previous list; pass [] to clear it.",
          items: {
            type: "object",
            properties: {
              text: { type: "string", description: "Short imperative description of one step" },
              status: { type: "string", enum: ["pending", "in_progress", "completed"] },
            },
            required: ["text", "status"],
          },
        },
      },
      required: ["todos"],
    },
    prepareArguments: function (args) { validateChecklistArgs(args); return args; },
    async execute(_toolCallId, params) {
      validateChecklistArgs(params);
      const todos = normalize(params && params.todos);
      return { content: [{ type: "text", text: summary(todos) }], details: { todos: todos } };
    },
  });
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", function (event) {
      const sections = event && event.systemPromptOptions && event.systemPromptOptions.sections;
      if (sections) sections.sweet_checklist = CHECKLIST_GUIDANCE;
    });
  }
}
