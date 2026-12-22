import { mkdir, readdir, readFile, unlink, writeFile } from "fs/promises";
import { appHome, exec, home, window as appWindow } from "herdr";
import { isWindowsTarget } from "./scan.js";

const CHUNK_MB = 4;
const MAX_PREVIEW_CACHE = 24;

function psQuote(s) {
  return `'${String(s).replace(/['‘’‚‛]/g, "$&$&")}'`;
}

function joinPath(dir, name) {
  const base = String(dir).replace(/[/\\]+$/, "");
  const sep = base.includes("\\") || /^[A-Za-z]:/.test(base) ? "\\" : "/";
  return `${base}${sep}${name}`;
}

async function uniqueDest(dir, fileName, isWin) {
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : "";
  for (let i = 0; i < 100; i++) {
    const name = i === 0 ? fileName : `${stem} (${i})${ext}`;
    const candidate = joinPath(dir, name);
    const exists = isWin
      ? (await exec("powershell", ["-NoProfile", "-Command", `if (Test-Path -LiteralPath ${psQuote(candidate)}) { exit 0 } else { exit 1 }`])).code === 0
      : (await exec("test", ["-e", candidate])).code === 0;
    if (!exists) return candidate;
  }
  return joinPath(dir, `${stem}-${Date.now()}${ext}`);
}

async function remoteSize(path, machine, isRemoteWin) {
  if (isRemoteWin) {
    const r = await exec("powershell", ["-NoProfile", "-Command", `(Get-Item -LiteralPath ${psQuote(path)}).Length`], { on: machine });
    if (r.code !== 0) throw new Error(r.stderr.trim() || "File not found");
    return Number(r.stdout.trim()) || 0;
  }
  const r = await exec("sh", ["-c", 'wc -c < "$1"', "sz", path], { on: machine });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "File not found");
  return Number(r.stdout.trim()) || 0;
}

