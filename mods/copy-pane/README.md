# copy-pane

克隆自 Herdr 内置 `sheet-pane`，在窗格标题栏右上角（悬停时出现的那排按钮最左侧）增加一个复制终端编号按钮。

## 功能
- **复制格式**：统一为 `hc terminal t15`。
  - 只复制终端编号，不带远程主机名前缀；本地和远程 SSH 终端格式一致，避免文本中的 `主机名/编号` 让 Agent 误解而找不到终端。
- **交互方式**：仅在鼠标悬停窗格标题栏时和原有分屏/缩放/关闭按钮一起出现，避免固定占位导致点击跳动。
- **跨平台**：不依赖 Windows 专有 API，拷贝到 macOS 的 `~/.config/herdr-app/mods/copy-pane/` 并在布局里把 `sheet-pane` 改为 `copy-pane` 即可使用。

## 文件说明
- `main.js`：窗格标题栏视图与 `hcId()` 复制逻辑
- `copy.svg`：复制按钮图标
- `mod.json`：模组声明（克隆自 `sheet-pane`）
