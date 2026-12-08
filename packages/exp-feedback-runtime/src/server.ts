import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";

import {
  scrubSecrets,
  type FeatureManifest,
  type FeedbackSubmission,
  type ModelConfig,
} from "@cmp/exp-feedback-core";
import {
  assertValidArtifactId,
  FilesystemArtifactStore,
  InvalidArtifactIdError,
} from "./artifact-store.js";
import {
  generatePatchPlan,
  ModelRouterError,
  type ModelRouterOptions,
} from "./model-router.js";
import { renderTriageHtml } from "./triage-ui.js";
import {
  executeRefinementInDetachedWorktree,
  FenceViolationError,
  promoteArtifactToLocalBranch,
  PromoteConflictError,
  type PreviewBuilder,
} from "./worktree-engine.js";

export interface FeedbackRuntimeServerOptions {
  readonly repoRoot: string;
  readonly artifactsDir?: string;
  readonly manifests: readonly FeatureManifest[];
  readonly defaultModelConfig?: ModelConfig;
  readonly modelRouterOptions?: ModelRouterOptions;
  readonly previewBuilder?: PreviewBuilder;
  readonly baseRef?: string;
  readonly targetRef?: string;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
};

function safeDecodeUri(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new InvalidArtifactIdError(raw);
  }
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function sendHtml(res: ServerResponse, statusCode: number, html: string): void {
  res.writeHead(statusCode, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(html);
}

async function readJsonBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("Request body exceeds 1 MB limit.");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return {};
  }
  return JSON.parse(raw);
}

