// Extracts file paths and bare filenames (including Chinese/Unicode names) from terminal rows,
// plus helpers to list workspace files so software-wrapped filenames (e.g. Claude Code) still match.

const TEXT_EXT = new Set([
  "md", "mdx", "markdown", "txt", "json", "yml", "yaml", "toml", "ini", "conf",
  "xml", "csv", "tsv", "sql", "sh", "ps1", "bat", "js", "mjs", "cjs", "ts",
  "tsx", "jsx", "py", "go", "rs", "java", "kt", "c", "cc", "cpp", "h", "hpp",
  "css", "scss", "html", "vue", "svelte", "env", "log", "properties", "gradle",
]);

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"]);

const EXT =
  "(?:md|mdx|markdown|txt|json|ya?ml|toml|ini|conf|xml|csv|tsv|sql|sh|ps1|bat|js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|kt|c|cc|cpp|h|hpp|css|scss|html|vue|svelte|env|log|properties|gradle|pdf|docx?|xlsx?|pptx?|zip|tar|gz|tgz|bz2|xz|7z|rar|png|jpe?g|gif|webp|svg|bmp|ico|mp3|wav|mp4|mov|db|sqlite|jar|war|whl|apk|exe|dmg|pkg|deb|rpm|iso|bin)";

export function isTextExt(path) {
  const name = String(path ?? "").split(/[/\\]/).pop() ?? "";
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  return !ext || TEXT_EXT.has(ext);
}

export function isImageExt(path) {
  const name = String(path ?? "").split(/[/\\]/).pop() ?? "";
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  return IMAGE_EXT.has(ext);
}

const FILE_RE = new RegExp(
  `(?:^|[\\s"'\`(\\[【（,，:：>])((?:~[/\\\\]|[A-Za-z]:[/\\\\]|[/\\\\]|\\.{1,2}[/\\\\])?[^\\s"'\`()\\[\\]【】（）,，。；;!！?？<>]+\\.${EXT})(?::(\\d+))?(?=$|[\\s"'\`)\\]】）,，。；;!！?？:：<>])`,
  "giu",
);

export function rowsToText(rows) {
  return (rows ?? []).map((row) => (row.cells ?? []).map((c) => c.text || " ").join("").replace(/\s+$/, ""));
}

export function joinWrappedRows(rows) {
  const lines = [];
  let current = "";
  for (const row of rows ?? []) {
    const text = (row.cells ?? []).map((c) => c.text || " ").join("").replace(/\s+$/, "");
    current += text;
    if (!row.wrapped) {
      lines.push(current);
      current = "";
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function compactText(rows) {
  return rowsToText(rows).join("").replace(/\s+/g, "");
}

export function extractCandidates(lines) {
  const seen = new Set();
  const out = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const matches = [];
    FILE_RE.lastIndex = 0;
    let m;
    while ((m = FILE_RE.exec(line)) !== null) {
      const raw = m[1].replace(/^[`'"([{【（]+|[`'")}】）.,，。；;]+$/g, "");
      const lineNum = m[2] ? Number(m[2]) : null;
      if (raw && !/^https?:\/\//i.test(raw)) matches.push({ raw, line: lineNum });
    }
    for (let j = matches.length - 1; j >= 0; j--) {
      const item = matches[j];
      if (seen.has(item.raw)) continue;
      seen.add(item.raw);
      out.push(item);
    }
  }
  return out;
}

export function resolveCandidate(raw, cwd, homeDir) {
  if (!raw) return null;
  let target = String(raw).trim();
  if (target.startsWith("~/") || target.startsWith("~\\")) {
    if (!homeDir) return null;
    target = `${String(homeDir).replace(/[/\\]+$/, "")}/${target.slice(2)}`;
  }
  if (/^([A-Za-z]:[/\\]|[/\\])/.test(target)) return target;
  if (!cwd) return null;
  const base = String(cwd).replace(/[/\\]+$/, "");
  const rel = target.replace(/^\.[\\/]/, "");
  return `${base}/${rel}`;
}

export function isWindowsTarget(cwd, on, platform, wsl) {
  if (/^[A-Za-z]:[/\\]|^\\\\/.test(String(cwd ?? ""))) return true;
  return !on && platform === "windows" && !wsl;
}

export function winListFilesArgs(cwd) {
  const escaped = String(cwd ?? "").replace(/['‘’‚‛]/g, "$&$&");
  const script =
    "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); " +
    `& { param($p) Get-ChildItem -LiteralPath $p -File -Depth 1 -ErrorAction SilentlyContinue | ` +
    `Where-Object { $_.FullName -notmatch '[/\\\\](\\.git|node_modules)[/\\\\]' } | ` +
    `Select-Object -First 200 | ForEach-Object { $_.FullName } } '${escaped}'`;
  return ["-NoProfile", "-Command", script];
}

export function unixListFilesArgs(cwd) {
  return [
    cwd,
    "-maxdepth",
    "2",
    "(",
    "-name",
    ".*",
    "-o",
    "-name",
    "node_modules",
    "-o",
    "-name",
    "vendor",
    "-o",
    "-name",
    "target",
    "-o",
    "-name",
    "dist",
    "-o",
    "-name",
    "build",
    ")",
    "-prune",
    "-o",
    "-type",
    "f",
    "-print",
  ];
}
