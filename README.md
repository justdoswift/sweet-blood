# sweet-blood

Sweet 使用的 Blood 运行时，精简为 RPC 模式，配合 Sweet TUI / Gexix 使用。

## 目录

- `bin/sweet-blood`：启动 Sweet TUI 并加载 sweet-blood 运行时
- `bin/pi-blood-harness`：加载 Sweet JS harness 扩展
- `harness/extensions/`：Sweet 的 JS 扩展（工具、进度、子代理、浏览器等）
- `pi-blood-src/`：运行时源码
- `scripts/install.sh`：构建并安装到 `~/.local/share/sweet-blood`

## 构建与安装

```sh
export PATH="$HOME/.blood/bin:$PATH"
./scripts/install.sh
```

安装完成后会生成 `~/.local/bin/sweet-blood`，可直接运行：

```sh
sweet-blood --no-session
```

## 说明

- 运行时只保留 RPC 入口，模型走 DeepSeek `openai-completions`。
- 支持会话 JSONL、`get_tree`、goal、mode、subagent、MCP、codemode、扩展宿主和基础工具。
- Sweet JS harness 扩展位于 `harness/extensions/`，安装脚本会一并部署。
