# sheet-tabs-graph

克隆自 Herdr 内置 `sheet-tabs`，用于在个人布局 `my-main` 中定制顶部标签栏右侧按钮。

## 相对内置 `sheet-tabs` 的修改
1. **隐藏 / 移除 `Changes` 按钮**：从 `enabled`、`panelWidths`、`iconWidths` 与右上角按钮栏移除 `changes`。
2. **新增 `Git` 按钮**：在 `Files` 右侧增加 `Git` 面板切换按钮（图标来自 `mods/git-graph/icons/graph.svg`），点击展开/收起右侧 `git-graph` 面板，并沿用按空间记忆面板开关状态的逻辑。

## 文件说明
- `main.js`：顶部标签栏主视图（已修改右侧面板按钮组）
- `sidebar.js` / `foot-left.svg` / `foot-right.svg` / `preview.svg` / `mod.json`：由 `mod.clone` 自 `sheet-tabs` 复制生成
