function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const block of content) {
    if (block && block.type === "text" && typeof block.text === "string") parts.push(block.text);
  }
  return parts.join("\n");
}
export default function (pi) {
  if (typeof pi.registerCommand !== "function") return;
  pi.registerCommand("sweet-tree-navigate", {
    description: "Sweet internal: navigate to a session tree entry",
    handler: async function (args, ctx) {
      const id = String(args == null ? "" : args).trim();
      if (!id) { ctx.ui.notify("未指定要切换的会话条目", "error"); return; }
      let editorText = "";
      try {
        const entry = ctx.sessionManager && ctx.sessionManager.getEntry ? ctx.sessionManager.getEntry(id) : undefined;
        if (entry && entry.type === "message" && entry.message && entry.message.role === "user") editorText = contentText(entry.message.content);
        else if (entry && entry.type === "custom_message") editorText = contentText(entry.content);
        const result = await ctx.navigateTree(id, { summarize: false });
        if (result && result.cancelled) { ctx.ui.notify("切换分支已取消", "warning"); return; }
        ctx.ui.setEditorText(editorText);
      } catch (err) {
        ctx.ui.notify("无法切换分支：" + (err && err.message ? err.message : String(err)), "error");
      }
    },
  });
}
