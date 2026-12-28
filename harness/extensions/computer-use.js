// Computer use through Cua Driver's MCP server (registered per session).
const CUA_GUIDANCE = [
  "Cua Driver controls the macOS desktop. The core tools are declared directly and should be called directly, not through codemode: mcp__cua_driver__list_windows, mcp__cua_driver__get_window_state, mcp__cua_driver__click, mcp__cua_driver__type_text, mcp__cua_driver__press_key, mcp__cua_driver__hotkey, mcp__cua_driver__set_value, mcp__cua_driver__scroll, mcp__cua_driver__drag, mcp__cua_driver__run_steps. The rest of the server lives in the codemode namespace mcp__cua_driver (tools.mcp__cua_driver__<tool>(args)).",
  "- Find windows: list_windows({ app?, pid?, on_screen_only? }) returns { windows: [{ window_id, pid, app_name, title, bounds }] }.",
  "- Read a window: get_window_state({ pid, window_id, query?, max_elements?, include_screenshot? }) returns an accessibility tree plus a screenshot. Rows are addressed as element_token \"<snapshot_id>:<row>\" (e.g. \"s0000002a:11\"). Start narrow with query or max_elements; re-read with since:\"latest\" for a diff after acting.",
  "- Act: click({ element_token }) or click({ pid, window_id, x, y }); type_text({ pid, element_token?, text }); press_key({ pid, window_id, key }); hotkey({ pid, keys: [\"cmd\", \"c\"] }); set_value({ element_token, value }); scroll({ ... }); drag({ ... }); run_steps({ steps: [{ tool, args }, ...] }) batches known actions.",
  "- Prefer element_token and background delivery (the default): they work without raising the window or moving the cursor. Use pixel x, y only when the tree lacks the target; coordinates are pixels in the get_window_state screenshot. Verify by reading the window again.",
  "- get_guide({ topic }) explains details on demand; api() or describeNamespace() is only needed for tools outside this list.",
].join("\n");

export default async function (pi) {
  if (typeof pi.exec !== "function") return;
  let found = false;
  try {
    const r = await pi.exec("sh", ["-c", "command -v cua-driver >/dev/null 2>&1"]);
    found = !!r && r.code === 0;
  } catch (e) { found = false; }
  if (!found) return;
  if (typeof pi.on === "function") {
    pi.on("before_agent_start", function (event) {
      const sections = event && event.systemPromptOptions && event.systemPromptOptions.sections;
      if (sections) sections.cua_driver = CUA_GUIDANCE;
    });
  }
  if (typeof pi.registerMcpServer !== "function") return;
  try {
    pi.registerMcpServer("cua_driver", {
      command: "cua-driver",
      args: ["mcp", "--legacy-mcp"],
      description: "Control the macOS desktop with Cua Driver: list windows, read the accessibility tree and screenshots, click, type, press keys, scroll, drag, and run scripted steps.",
      exposure: "codemode",
      toolExposure: {
        list_windows: "direct",
        get_window_state: "direct",
        click: "direct",
        type_text: "direct",
        press_key: "direct",
        hotkey: "direct",
        set_value: "direct",
        scroll: "direct",
        drag: "direct",
        run_steps: "direct",
      },
      timeout: 120,
    });
  } catch (e) {}
}
