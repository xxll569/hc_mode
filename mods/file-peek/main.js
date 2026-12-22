// Two roles:
// 1. Default (picker popup): scans the focused terminal screen + workspace files (handling wrapped
//    Chinese/Unicode filenames and binary/office/archive files) with 1-click Download or Preview.
// 2. role === "view" (centered preview/download modal): renders Markdown/code or offers Download
//    for non-previewable files, plus Download / Save as... for every file.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle, TextView, Editor, EditorState } from "gpui-base";
import {
  checking,
  closeOverlay,
  exec,
  focused,
  home,
  notify,
  openOverlay,
  panes,
  pickFolder,
  props,
  readTextFile,
  settings,
  spaces,
  terminalRows,
  theme,
  window as appWindow,
} from "herdr";
import {
  compactText,
  extractCandidates,
  isImageExt,
  isTextExt,
  isWindowsTarget,
  joinWrappedRows,
  resolveCandidate,
  unixListFilesArgs,
  winListFilesArgs,
} from "./scan.js";
import { cacheImagePreview, downloadFile } from "./download.js";

const LANG = {
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "javascript",
  ts: "typescript", tsx: "typescript", py: "python", rs: "rust", md: "markdown",
  mdx: "markdown", yml: "yaml", sh: "bash", ps1: "powershell",
};
const MD_EXT = new Set(["md", "mdx", "markdown"]);
const MAX_PREVIEW_CHARS = 400000;

function readRecentRows(terminal, maxRows = 512) {
  const head = terminalRows(terminal, 0, 1);
  if (!head || !head.total) return [];
  const total = head.total;
  const from = Math.max(0, total - maxRows);
  const rows = [];
  for (let pos = from; pos < total; pos += 128) {
    const chunk = terminalRows(terminal, pos, Math.min(128, total - pos));
    if (chunk?.rows) rows.push(...chunk.rows);
  }
  return rows;
}

function activeContext() {
  const f = focused();
  const space = spaces().find((s) => s.active);
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const terminal = f?.shown || f?.terminal || pane?.terminal || null;
  const cwd = pane?.cwd || f?.cwd || space?.folder || null;
  const machine = f?.pane === null ? (terminal?.includes("/") ? terminal.split("/")[0] : null) : space?.machine ?? null;
  return { terminal, cwd, machine };
}

