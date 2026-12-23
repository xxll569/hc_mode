# Herdr Desktop 模组集

四个模组分别提供终端编号复制、文件预览与下载、多仓库 Git 管理和顶部面板切换。可按需安装，也可使用配套布局一起启用。

实际运行中的配置位于 `%USERPROFILE%\.config\herdr-app\`，每个模组目录内均附有对应的 `README.md`。

---

## 目录结构

```text
hc_mode/
├── README.md                  本总览说明
├── mods/                      已整理好的 4 个模组（可直接拷贝到 ~/.config/herdr-app/mods/）
│   ├── copy-pane/             [自建/克隆改造] 窗格标题栏右上角复制 hc terminal 编号
│   ├── file-peek/             [纯自研] 终端点击/Alt+O 预览与远程分块下载
│   ├── git-graph/             [拉取+深度改造] Git Graph + Manygit 多仓库 + Windows 适配 + 大窗 Diff
│   └── sheet-tabs-graph/      [克隆改造] 顶部标签栏：去掉 Changes、增加 Git 面板开关
└── config/
    └── my-main.json           配套布局（克隆自 main）
```

---

## 模组一览

| 模组 | 来源 | 用途与核心改动 | 说明文档 |
|---|---|---|---|
| **copy-pane** | 克隆自内置 `sheet-pane` | 悬停窗格标题栏右上角出现复制按钮，本地复制 `hc terminal t14`、远程复制 `hc terminal server/t22` | [mods/copy-pane/README.md](mods/copy-pane/README.md) |
| **file-peek** | 全新自研（纯 JS） | `Ctrl+左键` 路径或 `Alt+O` 扫屏幕（支持折行中文裸文件名、列表上下键自动跟随滚动与二进制文件），居中大窗看 Markdown/代码/本地及远程图片（含真实比例与缩放），全图标顶栏（下载/复制勾选 1.5 秒后自动恢复）及远程 4 MB 分块下载（支持选目录保存） | [mods/file-peek/README.md](mods/file-peek/README.md) |
| **git-graph** | 拉取 `rabeeh-ta/herdr-git-graph` 并改造 | 增加 Windows PowerShell 版 Manygit 扫描与 `Fetch all`、点击文件弹出居中大窗 Diff（支持 untracked）、修复 `window` 遮蔽、优化并发队列与只查一次 `rev-parse` 提速、默认扫 2 层、命令面板支持新开独立 Git 标签页 | [mods/git-graph/README.md](mods/git-graph/README.md) |
| **sheet-tabs-graph** | 克隆自内置 `sheet-tabs` | 右上角隐藏/移除 `Changes` 按钮，新增 `Git` 面板切换按钮 | [mods/sheet-tabs-graph/README.md](mods/sheet-tabs-graph/README.md) |

---

## 在另一台电脑（如 macOS / Linux / 另一台 Windows）复用

1. 将 `mods/` 下的 4 个文件夹复制到目标机器的 `~/.config/herdr-app/mods/`。
2. 将 `config/my-main.json` 复制到 `~/.config/herdr-app/layouts/my-main.json`，并在 Herdr 中切换到 `my-main` 布局（`Ctrl+Shift+L` 或 `herdr-app do layout.switch '{"name":"my-main"}'`）。
3. 可选：在 `~/.config/herdr-app/keys.json` 的 `global` 中添加 `"alt-o": "mod.open:file-peek"`。若已占用，请换用其他快捷键。
4. 运行校验：
   ```sh
   herdr-app check ~/.config/herdr-app/mods/copy-pane
   herdr-app check ~/.config/herdr-app/mods/file-peek
   herdr-app check ~/.config/herdr-app/mods/git-graph
   herdr-app check ~/.config/herdr-app/mods/sheet-tabs-graph
   herdr-app status
   ```
