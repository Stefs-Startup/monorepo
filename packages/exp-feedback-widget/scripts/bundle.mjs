import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const MAX_GZIP_BYTES = 25 * 1024;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");
const coreScrubberPath = path.resolve(
  pkgRoot,
  "../exp-feedback-core/dist/src/scrubber.js",
);
const contextJsPath = path.resolve(pkgRoot, "dist/src/context.js");
const widgetJsPath = path.resolve(pkgRoot, "dist/src/widget.js");
const indexJsPath = path.resolve(pkgRoot, "dist/src/index.js");
const outPath = path.resolve(pkgRoot, "dist/widget.js");

function stripImportsAndSourceMap(code) {
  return code
    .replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
    .replace(/\/\/# sourceMappingURL=.*$/gm, "")
    .trim();
}

function stripExports(code) {
  return code.replace(/^export\s+(?=(?:const|let|var|function|class)\b)/gm, "");
}

const scrubberCode = stripExports(
  stripImportsAndSourceMap(fs.readFileSync(coreScrubberPath, "utf8")),
);
const contextCode = stripImportsAndSourceMap(fs.readFileSync(contextJsPath, "utf8"));
const widgetCode = stripImportsAndSourceMap(fs.readFileSync(widgetJsPath, "utf8"));
const indexCode = stripImportsAndSourceMap(fs.readFileSync(indexJsPath, "utf8"))
  .replace(/^\s*export\s+\*\s+from\s+["'][^"']+["'];?\s*$/gm, "")
  .trim();

const bundled = [
  "// @cmp/exp-feedback-widget — standalone zero-framework ESM bundle",
  scrubberCode,
  contextCode,
  widgetCode,
  indexCode,
  "",
].join("\n\n");

fs.writeFileSync(outPath, bundled, "utf8");

const rawBytes = Buffer.byteLength(bundled, "utf8");
const gzipBytes = zlib.gzipSync(Buffer.from(bundled, "utf8"), { level: 9 }).length;

if (gzipBytes > MAX_GZIP_BYTES) {
  console.error(
    `Bundle size budget exceeded: ${gzipBytes} bytes gzipped > ${MAX_GZIP_BYTES} bytes limit.`,
  );
  process.exit(1);
}

console.log(
  `Built dist/widget.js (${rawBytes} B raw, ${gzipBytes} B gzipped <= ${MAX_GZIP_BYTES} B budget).`,
);