async function fileExists(path, machine) {
  const isWin = isWindowsTarget(path, machine, appWindow()?.platform, settings()?.wsl);
  if (isWin) {
    const escaped = String(path).replace(/['‘’‚‛]/g, "$&$&");
    const r = await exec("powershell", ["-NoProfile", "-Command", `if (Test-Path -LiteralPath '${escaped}' -PathType Leaf) { exit 0 } else { exit 1 }`], { on: machine }).catch(() => ({ code: 1 }));
    return r.code === 0;
  }
  const r = await exec("test", ["-f", path], { on: machine }).catch(() => ({ code: 1 }));
  return r.code === 0;
}

class FilePreview {
  init(cx) {
    const p = props() ?? {};
    this.path = p.path ?? "";
    this.machine = p.machine ?? null;
    this.text = p.text ?? null;
    this.isImage = Boolean(p.isImage) || isImageExt(this.path);
    this.binary = !this.isImage && Boolean(p.binary);
    this.error = null;
    this.copied = false;
    this.copySeq = 0;
    this.downloading = false;
    this.downloadedOk = false;
    this.downloadSeq = 0;
    this.loadingImage = false;
    this.progress = "";
    this.savedPath = null;
    this.imgRelPath = null;
    this.imgFullPath = null;
    this.imgWidth = null;
    this.imgHeight = null;
    this.imgZoom = "fit";
    this.viewW = 900;
    this.viewH = 580;
    this.code = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const ext = this.ext();
    this.isMd = MD_EXT.has(ext);
    this.mode = this.isMd ? "preview" : "source";
    if (this.isImage) {
      if (!checking()) this.loadImage(cx);
    } else if (this.text !== null) {
      this.buildEditor();
    } else if (!this.binary && !checking()) {
      this.load(cx);
    }
  }

  ext() {
    const name = this.path.split(/[/\\]/).pop() ?? "";
    return name.includes(".") ? name.split(".").pop().toLowerCase() : "txt";
  }

  loadImage(cx) {
    if (this.loadingImage || !this.path) return;
    this.loadingImage = true;
    this.progress = "Loading image…";
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        const res = await cacheImagePreview({
          path: this.path,
          machine: this.machine,
          onProgress: (i, total) => {
            this.progress = total > 1 ? `Loading image ${i}/${total}…` : "Loading image…";
            cx.notify();
          },
        });
        this.imgRelPath = res.relPath;
        this.imgFullPath = res.fullPath;
        this.imgWidth = res.width;
        this.imgHeight = res.height;
      } catch (e) {
        this.error = String(e?.message ?? e);
      } finally {
        this.loadingImage = false;
        this.progress = "";
        cx.notify();
      }
    });
  }

  fitScale() {
    const iw = this.imgWidth || 1200;
    const ih = this.imgHeight || 900;
    const availW = Math.max(180, this.viewW - 36);
    const availH = Math.max(140, this.viewH - 36);
    return Math.min(availW / iw, availH / ih, 1);
  }

  stepZoom(delta) {
    const base = this.imgZoom === "fit" ? this.fitScale() : this.imgZoom;
    const next = Math.min(3, Math.max(0.2, Math.round((base + delta) * 20) / 20));
    this.imgZoom = next;
  }

  load(cx) {
    if (!isTextExt(this.path)) {
      this.binary = true;
      return;
    }
    cx.spawn(async (cx) => {
      const text = await readTextFile(this.path, { on: this.machine }).catch(() => null);
      if (text === null) {
        const ok = await fileExists(this.path, this.machine);
        if (ok) this.binary = true;
        else this.error = "Cannot read file";
      } else if (text.includes("\0")) {
        this.binary = true;
      } else {
        this.text = text;
        this.buildEditor();
      }
      cx.notify();
    });
  }

  buildEditor() {
    if (this.code || this.text === null) return;
    const t = theme();
    const ext = this.ext();
    const value = this.text.length > MAX_PREVIEW_CHARS
      ? this.text.slice(0, MAX_PREVIEW_CHARS) + "\n… (file truncated)"
      : this.text;
    this.code = EditorState.new({
      language: LANG[ext] ?? ext,
      readonly: true,
      value,
      syntax: {
        keyword: t.ansi5,
        string: t.ansi2,
        comment: t.dim,
        function: t.ansi4,
        type: t.ansi3,
        number: t.ansi1,
        constant: t.ansi6,
      },
    });
  }

  download(cx) {
    if (this.downloading || !this.path) return;
    cx.spawn(async (cx) => {
      const targetDir = await pickFolder({ prompt: "Save to folder" }).catch(() => null);
      if (!targetDir) return;
      this.downloading = true;
      this.downloadedOk = false;
      this.progress = "Downloading…";
      this.error = null;
      cx.notify();
      try {
        const destPath = await downloadFile({
          path: this.path,
          machine: this.machine,
          targetDir,
          cachedLocalPath: this.imgFullPath,
          onProgress: (i, total) => {
            this.progress = total > 1 ? `Downloading ${i}/${total}…` : "Downloading…";
            cx.notify();
          },
        });
        this.savedPath = destPath;
        this.downloadedOk = true;
        const seq = ++this.downloadSeq;
        cx.timer.after(1500, (cx) => {
          if (this.downloadSeq === seq) {
            this.downloadedOk = false;
            cx.notify();
          }
        });
        const name = this.path.split(/[/\\]/).pop() || "file";
        notify({ title: `Downloaded ${name}`, body: destPath, level: "success", timeout: 3500 });
      } catch (e) {
        const msg = String(e?.message ?? e);
        this.error = `Download failed: ${msg}`;
        notify({ title: "Download failed", body: msg, level: "error" });
      } finally {
        this.downloading = false;
        this.progress = "";
        cx.notify();
      }
    });
  }

  closeView() {
    this.code?.release();
    this.code = null;
  }

  render(cx) {
    const t = theme(), font = settings();
    const appZoom = font?.zoom || 1;
    const norm = String(this.path).replace(/\\/g, "/");
    const parts = norm.split("/"), name = parts.pop() || this.path;
    const dir = parts.join("/");
    const close = () => {
      this.closeView();
      closeOverlay(props().overlay);
    };
    const iconBtn = (id, iconPath, tip, onClick, active = false) =>
      div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
        .tooltip(tip).accessibility_label(tip)
        .bg(active ? t.selected : t.raised)
        .text_color(active ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(onClick)
        .child(svg(iconPath).size(14).flex_none());

    const pillBtn = (id, label, tip, onClick, active = false) =>
      div().id(id).h(24).px(8).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
        .tooltip(tip).accessibility_label(tip)
        .bg(active ? t.selected : t.raised)
        .text_color(active ? t.foreground : t.muted)
        .text_size(11.5)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(onClick)
        .child(label);

    const segment = (id, iconPath, tip, active, onClick) =>
      div().id(id).h(22).px(8).flex().items_center().justify_center().rounded(5).cursor_pointer()
        .tooltip(tip).accessibility_label(tip)
        .bg(active ? t.raised : t.background)
        .text_color(active ? t.foreground : t.muted)
        .when(active, (e) => e.border_1().border_color(t.border))
        .hover((s) => s.text_color(t.foreground))
        .on_click(onClick)
        .child(svg(iconPath).size(13).flex_none());

    const previewable = !this.isImage && !this.binary && this.text !== null;
    const imgScale = this.imgZoom === "fit" ? this.fitScale() : this.imgZoom;
    const drawW = Math.max(24, Math.round((this.imgWidth || 1200) * imgScale));
    const drawH = Math.max(24, Math.round((this.imgHeight || 900) * imgScale));

    return v_flex().id("file-peek-view").track_focus(this.handle).size_full().min_h(0)
      .bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { close(); cx.stop_propagation(); }
        else if (this.isImage && this.imgRelPath) {
          if (e.key === "=" || e.key === "+") { this.stepZoom(0.25); cx.notify(); cx.stop_propagation(); }
          else if (e.key === "-" || e.key === "_") { this.stepZoom(-0.25); cx.notify(); cx.stop_propagation(); }
          else if (e.key === "0") { this.imgZoom = "fit"; cx.notify(); cx.stop_propagation(); }
        }
      })
      .child(
        h_flex().w_full().h(42).flex_none().px(16).gap(8).items_center().border_b(1).border_color(t.border)
          .child(div().flex_none().max_w(340).truncate().font_semibold().text_size(13).child(name))
          .when(Boolean(dir), (e) => e.child(div().flex_1().min_w(0).truncate().text_color(t.dim).text_size(12).child(dir)))
          .when(!dir, (e) => e.child(div().flex_1()))
          .when(Boolean(this.machine), (e) => e.child(div().flex_none().px(6).py(2).rounded(5).bg(t.raised).text_size(11).text_color(t.muted).child(this.machine)))
          .when(this.isImage && Boolean(this.imgWidth && this.imgHeight), (e) =>
            e.child(div().flex_none().px(6).py(2).rounded(5).bg(t.surface).text_size(11).text_color(t.dim).child(`${this.imgWidth}×${this.imgHeight}`)),
          )
          .when(this.isImage && Boolean(this.imgRelPath), (e) =>
            e.child(
              h_flex().flex_none().gap(4).items_center()
                .child(pillBtn("fp-zoom-out", "−", "Zoom out (-)", (_e, cx) => { this.stepZoom(-0.25); cx.notify(); }))
                .child(pillBtn("fp-zoom-fit", this.imgZoom === "fit" ? "Fit" : `${Math.round(this.imgZoom * 100)}%`,
                  "Toggle Fit / 100% (0 for Fit)", (_e, cx) => { this.imgZoom = this.imgZoom === "fit" ? 1 : "fit"; cx.notify(); }, this.imgZoom !== "fit"))
                .child(pillBtn("fp-zoom-in", "+", "Zoom in (+)", (_e, cx) => { this.stepZoom(0.25); cx.notify(); })),
            ),
          )
          .when(previewable && this.isMd, (e) =>
            e.child(
              h_flex().p(2).gap(2).flex_none().rounded(7).bg(t.background).border_1().border_color(t.border)
                .child(segment("fp-mode-preview", "mods/file-peek/icons/eye.svg", "Preview", this.mode === "preview", (_e, cx) => { this.mode = "preview"; cx.notify(); }))
                .child(segment("fp-mode-source", "mods/file-peek/icons/code.svg", "Source", this.mode === "source", (_e, cx) => { this.mode = "source"; this.buildEditor(); cx.notify(); })),
            ),
          )
          .child(iconBtn("fp-download", this.downloadedOk && !this.downloading ? "mods/file-peek/icons/check.svg" : "mods/file-peek/icons/download.svg",
            this.downloading ? (this.progress || "Downloading…") : "Download…", (_e, cx) => this.download(cx), this.downloading))
          .child(iconBtn("fp-copy-path", this.copied ? "mods/file-peek/icons/check.svg" : "mods/file-peek/icons/copy.svg",
            this.copied ? "Copied" : "Copy path", (_e, cx) => {
              cx.write_to_clipboard(this.path);
              this.copied = true;
              const seq = ++this.copySeq;
              cx.notify();
              cx.timer.after(1500, (cx) => {
                if (this.copySeq === seq) {
                  this.copied = false;
                  cx.notify();
                }
              });
            }, this.copied))
          .child(iconBtn("fp-close", "mods/file-peek/icons/x.svg", "Close (Esc)", close)),
      )
      .when(Boolean(this.savedPath), (e) =>
        e.child(
          h_flex().px(16).py(6).gap(8).items_center().bg(t.surface).border_b(1).border_color(t.border).text_size(11.5)
            .child(div().text_color(t.done).font_medium().child("Saved to:"))
            .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.savedPath)),
        ),
      )
      .child(
        div().flex_1().min_h(0).relative()
          .on_size_change((size, cx) => {
            if (!this.isImage || !size) return;
            const w = Math.round(size.width / appZoom);
            const h = Math.round(size.height / appZoom);
            if (Math.abs(w - this.viewW) > 3 || Math.abs(h - this.viewH) > 3) {
              this.viewW = w;
              this.viewH = h;
              cx.notify();
            }
          })
          .when(Boolean(this.error), (e) => e.child(div().p(16).text_color(t.ansi1).child(this.error)))
          .when(!this.error && this.isImage && this.loadingImage, (e) =>
            e.child(div().p(16).text_color(t.dim).child(this.progress || "Loading image…")),
          )
          .when(!this.error && this.isImage && !this.loadingImage && Boolean(this.imgRelPath), (e) =>
            e.child(
              div().id("fp-img-scroll").size_full().min_h(0).overflow_scrollbar()
                .child(
                  v_flex().min_w_full().min_h_full().p(16).items_center().justify_center()
                    .child(
                      div().flex_none().rounded(6).overflow_hidden().border_1().border_color(t.border).bg(t.surface)
                        .child(image(this.imgRelPath).w(drawW).h(drawH).flex_none()),
                    ),
                ),
            ),
          )
          .when(!this.error && !this.isImage && this.binary, (e) =>
            v_flex().size_full().items_center().justify_center().gap(12).p(24)
              .child(div().text_size(14).font_semibold().child(name))
              .child(div().text_size(12).text_color(t.muted).child("This file type cannot be previewed in-app. Download it to open locally."))
              .child(
                h_flex().gap(8).pt(4)
                  .child(h_flex().id("fp-bin-dl").px(12).py(6).gap(6).items_center().rounded(6).cursor_pointer()
                    .bg(t.solid).text_color(t.solid_foreground).text_size(12).hover((s) => s.bg(t.accent))
                    .on_click((_e, cx) => this.download(cx))
                    .child(svg("mods/file-peek/icons/download.svg").size(14).flex_none())
                    .child(this.downloading ? (this.progress || "Downloading…") : "Download")),
              ),
          )
          .when(!this.error && !this.isImage && !this.binary && this.text === null, (e) => e.child(div().p(16).text_color(t.dim).child("Loading file…")))
          .when(!this.error && previewable && this.mode === "preview", (e) =>
            div().size_full().p(18).child(
              TextView.markdown("fp-md", this.text).raw_html(false).selectable(true).scrollable(true).size_full(),
            ),
          )
          .when(!this.error && previewable && this.mode === "source" && Boolean(this.code), (e) =>
            Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).size_full(),
          ),
      );
  }
}

