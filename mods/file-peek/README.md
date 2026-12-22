# file-peek

纯 JS 实现的终端文件预览与下载模组，同时支持 **Windows 本地**、**macOS / Linux** 以及 **远程 SSH 主机**。

## 功能
1. **`Ctrl+左键`（macOS `Cmd+左键`）直接弹窗**：
   - 注册在布局的 `link_handlers` 中，点击终端里带路径的文件（例如 `/data/zszt/xxx.md`、`src/app.ts`、`report.pdf`）时自动弹出居中大窗。
2. **`Alt+O`（或命令面板 `Open file from terminal`）拾取文件**：
   - 扫描当前聚焦终端最近 512 行文字（解决 Claude Code 窄窗格换行导致中文长文件名被切断的问题）以及当前工作目录文件，按 `On screen` 置顶排序。
   - 支持纯文件名（如 `知识中台服务器配置估算.md`），支持模糊过滤，支持直接输入路径回车打开。
   - 支持 `↑` / `↓`、`PageUp` / `PageDown` 自动跟随滚动列表，高亮行超出可视区域时自动滚入视野。
   - 列表每行右侧自带 **`↓`** 下载按钮（弹出文件夹选择框选择保存目录，完成后短暂显示 `✓` 并自动恢复）。
3. **居中预览 / 下载大窗**：
   - `.md` / `.mdx` / `.markdown`：支持 **Preview**（Markdown 渲染）与 **Source**（代码高亮）组合图标切换。
   - **图片预览（本地 + 远程 SSH）**：支持 `.png` / `.jpg` / `.jpeg` / `.webp` / `.gif` / `.svg` / `.bmp` / `.ico`。按真实像素尺寸比例展示，支持顶栏 `−` / `Fit` / `+` 与键盘 `+` / `-` / `0` 缩放，放大后支持双向滚动；远程图片复用 4 MB 分块传输并缓存至 `~/.config/herdr-app/data/file-peek-cache/`（自动保留最近 24 个文件，不触发模组热重载），点击下载可弹出系统文件夹选择框保存到任意位置。
   - 代码 / 文本文件：内置只读语法高亮预览。
   - 其他非文本/非图片文件（`.pdf`、`.docx`、`.xlsx`、`.zip` 等）：显示下载卡片。
   - 顶栏全部采用纯图标按钮（带悬停提示）：预览/源码切换、下载（`pickFolder` 选保存目录）、复制路径、关闭（`Esc`）；下载与复制成功时短暂显示勾选图标 `✓`（约 1.5 秒后自动恢复原图标）。
   - 远程主机下载通过 4 MB 分块 `base64` 传输并本地还原，支持二进制与较大文件，不经过额外网络服务。

## 依赖配置
- `layouts/my-main.json`：根节点包含 `"link_handlers": ["file-peek"]`
- `keys.json`：`global` 中绑定 `"alt-o": "mod.open:file-peek"`

## 文件说明
- `mod.json`：入口配置、`link_handlers` 正则与命令面板条目
- `main.js`：`FilePicker`（拾取弹窗）与 `FilePreview`（预览/下载大窗）
- `link.js`：终端 `Ctrl+左键` 链接处理器
- `scan.js`：终端行拼接、中英文文件名提取、目录扫描参数构造
- `download.js`：本地拷贝与远程分块 `base64` 下载实现
- `icons/`：`eye.svg`、`code.svg`、`download.svg`、`copy.svg`、`check.svg`、`x.svg`
