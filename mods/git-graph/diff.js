// Large centered diff popup opened when clicking a changed file in Git Graph.
import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { exec, readTextFile, theme, settings, props, closeOverlay } from "herdr";
import { READ, diffArgs, diffRows } from "./git.js";

const ROW_H = 22;

export class DiffModal {
  init(cx) {
    const p = props() ?? {};
    this.root = p.root;
    this.on = p.on ?? null;
    this.commit = p.commit;
    this.file = p.file;
    this.rows = null;
    this.width = 400;
    this.listId = `gd-${Math.random().toString(36).slice(2)}`;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.load(cx);
  }

  load(cx) {
    const { commit, file, root, on } = this;
    if (!commit || !file || !root) {
      this.rows = [{ kind: "", text: "No file selected" }];
      return;
    }
    cx.spawn(async (cx) => {
      let rows;
      try {
        if (commit.uncommitted && file.untracked) {
          const base = String(root).replace(/[/\\]+$/, "");
          const rel = String(file.path).replace(/^[/\\]+/, "");
          const text = await readTextFile(`${base}/${rel}`, { on }).catch(() => null);
          rows = text === null || text.includes("\0")
            ? [{ kind: "", text: "Binary or unreadable file" }]
            : diffRows(`@@ -0,0 +1 @@\n${text.slice(0, 400000).split("\n").slice(0, 3000).map((l) => `+${l}`).join("\n")}`);
        } else {
          const r = await exec("git", [...READ, ...diffArgs(commit, file.path)], { cwd: root, on });
          if (r.code !== 0) throw new Error(r.stderr.trim());
          rows = diffRows(r.stdout) ?? [{ kind: "", text: file.binary ? "Binary file changed" : "No text changes" }];
        }
      } catch (e) {
        rows = [{ kind: "", text: `Can't show this diff: ${e?.message ?? e}` }];
      }
      this.rows = rows ?? [{ kind: "", text: "No text changes" }];
      this.width = Math.max(400, ...this.rows.map((r) => (r.text?.length ?? 0) * 7.2 + 80));
      cx.notify();
    });
  }

  diffRow({ kind, number, text }, t) {
    if (kind === "@") {
      return div().w_full().px(14).h(ROW_H).flex_none().flex().items_center().truncate().bg(t.raised).text_color(t.dim).child(text);
    }
    return h_flex().w_full().h(ROW_H).flex_none().gap(12).items_center()
      .when(kind === "+", (e) => e.bg(t.ansi2 + "18"))
      .when(kind === "-", (e) => e.bg(t.ansi1 + "18"))
      .child(div().w(44).flex_none().text_right().text_color(t.dim).child(number === undefined ? "" : String(number)))
      .child(div().flex_1().min_w(0).truncate().child(text));
  }

  render() {
    const t = theme(), mono = settings().font_family ?? "JetBrains Mono";
    const p = this.file?.path ?? "", parts = p.split("/"), name = parts.pop() || p;
    const badge = this.commit?.uncommitted ? "Uncommitted" : this.commit?.hash?.slice(0, 8) ?? "";
    const add = this.file?.add ?? 0, del = this.file?.del ?? 0;
    const close = () => closeOverlay(props().overlay);
    return v_flex().id("git-graph-diff-modal").track_focus(this.handle).size_full().min_h(0)
      .bg(t.popover).text_color(t.foreground).text_size(12.5)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { close(); cx.stop_propagation(); }
      })
      .child(h_flex().h(42).flex_none().px(16).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().text_size(13).child(name))
        .when(Boolean(parts.length), (e) => e.child(div().min_w(0).truncate().text_color(t.dim).child(parts.join("/"))))
        .when(Boolean(badge), (e) => e.child(div().px(6).py(2).rounded(5).bg(t.raised).text_size(11).text_color(t.muted).child(badge)))
        .when(add > 0, (e) => e.child(div().text_size(11.5).text_color(t.ansi2).child(`+${add}`)))
        .when(del > 0, (e) => e.child(div().text_size(11.5).text_color(t.ansi1).child(`−${del}`)))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(t.dim).child("Esc"))
        .child(div().id("gd-close").px(7).py(2).rounded(5).text_color(t.muted).cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(close).child("×")))
      .child(div().flex_1().min_h(0).relative().font_family(mono).text_size(12)
        .when(!this.rows, (e) => e.child(div().p(16).text_color(t.dim).child("Loading diff…")))
        .when(Boolean(this.rows), (e) => e
          .child(div().id(`${this.listId}-x`).size_full().overflow_x_scrollbar()
            .child(div().w_full().min_w(this.width).h_full().child(
              v_virtual_list(this.listId, this.rows.length, ROW_H, (i) => String(i),
                (range) => this.rows.slice(range.start, range.end).map((r) => this.diffRow(r, t))).size_full())))
          .child(Scrollbar.vertical(this.listId).viewport_from_layout().absolute().inset_0())));
  }
}