export function createFeedbackRuntimeHandler(options: FeedbackRuntimeServerOptions) {
  const artifactsDir =
    options.artifactsDir ?? path.join(options.repoRoot, ".feedback-artifacts");
  const store = new FilesystemArtifactStore(artifactsDir);
  const manifestMap = new Map<string, FeatureManifest>(
    options.manifests.map((m) => [m.featureId, m]),
  );

  const defaultModelConfig: ModelConfig = options.defaultModelConfig ?? {
    provider: "ollama",
    model: "qwen2.5-coder:7b",
    mode: "pool",
  };

  return async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = url.pathname;

    try {
      // 1. Triage UI
      if (method === "GET" && pathname === "/__feedback/review") {
        const selectedId = url.searchParams.get("id");
        sendHtml(res, 200, renderTriageHtml(store, selectedId));
        return;
      }

      // 2. Submit feedback -> LLM router -> detached worktree -> out-of-SCM artifact
      if (method === "POST" && pathname === "/__feedback/submit") {
        let body: unknown;
        try {
          body = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: "Invalid JSON request body." });
          return;
        }
        const submission = body as Partial<FeedbackSubmission>;
        if (
          !submission ||
          typeof submission.prompt !== "string" ||
          submission.prompt.trim().length === 0 ||
          !submission.context ||
          typeof submission.context.featureId !== "string"
        ) {
          sendJson(res, 400, { error: "Missing required prompt or context.featureId." });
          return;
        }

        const manifest = manifestMap.get(submission.context.featureId);
        if (!manifest) {
          sendJson(res, 404, {
            error: `Unknown featureId "${submission.context.featureId}".`,
          });
          return;
        }

        const modelConfig: ModelConfig = submission.modelConfig
          ? { ...defaultModelConfig, ...submission.modelConfig }
          : defaultModelConfig;

        const plan = await generatePatchPlan(
          submission as FeedbackSubmission,
          manifest,
          modelConfig,
          options.modelRouterOptions,
        );

        const artifact = await executeRefinementInDetachedWorktree({
          repoRoot: options.repoRoot,
          store,
          manifest,
          submission: submission as FeedbackSubmission,
          modelConfig,
          changes: plan.changes,
          baseRef: options.baseRef,
          previewBuilder: options.previewBuilder,
        });

        sendJson(res, 201, {
          ...artifact,
          reviewUrl: `/__feedback/review?id=${encodeURIComponent(artifact.id)}`,
        });
        return;
      }

      // 3. List artifacts
      if (method === "GET" && pathname === "/__feedback/artifacts") {
        sendJson(res, 200, { artifacts: store.listArtifacts() });
        return;
      }

      // 4. Artifact-specific routes
      const rejectMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)\/reject$/);
      if (method === "POST" && rejectMatch) {
        const id = safeDecodeUri(rejectMatch[1]);
        assertValidArtifactId(id);
        const body = (await readJsonBody(req).catch(() => ({}))) as { reason?: string };
        const existing = store.getArtifact(id);
        if (!existing) {
          sendJson(res, 404, { error: `Artifact "${id}" not found.` });
          return;
        }
        if (existing.status === "promoted") {
          sendJson(res, 409, {
            error: `Artifact "${id}" is already promoted to "${existing.promotedBranch ?? ""}" and cannot be rejected.`,
          });
          return;
        }
        // Zero git operations on reject!
        const updated = store.updateStatus(id, "rejected", {
          rejectionReason: typeof body.reason === "string" ? body.reason : "Rejected during triage",
        });
        sendJson(res, 200, updated);
        return;
      }

      const acceptMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)\/accept$/);
      if (method === "POST" && acceptMatch) {
        const id = safeDecodeUri(acceptMatch[1]);
        assertValidArtifactId(id);
        const existing = store.getArtifact(id);
        if (!existing) {
          sendJson(res, 404, { error: `Artifact "${id}" not found.` });
          return;
        }
        const manifest = manifestMap.get(existing.featureId);
        if (!manifest) {
          sendJson(res, 404, { error: `Unknown featureId "${existing.featureId}".` });
          return;
        }
        const promoted = promoteArtifactToLocalBranch({
          repoRoot: options.repoRoot,
          store,
          artifactId: id,
          manifest,
          targetRef: options.targetRef,
        });
        sendJson(res, 200, promoted);
        return;
      }

      const previewMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)\/preview(?:\/(.*))?$/);
      if (method === "GET" && previewMatch) {
        const id = safeDecodeUri(previewMatch[1]);
        assertValidArtifactId(id);
        const rawRel = previewMatch[2] && previewMatch[2].length > 0 ? previewMatch[2] : "index.html";
        const relFile = safeDecodeUri(rawRel);
        const previewRoot = store.previewDir(id);
        if (!fs.existsSync(previewRoot)) {
          sendJson(res, 404, { error: "Preview asset not found." });
          return;
        }
        const realPreviewRoot = fs.realpathSync(previewRoot);
        const resolved = path.resolve(realPreviewRoot, relFile);
        if (
          resolved !== realPreviewRoot &&
          !resolved.startsWith(`${realPreviewRoot}${path.sep}`)
        ) {
          sendJson(res, 403, { error: "Preview path traversal blocked." });
          return;
        }
        if (!fs.existsSync(resolved)) {
          sendJson(res, 404, { error: "Preview asset not found." });
          return;
        }
        const realResolved = fs.realpathSync(resolved);
        if (
          realResolved !== realPreviewRoot &&
          !realResolved.startsWith(`${realPreviewRoot}${path.sep}`)
        ) {
          sendJson(res, 403, { error: "Preview symlink escape blocked." });
          return;
        }
        if (!fs.statSync(realResolved).isFile()) {
          sendJson(res, 404, { error: "Preview asset not found." });
          return;
        }
        const ext = path.extname(realResolved).toLowerCase();
        res.writeHead(200, {
          "content-type": MIME_TYPES[ext] ?? "application/octet-stream",
          "content-security-policy": "sandbox allow-scripts",
          "cache-control": "no-store",
        });
        res.end(fs.readFileSync(realResolved));
        return;
      }

      const detailMatch = pathname.match(/^\/__feedback\/artifacts\/([^/]+)$/);
      if (method === "GET" && detailMatch) {
        const id = safeDecodeUri(detailMatch[1]);
        assertValidArtifactId(id);
        const artifact = store.getArtifact(id);
        if (!artifact) {
          sendJson(res, 404, { error: `Artifact "${id}" not found.` });
          return;
        }
        const patch = store.readPatchDiff(id);
        sendJson(res, 200, { ...artifact, patchDiff: patch.diff, patchTruncated: patch.truncated });
        return;
      }

      sendJson(res, 404, { error: "Not found." });
    } catch (err) {
      if (err instanceof InvalidArtifactIdError) {
        sendJson(res, err.statusCode, { error: scrubSecrets(err.message) });
        return;
      }
      if (err instanceof FenceViolationError) {
        sendJson(res, 422, {
          error: scrubSecrets(err.message),
          violations: err.violations,
        });
        return;
      }
      if (err instanceof PromoteConflictError) {
        sendJson(res, 409, { error: scrubSecrets(err.message) });
        return;
      }
      if (err instanceof ModelRouterError) {
        sendJson(res, err.statusCode, { error: scrubSecrets(err.message) });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: scrubSecrets(message) });
    }
  };
}

export function createFeedbackRuntimeServer(
  options: FeedbackRuntimeServerOptions,
): http.Server {
  const handler = createFeedbackRuntimeHandler(options);
  return http.createServer((req, res) => {
    void handler(req, res);
  });
}
