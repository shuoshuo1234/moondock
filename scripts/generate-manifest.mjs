#!/usr/bin/env node
/**
 * Generate a layered incremental update manifest.json for MoonDock (Scheme A).
 * Zero external dependencies — uses only Node.js built-ins.
 *
 * Example:
 *   node scripts/generate-manifest.mjs \
 *     --root "E:\\C\\MoonVoice" \
 *     --tag "v0.1.1" \
 *     --shell-version "0.1.0" \
 *     --sidecar-version "1.0.1" \
 *     --runtime-version "1.0.0" \
 *     --notes "修复侧车并发问题" \
 *     --out "./manifest.json"
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_REPO = "shuoshuo1234/moondock";

const PROTECTED_SEGMENTS = new Set([
  "data",
  "pjy",
  "models",
  ".updates",
  "__pycache__",
]);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        out[key] = true;
      } else {
        out[key] = next;
        i++;
      }
    }
  }
  return out;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function isSkipped(relPosix) {
  const lower = relPosix.toLowerCase();
  if (lower.endsWith(".bak") || lower.endsWith(".gguf") || lower.endsWith(".log") || lower.endsWith(".tmp")) {
    return true;
  }
  const parts = lower.split("/");
  return parts.some((p) => PROTECTED_SEGMENTS.has(p));
}

function walkFiles(dir, baseDir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const relPosix = path.relative(baseDir, full).replace(/\\/g, "/");
    if (isSkipped(relPosix)) continue;
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      results.push({ full, relPosix });
    }
  }
  results.sort((a, b) => a.relPosix.localeCompare(b.relPosix));
  return results;
}

async function buildLayerEntries(
  rootDir,
  subDir,
  repo,
  tag,
  onlyFiles = null,
  modelscopeRepo = "",
  modelscopeBranch = "master"
) {
  const targetDir = path.join(rootDir, subDir);
  if (!fs.existsSync(targetDir)) return [];

  const allowSet = onlyFiles
    ? new Set(onlyFiles.map((s) => s.trim().toLowerCase()).filter(Boolean))
    : null;

  const files = walkFiles(targetDir, rootDir).filter((f) => {
    if (!allowSet) return true;
    return (
      allowSet.has(f.relPosix.toLowerCase()) ||
      allowSet.has(path.basename(f.relPosix).toLowerCase())
    );
  });

  const out = [];
  for (const f of files) {
    const stat = fs.statSync(f.full);
    const sha256 = await sha256File(f.full);
    const assetName = path.basename(f.relPosix);
    const ghUrl = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(assetName)}`;
    if (modelscopeRepo) {
      const msUrl = `https://www.modelscope.cn/models/${modelscopeRepo}/resolve/${modelscopeBranch}/releases/${tag}/${encodeURIComponent(assetName)}`;
      out.push({
        path: f.relPosix,
        url: msUrl,
        fallback_urls: [ghUrl],
        size: stat.size,
        sha256,
      });
    } else {
      out.push({
        path: f.relPosix,
        url: ghUrl,
        size: stat.size,
        sha256,
      });
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const rootDir = args.root;
  const tag = args.tag || "v0.1.0";
  const repo = args.repo || DEFAULT_REPO;
  const outPath = args.out || "manifest.json";

  if (!rootDir || !fs.existsSync(rootDir)) {
    console.error("Usage: node scripts/generate-manifest.mjs --root <MoonVoiceDir> --tag <releaseTag> [--out manifest.json]");
    process.exit(1);
  }

  const sidecarOnly = args["sidecar-only"]
    ? String(args["sidecar-only"]).split(",")
    : ["moonvoice-sidecar.exe"];

  const includeRuntime = Boolean(args["include-runtime"]);
  const runtimeOnly = args["runtime-only"]
    ? String(args["runtime-only"]).split(",")
    : null;

  const sidecarTag = args["sidecar-tag"] || tag;
  const runtimeTag = args["runtime-tag"] || tag;
  const modelscopeRepo = String(args["modelscope-repo"] || "").trim().replace(/^\/+|\/+$/g, "");
  const modelscopeBranch = String(args["modelscope-branch"] || "master").trim() || "master";
  const sidecarFiles = await buildLayerEntries(
    rootDir,
    "sidecar",
    repo,
    sidecarTag,
    sidecarOnly,
    modelscopeRepo,
    modelscopeBranch
  );
  const runtimeFiles = includeRuntime || runtimeOnly
    ? await buildLayerEntries(
        rootDir,
        path.join("backend", "runtime"),
        repo,
        runtimeTag,
        runtimeOnly,
        modelscopeRepo,
        modelscopeBranch
      )
    : [];

  const shellExePath = args["shell-exe"] || "";
  let shellSize = null;
  let shellSha256 = null;
  if (shellExePath && fs.existsSync(shellExePath)) {
    shellSize = fs.statSync(shellExePath).size;
    shellSha256 = await sha256File(shellExePath);
  }

  const changelogPath =
    args.changelog || path.resolve(process.cwd(), "ecosystem", "changelog.json");
  let changelog = [];
  if (changelogPath && fs.existsSync(changelogPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(changelogPath, "utf8"));
      if (Array.isArray(parsed)) {
        changelog = parsed.slice(0, 15);
      }
    } catch (err) {
      console.warn(`Warning: failed to parse changelog ${changelogPath}: ${err.message}`);
    }
  }

  const shellAssetName = args["shell-asset"] || "MoonDock.exe";
  const shellGhUrl = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(shellAssetName)}`;
  const shellMsUrl = modelscopeRepo
    ? `https://www.modelscope.cn/models/${modelscopeRepo}/resolve/${modelscopeBranch}/releases/${tag}/${encodeURIComponent(shellAssetName)}`
    : "";

  const manifest = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    repo,
    channel: args.channel || "stable",
    release_notes: args.notes || "",
    ...(changelog.length > 0 ? { changelog } : {}),
    shell: {
      version: args["shell-version"] || "0.1.0",
      min_supported: args["min-shell"] || "0.1.0",
      release_url: `https://github.com/${repo}/releases/tag/${tag}`,
      download_url: shellMsUrl || shellGhUrl,
      ...(shellMsUrl ? { fallback_urls: [shellGhUrl] } : {}),
      ...(shellSize !== null ? { size: shellSize } : {}),
      ...(shellSha256 ? { sha256: shellSha256 } : {}),
    },
    layers: {
      ...(sidecarFiles.length > 0
        ? {
            sidecar: {
              version: args["sidecar-version"] || tag.replace(/^v/i, ""),
              files: sidecarFiles,
            },
          }
        : {}),
      ...(runtimeFiles.length > 0
        ? {
            runtime: {
              version: args["runtime-version"] || tag.replace(/^v/i, ""),
              files: runtimeFiles,
            },
          }
        : {}),
    },
  };

  fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`Generated ${outPath}: sidecar=${sidecarFiles.length} file(s), runtime=${runtimeFiles.length} file(s).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