class FilePicker {
  init(cx) {
    this.query = "";
    this.at = 0;
    this.items = [];
    this.scanning = true;
    this.downloadingPath = null;
    this.downloadedRowPath = null;
    this.downloadedRowSeq = 0;
    this.error = null;
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.input = InputState.new({ placeholder: "Filter or type filename (e.g. 方案, README.md, shot.png)" });
    this.input.on("change", (_e, cx) => {
      this.query = this.input.value();
      this.at = 0;
      this.scroll?.scroll_to_item(0);
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.openTyped(cx));
    this.input.focus();
    this.ctx = activeContext();
    if (checking()) {
      this.scanning = false;
      return;
    }
    cx.timer.after(80, () => this.input?.focus());
    this.scan(cx);
  }

  scan(cx) {
    const { terminal, cwd, machine } = this.ctx;
    if (!terminal && !cwd) {
      this.scanning = false;
      this.error = "Focus a terminal first.";
      return;
    }
    const rows = terminal ? readRecentRows(terminal, 512) : [];
    const lines = joinWrappedRows(rows);
    const compact = compactText(rows);
    const candidates = extractCandidates(lines).slice(0, 20);
    const resolved = candidates
      .map((c) => ({ ...c, path: resolveCandidate(c.raw, cwd, machine ? null : home()) }))
      .filter((c) => Boolean(c.path));

    cx.spawn(async (cx) => {
      const listPromise = cwd
        ? (isWindowsTarget(cwd, machine, appWindow()?.platform, settings()?.wsl)
            ? exec("powershell", winListFilesArgs(cwd), { on: machine, timeout: 4000 })
            : exec("find", unixListFilesArgs(cwd), { on: machine, timeout: 4000 })
          ).catch(() => ({ stdout: "" }))
        : Promise.resolve({ stdout: "" });

      const [checkedCandidates, listed] = await Promise.all([
        Promise.all(
          resolved.map(async (item) => {
            const isImg = isImageExt(item.path);
            if (!isImg && isTextExt(item.path)) {
              const text = await readTextFile(item.path, { on: machine }).catch(() => null);
              if (text !== null) {
                const binary = text.includes("\0");
                return { ...item, text: binary ? null : text, binary, isImage: false, onScreen: true };
              }
            }
            const ok = await fileExists(item.path, machine);
            if (!ok) return null;
            return { ...item, text: null, binary: !isImg && !isTextExt(item.path), isImage: isImg, onScreen: true };
          }),
        ),
        listPromise,
      ]);

      const byPath = new Map();
      for (const item of checkedCandidates.filter(Boolean)) {
        if (!byPath.has(item.path)) byPath.set(item.path, item);
      }

      const cwdNorm = String(cwd ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
      const dirFiles = String(listed.stdout ?? "")
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      const dirItems = [];
      for (const filePath of dirFiles) {
        const norm = filePath.replace(/\\/g, "/");
        const name = norm.split("/").pop() ?? norm;
        const rel = cwdNorm && norm.startsWith(cwdNorm + "/") ? norm.slice(cwdNorm.length + 1) : name;
        const hit = compact ? compact.includes(name.replace(/\s+/g, "")) : false;
        const isImg = isImageExt(filePath);
        if (byPath.has(filePath)) {
          if (hit) byPath.get(filePath).onScreen = true;
          continue;
        }
        dirItems.push({
          raw: rel,
          path: filePath,
          line: null,
          text: null,
          binary: !isImg && !isTextExt(filePath),
          isImage: isImg,
          onScreen: hit,
          isMd: /\.(md|mdx|markdown)$/i.test(name),
        });
      }

      dirItems.sort((a, b) => Number(b.onScreen) - Number(a.onScreen) || Number(b.isMd) - Number(a.isMd) || a.raw.localeCompare(b.raw));
      this.items = [...byPath.values(), ...dirItems].slice(0, 200);
      this.scanning = false;
      this.at = 0;
      this.scroll?.scroll_to_item(0);
      cx.notify();
    });
  }

  filtered() {
    const q = this.query.trim().toLowerCase();
    if (!q) return this.items;
    return this.items.filter((it) => it.raw.toLowerCase().includes(q) || it.path.toLowerCase().includes(q));
  }

  openItem(item) {
    closeOverlay(props()?.overlay);
    openOverlay({
      mod: "file-peek",
      kind: "dialog",
      width: 0.84,
      height: 0.86,
      props: {
        role: "view",
        path: item.path,
        machine: this.ctx.machine,
        line: item.line,
        text: item.text,
        binary: item.binary,
        isImage: Boolean(item.isImage) || isImageExt(item.path),
      },
    });
  }

  quickDownload(item, cx) {
    if (this.downloadingPath) return;
    cx.spawn(async (cx) => {
      const targetDir = await pickFolder({ prompt: "Save to folder" }).catch(() => null);
      if (!targetDir) return;
      this.downloadingPath = item.path;
      cx.notify();
      try {
        const destPath = await downloadFile({ path: item.path, machine: this.ctx.machine, targetDir });
        this.downloadedRowPath = item.path;
        const seq = ++this.downloadedRowSeq;
        cx.timer.after(1500, (cx) => {
          if (this.downloadedRowSeq === seq) {
            this.downloadedRowPath = null;
            cx.notify();
          }
        });
        const name = item.path.split(/[/\\]/).pop() || "file";
        notify({ title: `Downloaded ${name}`, body: destPath, level: "success", timeout: 3500 });
      } catch (e) {
        notify({ title: "Download failed", body: String(e?.message ?? e), level: "error" });
      } finally {
        this.downloadingPath = null;
        cx.notify();
      }
    });
  }

  openTyped(cx) {
    const shown = this.filtered().slice(0, 120);
    if (shown[this.at]) {
      this.openItem(shown[this.at]);
      return;
    }
    const q = this.query.trim();
    if (!q) return;
    const path = resolveCandidate(q, this.ctx.cwd, this.ctx.machine ? null : home());
    if (!path) return;
    cx.spawn(async (cx) => {
      const isImg = isImageExt(path);
      let text = null;
      let binary = !isImg && !isTextExt(path);
      if (!isImg && !binary) {
        text = await readTextFile(path, { on: this.ctx.machine }).catch(() => null);
        if (text !== null && text.includes("\0")) {
          text = null;
          binary = true;
        }
      }
      if (text === null) {
        const ok = await fileExists(path, this.ctx.machine);
        if (!ok) {
          this.error = `Cannot open: ${path}`;
          cx.notify();
          return;
        }
        if (!isImg) binary = true;
      }
      this.openItem({ raw: q, path, line: null, text, binary, isImage: isImg });
    });
  }

  closeView() {
    this.scroll?.release();
    this.scroll = null;
    this.input?.release();
    this.input = null;
  }

  render() {
    const t = theme();
    const shown = this.filtered().slice(0, 120);
    if (this.at >= shown.length) this.at = Math.max(0, shown.length - 1);
    return v_flex().id("file-peek-picker").track_focus(this.handle).size_full().min_h(0)
      .bg(t.popover).text_color(t.foreground).p(12).gap(10).text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "down" && shown.length) {
          this.at = (this.at + 1) % shown.length;
          this.scroll?.scroll_to_item(this.at);
          cx.notify();
        } else if (e.key === "up" && shown.length) {
          this.at = (this.at + shown.length - 1) % shown.length;
          this.scroll?.scroll_to_item(this.at);
          cx.notify();
        } else if ((e.key === "pagedown" || e.key === "page_down") && shown.length) {
          this.at = Math.min(shown.length - 1, this.at + 8);
          this.scroll?.scroll_to_item(this.at);
          cx.notify();
        } else if ((e.key === "pageup" || e.key === "page_up") && shown.length) {
          this.at = Math.max(0, this.at - 8);
          this.scroll?.scroll_to_item(this.at);
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .child(
        h_flex().items_center().justify_between()
          .child(div().text_size(13.5).font_semibold().child("Open file from terminal"))
          .child(div().text_size(11).text_color(t.dim).child(this.ctx.machine ? `${this.ctx.machine} · Esc` : "Esc")),
      )
      .child(
        h_flex().h(34).flex_none().px(10).items_center().rounded(6).border_1().border_color(t.input).bg(t.background)
          .child(Input.new(this.input).flex_1().h_full().text_size(12).text_color(t.foreground)),
      )
      .when(Boolean(this.error), (e) => e.child(div().text_size(11.5).text_color(t.ansi1).child(this.error)))
      .child(
        v_flex().id("fp-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).gap(3)
          .children(
            shown.length
              ? shown.map((item, i) =>
                  h_flex().id(`fp-row-${i}`).flex_none().px(10).py(7).gap(8).rounded(6).items_center().cursor_pointer()
                    .when(i === this.at, (e) => e.bg(t.selected))
                    .hover((s) => s.bg(t.hover))
                    .on_click(() => this.openItem(item))
                    .when(Boolean(item.onScreen), (e) =>
                      e.child(div().flex_none().px(5).py(1).rounded(4).bg(t.accent + "24").text_size(10.5).text_color(t.accent).child("On screen")),
                    )
                    .when(Boolean(item.isImage), (e) =>
                      e.child(div().flex_none().px(5).py(1).rounded(4).bg(t.ansi2 + "24").text_size(10.5).text_color(t.ansi2).child("IMG")),
                    )
                    .child(div().flex_1().min_w(0).truncate().font_medium().child(item.raw))
                    .child(div().max_w(160).truncate().text_size(11).text_color(t.dim).child(item.path))
                    .child(
                      div().id(`fp-dl-${i}`).flex_none().px(6).py(2).rounded(4).bg(t.raised)
                        .text_size(11).text_color(t.muted).tooltip("Download…")
                        .hover((s) => s.bg(t.hover).text_color(t.foreground))
                        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                        .on_click((_e, cx) => { cx.stop_propagation(); this.quickDownload(item, cx); })
                        .child(this.downloadingPath === item.path ? "…" : this.downloadedRowPath === item.path ? "✓" : "↓"),
                    ),
                )
              : [
                  div().p(8).text_size(12).text_color(t.muted).child(
                    this.scanning ? "Scanning terminal & folder…" : "No matching files found. Type a path and press Enter.",
                  ),
                ],
          ),
      );
  }
}

export default class FilePeek extends View {
  init(_props, cx) {
    this.part = props()?.role === "view" ? new FilePreview() : new FilePicker();
    this.part.init(cx);
  }

  close() {
    this.part?.closeView?.();
  }

  render(cx) {
    return this.part.render(cx);
  }
}