async function decodeAppendChunk(b64, destPath, append, isLocalWin) {
  const dataDir = joinPath(appHome(), "data");
  await mkdir(dataDir, { recursive: true });
  const tmp = joinPath(dataDir, `.fp-dl-${Date.now()}.b64`);
  await writeFile(tmp, b64.replace(/\s+/g, ""), "utf8");
  try {
    if (isLocalWin) {
      const mode = append ? "[IO.FileMode]::Append" : "[IO.FileMode]::Create";
      const cmd =
        `$b = [Convert]::FromBase64String([IO.File]::ReadAllText(${psQuote(tmp)})); ` +
        `$fs = [IO.File]::Open(${psQuote(destPath)}, ${mode}, [IO.FileAccess]::Write); ` +
        `try { $fs.Write($b, 0, $b.Length) } finally { $fs.Dispose() }`;
      const r = await exec("powershell", ["-NoProfile", "-Command", cmd]);
      if (r.code !== 0) throw new Error(r.stderr.trim() || "Write failed");
    } else {
      const op = append ? ">>" : ">";
      const r = await exec("sh", ["-c", `(base64 -d "$1" || base64 -D -i "$1") ${op} "$2"`, "dec", tmp, destPath]);
      if (r.code !== 0) throw new Error(r.stderr.trim() || "Decode failed");
    }
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

async function transferFileTo({ path, machine, destPath, onProgress = null }) {
  const isLocalWin = appWindow()?.platform === "windows";
  if (!machine) {
    if (isLocalWin) {
      const r = await exec("powershell", ["-NoProfile", "-Command", `Copy-Item -LiteralPath ${psQuote(path)} -Destination ${psQuote(destPath)} -Force`]);
      if (r.code !== 0) throw new Error(r.stderr.trim() || "Copy failed");
    } else {
      const r = await exec("cp", ["-f", path, destPath]);
      if (r.code !== 0) throw new Error(r.stderr.trim() || "Copy failed");
    }
    return destPath;
  }

  const isRemoteWin = isWindowsTarget(path, machine, null, null);
  const size = await remoteSize(path, machine, isRemoteWin);
  const chunkBytes = CHUNK_MB * 1024 * 1024;

  if (size === 0) {
    await decodeAppendChunk("", destPath, false, isLocalWin);
    return destPath;
  }

  const totalChunks = Math.ceil(size / chunkBytes);
  if (isRemoteWin) {
    for (let i = 0; i < totalChunks; i++) {
      onProgress?.(i + 1, totalChunks);
      const offset = i * chunkBytes;
      const cmd =
        `$fs = [IO.File]::OpenRead(${psQuote(path)}); ` +
        `try { $fs.Seek(${offset}, [IO.SeekOrigin]::Begin) | Out-Null; ` +
        `$buf = New-Object byte[] ${chunkBytes}; $n = $fs.Read($buf, 0, $buf.Length); ` +
        `[Convert]::ToBase64String($buf, 0, $n) } finally { $fs.Dispose() }`;
      const r = await exec("powershell", ["-NoProfile", "-Command", cmd], { on: machine, timeout: 120000 });
      if (r.code !== 0) throw new Error(r.stderr.trim() || "Remote read failed");
      await decodeAppendChunk(r.stdout, destPath, i > 0, isLocalWin);
    }
    return destPath;
  }

  for (let i = 0; i < totalChunks; i++) {
    onProgress?.(i + 1, totalChunks);
    const skip = i * CHUNK_MB;
    const r = await exec(
      "sh",
      ["-c", `dd if="$1" bs=1048576 skip=${skip} count=${CHUNK_MB} 2>/dev/null | base64`, "dl", path],
      { on: machine, timeout: 120000 },
    );
    if (r.code !== 0) throw new Error(r.stderr.trim() || "Remote read failed");
    await decodeAppendChunk(r.stdout, destPath, i > 0, isLocalWin);
  }
  return destPath;
}

function parseImageDimensions(bytes, ext) {
  if (!bytes || bytes.length < 10) return null;
  const u16be = (i) => (bytes[i] << 8) | bytes[i + 1];
  const u16le = (i) => bytes[i] | (bytes[i + 1] << 8);
  const u32be = (i) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
  const u32le = (i) => (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0;

  // PNG
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const w = u32be(16);
    const h = u32be(20);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  // GIF
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    const w = u16le(6);
    const h = u16le(8);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  // BMP
  if (bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const w = u32le(18) | 0;
    const h = Math.abs(u32le(22) | 0);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  // WebP (RIFF....WEBP)
  if (
    bytes.length >= 30 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === "VP8 " && bytes.length >= 30) {
      const w = u16le(26) & 0x3fff;
      const h = u16le(28) & 0x3fff;
      if (w > 0 && h > 0) return { width: w, height: h };
    } else if (chunk === "VP8L" && bytes.length >= 25) {
      const b = u32le(21);
      const w = (b & 0x3fff) + 1;
      const h = ((b >> 14) & 0x3fff) + 1;
      if (w > 0 && h > 0) return { width: w, height: h };
    } else if (chunk === "VP8X" && bytes.length >= 30) {
      const w = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const h = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      if (w > 0 && h > 0) return { width: w, height: h };
    }
  }
  // JPEG
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 3 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 1 >= bytes.length) break;
      const segLen = u16be(i);
      if (segLen < 2 || i + segLen > bytes.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 6 < bytes.length) {
          const h = u16be(i + 3);
          const w = u16be(i + 5);
          if (w > 0 && h > 0) return { width: w, height: h };
        }
        break;
      }
      i += segLen;
    }
  }
  // ICO
  if (bytes.length >= 10 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
    const w = bytes[6] || 256;
    const h = bytes[7] || 256;
    return { width: w, height: h };
  }
  // SVG
  if (ext === "svg") {
    const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 4096));
    const vb = head.match(/viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/i);
    if (vb) {
      const w = Math.round(Number(vb[1]));
      const h = Math.round(Number(vb[2]));
      if (w > 0 && h > 0) return { width: w, height: h };
    }
    const wm = head.match(/\bwidth\s*=\s*["']\s*([\d.]+)/i);
    const hm = head.match(/\bheight\s*=\s*["']\s*([\d.]+)/i);
    if (wm && hm) {
      const w = Math.round(Number(wm[1]));
      const h = Math.round(Number(hm[1]));
      if (w > 0 && h > 0) return { width: w, height: h };
    }
  }
  return null;
}

async function pruneCache(cacheDir) {
  try {
    const entries = await readdir(cacheDir);
    if (entries.length <= MAX_PREVIEW_CACHE) return;
    entries.sort((a, b) => b.localeCompare(a));
    await Promise.all(entries.slice(MAX_PREVIEW_CACHE).map((name) => unlink(joinPath(cacheDir, name)).catch(() => {})));
  } catch {}
}

export async function cacheImagePreview({ path, machine, onProgress = null }) {
  const cacheDir = joinPath(appHome(), "data/file-peek-cache".replace(/\//g, appWindow()?.platform === "windows" ? "\\" : "/"));
  await mkdir(cacheDir, { recursive: true });
  const rawName = String(path).split(/[/\\]/).pop() || "image.png";
  const extMatch = rawName.match(/\.([A-Za-z0-9]+)$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : "png";
  const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const destPath = joinPath(cacheDir, fileName);

  await transferFileTo({ path, machine, destPath, onProgress });
  const bytes = await readFile(destPath).catch(() => null);
  if (!bytes || bytes.length === 0) {
    await unlink(destPath).catch(() => {});
    throw new Error("Image file is empty");
  }
  const dims = parseImageDimensions(bytes, ext);
  await pruneCache(cacheDir);
  return {
    relPath: `data/file-peek-cache/${fileName}`,
    fullPath: destPath,
    width: dims?.width ?? null,
    height: dims?.height ?? null,
  };
}

export async function downloadFile({ path, machine, targetDir = null, cachedLocalPath = null, onProgress = null }) {
  const isLocalWin = appWindow()?.platform === "windows";
  const destDir = targetDir || joinPath(home(), "Downloads");
  if (isLocalWin) {
    await exec("powershell", ["-NoProfile", "-Command", `New-Item -ItemType Directory -Force -Path ${psQuote(destDir)} | Out-Null`]);
  } else {
    await exec("mkdir", ["-p", destDir]);
  }
  const fileName = String(path).split(/[/\\]/).pop() || "download";
  const destPath = await uniqueDest(destDir, fileName, isLocalWin);

  if (cachedLocalPath) {
    return transferFileTo({ path: cachedLocalPath, machine: null, destPath, onProgress });
  }
  return transferFileTo({ path, machine, destPath, onProgress });
}
