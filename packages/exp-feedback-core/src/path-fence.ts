import type {
  BatchPathFenceResult,
  FeatureManifest,
  PathFenceResult,
} from "./types.js";

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c|00|25)/i;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/;
const FORBIDDEN_SEGMENTS = new Set([".git", ".feedback-artifacts"]);
const ENV_FILE_RE = /^\.env(?:\..+)?$/i;

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Compiles a POSIX-style glob (`*`, `**`, `?`) into an anchored RegExp.
 * `*` matches within a single path segment (excludes `/`).
 * `**` matches across zero or more path segments.
 */
function compileGlob(glob: string): RegExp | null {
  if (!glob || glob.trim() !== glob) {
    return null;
  }
  if (
    glob.startsWith("/") ||
    glob.includes("\\") ||
    CONTROL_CHAR_RE.test(glob) ||
    WINDOWS_DRIVE_RE.test(glob)
  ) {
    return null;
  }

  const segments = glob.split("/");
  for (const seg of segments) {
    if (seg === "" || seg === "." || seg === "..") {
      return null;
    }
  }

  let pattern = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        // Handle `**/` so zero directories also match (e.g. `src/**/*.ts` matches `src/a.ts`).
        if (glob[i + 2] === "/") {
          pattern += "(?:.*/)?";
          i += 2;
        } else {
          pattern += ".*";
          i += 1;
        }
      } else {
        pattern += "[^/]*";
      }
    } else if (ch === "?") {
      pattern += "[^/]";
    } else {
      pattern += escapeRegexChar(ch);
    }
  }
  pattern += "$";
  return new RegExp(pattern);
}

/**
 * Validates a single repository-relative path against `manifest.allowedGlobs`.
 * Zero `node:*` imports — safe in both browser and Node 20+ runtimes.
 */
export function validatePathAgainstManifest(
  rawPath: string,
  manifest: FeatureManifest,
): PathFenceResult {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    return {
      allowed: false,
      rawPath: String(rawPath ?? ""),
      reason: "Path must be a non-empty string.",
    };
  }

  if (rawPath !== rawPath.trim()) {
    return {
      allowed: false,
      rawPath,
      reason: "Path must not have leading or trailing whitespace.",
    };
  }

  if (CONTROL_CHAR_RE.test(rawPath)) {
    return {
      allowed: false,
      rawPath,
      reason: "Path contains null byte or control characters.",
    };
  }

  if (ENCODED_TRAVERSAL_RE.test(rawPath)) {
    return {
      allowed: false,
      rawPath,
      reason: "Path contains percent-encoded traversal or separator sequences.",
    };
  }

  if (rawPath.includes("\\")) {
    return {
      allowed: false,
      rawPath,
      reason: "Path must use POSIX forward slashes; backslashes are forbidden.",
    };
  }

  if (rawPath.startsWith("/") || rawPath.startsWith("~") || WINDOWS_DRIVE_RE.test(rawPath)) {
    return {
      allowed: false,
      rawPath,
      reason: "Absolute, home-relative, and drive-prefixed paths are forbidden.",
    };
  }

  const segments = rawPath.split("/");
  for (const segment of segments) {
    if (segment.length === 0) {
      return {
        allowed: false,
        rawPath,
        reason: "Path contains empty segments or trailing slash.",
      };
    }
    if (segment === "." || segment === "..") {
      return {
        allowed: false,
        rawPath,
        reason: `Path contains disallowed dot segment "${segment}".`,
      };
    }
    if (FORBIDDEN_SEGMENTS.has(segment)) {
      return {
        allowed: false,
        rawPath,
        reason: `Path targets protected directory "${segment}".`,
      };
    }
    if (ENV_FILE_RE.test(segment)) {
      return {
        allowed: false,
        rawPath,
        reason: `Path targets protected environment file "${segment}".`,
      };
    }
  }

  if (!Array.isArray(manifest.allowedGlobs) || manifest.allowedGlobs.length === 0) {
    return {
      allowed: false,
      rawPath,
      reason: "FeatureManifest defines no allowedGlobs.",
    };
  }

  const normalizedPath = segments.join("/");
  for (const glob of manifest.allowedGlobs) {
    const regex = compileGlob(glob);
    if (regex && regex.test(normalizedPath)) {
      return {
        allowed: true,
        rawPath,
        normalizedPath,
      };
    }
  }

  return {
    allowed: false,
    rawPath,
    reason: `Path "${normalizedPath}" is outside FeatureManifest.allowedGlobs for feature "${manifest.featureId}".`,
  };
}

/**
 * Validates a batch of paths against a FeatureManifest.
 * Fails closed if the list is empty or any single path is disallowed.
 */
export function validatePathsAgainstManifest(
  rawPaths: readonly string[],
  manifest: FeatureManifest,
): BatchPathFenceResult {
  if (!Array.isArray(rawPaths) || rawPaths.length === 0) {
    const emptyViolation: PathFenceResult = {
      allowed: false,
      rawPath: "",
      reason: "At least one target path is required.",
    };
    return {
      allowed: false,
      results: [emptyViolation],
      violations: [emptyViolation],
    };
  }

  const results = rawPaths.map((p) => validatePathAgainstManifest(p, manifest));
  const violations = results.filter((r) => !r.allowed);
  return {
    allowed: violations.length === 0,
    results,
    violations,
  };
}
