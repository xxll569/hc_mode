import { exec, home, openOverlay, readTextFile, settings, window as appWindow } from "herdr";
import { isImageExt, isTextExt, isWindowsTarget, resolveCandidate } from "./scan.js";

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

function cleanRawLink(raw) {
  let s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^file:\/\//i.test(s)) {
    s = s.replace(/^file:\/\/(?:localhost)?/i, "");
    if (/^\/[A-Za-z]:/.test(s)) s = s.slice(1);
    s = s.replace(/[?#].*$/, "");
    try { s = decodeURIComponent(s); } catch {}
  } else {
    s = s.replace(/(?::\d+(?::\d+)?|:\d+-\d+|#L\d+(?:-L?\d+)?)$/i, "");
  }
  return s.replace(/^['"`]+|['"`]+$/g, "");
}

async function resolveHomeDir(machine, cwd) {
  if (!machine) return home();
  const isWin = isWindowsTarget(cwd, machine, null, null);
  if (isWin) {
    const r = await exec("powershell", ["-NoProfile", "-Command", "$HOME"], { on: machine }).catch(() => null);
    return r?.code === 0 ? r.stdout.trim() || null : null;
  }
  const r = await exec("sh", ["-c", 'printf "%s" "$HOME"'], { on: machine }).catch(() => null);
  return r?.code === 0 ? r.stdout.trim() || null : null;
}

export async function handleLink(click) {
  if (click?.link?.kind !== "file") return "pass";
  const machine = click.source?.machine ?? null;
  const cwd = click.source?.cwd ?? null;
  const rawPath = click.link.path ?? cleanRawLink(click.link.raw);
  if (!rawPath) return "pass";

  let homeDir = machine ? null : home();
  if ((rawPath.startsWith("~/") || rawPath.startsWith("~\\")) && machine) {
    homeDir = await resolveHomeDir(machine, cwd);
  }
  const path = resolveCandidate(rawPath, cwd, homeDir);
  if (!path) return "pass";

  let text = null;
  let binary = false;
  let isImage = isImageExt(path);
  if (isImage) {
    const ok = await fileExists(path, machine);
    if (!ok) return "pass";
  } else if (isTextExt(path)) {
    text = await readTextFile(path, { on: machine }).catch(() => null);
    if (text === null) return "pass";
    if (text.includes("\0")) {
      text = null;
      binary = true;
    }
  } else {
    const ok = await fileExists(path, machine);
    if (!ok) return "pass";
    binary = true;
  }

  openOverlay({
    mod: "file-peek",
    kind: "dialog",
    width: 0.84,
    height: 0.86,
    props: { role: "view", path, machine, line: click.link.line ?? null, text, binary, isImage },
  });
  return "handled";
}
