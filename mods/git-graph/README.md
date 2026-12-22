# git-graph

拉取自社区仓库 [rabeeh-ta/herdr-git-graph](https://github.com/rabeeh-ta/herdr-git-graph)（MIT），并针对 **Windows 本地 + 远程 SSH 多仓库工作区** 做了多项适配与改造。

## 相对原版的主要修改
1. **Windows 兼容（`repos.js`、`graph.js`）**：
   - 本地 Windows 目录下 Manygit 扫描与 `Fetch all` 自动改用 PowerShell 实现（绕过原版依赖 Unix `find` 和 `env` 的限制），远程 Linux/macOS 主机仍沿用 `find`/`env`。
   - `unsearched()`、`parseFound()`、`tilde()` 与 `watch()` 兼容 Windows 盘符大小写和反斜杠路径。
   - 修复了 `import { window } from "herdr"` 遮蔽 `globalThis.window.paint_path` 的问题（改为 `window as appWindow` + `globalThis.window.paint_path`）。
2. **文件 Diff 改为大弹窗（`diff.js`、`main.js`、`graph.js`）**：
   - 在提交或未提交改动列表里点击任意文件，直接弹出占窗口 86% 宽高的居中 Diff 大窗（`DiffModal`），不再挤在右侧窄面板下半部分；同时修复了未跟踪（`untracked`）文件标记丢失导致无法预览的问题。
3. **加载性能优化（`graph.js`、`repos.js`）**：
   - 模块级 8 并发队列 + 前台优先调度，避免触发 Herdr 16 个并发 `exec` 上限。
   - `readFolder()` 先执行单条 `git rev-parse --show-toplevel`，非仓库目录不再并发发出 6 条无效 SSH 命令。
   - `warm()` 跳过远程 SSH 空间，避免后台预热抢占当前面板通道；`scan()` 定时刷新仅重读已发现仓库状态；默认扫描深度由 `3` 改为 `2`（可在齿轮设置调回 `1~5`）。
   - `seen` 与 `commitDetails` 缓存存入 `globalThis`。
4. **命令面板快捷入口（`mod.json`）**：
   - 增加 `Open Git Graph tab`，可在需要宽屏视图时通过命令面板以独立标签页打开；`location()` 支持在独立模组标签页下记住所在空间最近的终端目录。

## 文件说明
- `diff.js`：新增的居中文件 Diff 大弹窗
- `repos.js` / `graph.js` / `main.js` / `mod.json`：含上述适配与优化
- 其余文件（`git.js`、`lanes.js`、`menu.js`、`dialog.js`、`act.js`、`execute.js`、`copy-message.js`、`settings.js`、`update.js`、`icons/`）来自上游 `rabeeh-ta/herdr-git-graph`
