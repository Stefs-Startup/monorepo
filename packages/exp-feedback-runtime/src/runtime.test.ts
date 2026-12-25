import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import type { FeatureManifest } from "@cmp/exp-feedback-core";
import { FilesystemArtifactStore } from "./artifact-store.js";
import {
  collectFencedSourceFiles,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_TOTAL_BYTES,
  generatePatchPlan,
  OLLAMA_MAX_FILE_BYTES,
  OLLAMA_MAX_TOTAL_BYTES,
  type FetchLike,
} from "./model-router.js";
import { createFeedbackRuntimeServer } from "./server.js";
import {
  applyResilientReplace,
  buildGhPrCommand,
  buildPrPayload,
  cleanGitEnv,
  formatConventionalPrSubject,
  isPublicRoutableOrigin,
  parseFeedbackCommitTrailers,
  PromoteConflictError,
  resolveGithubRepoFromRemote,
} from "./worktree-engine.js";

function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", args, { cwd, env: cleanGitEnv(), encoding: "utf8" }).trim();
}

function createTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exp006-test-repo-"));
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.name", "Test User"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  fs.mkdirSync(path.join(dir, "apps/web/src/features/checkout"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "apps/web/src/features/checkout/cta.ts"),
    'export const CTA_LABEL = "Buy Now";\n',
    "utf8",
  );
  fs.writeFileSync(path.join(dir, "README.md"), "# Temp Repo\n", "utf8");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "initial commit"]);
  return dir;
}

const MANIFEST: FeatureManifest = {
  featureId: "checkout-cta",
  name: "Checkout CTA",
  allowedGlobs: ["apps/web/src/features/checkout/**/*.ts"],
};

describe("@cmp/exp-feedback-runtime model router (REQ-EXP006-04)", () => {
  it("routes Ollama, OpenAI, Anthropic, and Gemini via raw fetch() without leaking BYOK keys", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, headers });

      const plan = JSON.stringify({
        summary: "Update CTA label",
        changes: [
          {
            path: "apps/web/src/features/checkout/cta.ts",
            action: "modify",
            content: 'export const CTA_LABEL = "Complete Order";\n',
          },
        ],
      });

      if (url.includes("anthropic.com")) {
        return new Response(
          JSON.stringify({ content: [{ type: "text", text: plan }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: plan } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const submission = {
      prompt: "Change CTA label",
      context: {
        featureId: "checkout-cta",
        route: "/checkout",
        selector: "#cta",
        domSnippet: "<button>Buy Now</button>",
        consoleErrors: [],
      },
    };

    for (const provider of ["ollama", "openai", "anthropic", "gemini"] as const) {
      const result = await generatePatchPlan(
        submission,
        MANIFEST,
        {
          provider,
          model: "test-model",
          mode: provider === "ollama" ? "pool" : "byok",
          apiKey: provider === "ollama" ? undefined : "sk-proj-byokSecret123456789",
        },
        { fetchImpl: mockFetch },
      );
      assert.equal(result.changes.length, 1);
      assert.equal(result.changes[0].path, "apps/web/src/features/checkout/cta.ts");
    }

    assert.equal(calls.length, 4);
    assert.ok(calls[0].url.includes("11434"));
    assert.ok(calls[1].url.includes("openai.com"));
    assert.ok(calls[2].url.includes("anthropic.com"));
    assert.equal(calls[2].headers["x-api-key"], "sk-proj-byokSecret123456789");
    assert.ok(calls[3].url.includes("generativelanguage.googleapis.com"));
  });

  it("scrubs BYOK keys if upstream error body echoes them", async () => {
    const failingFetch: FetchLike = async () =>
      new Response("Invalid key sk-proj-echoedSecret99999999", { status: 401 });

    await assert.rejects(
      () =>
        generatePatchPlan(
          {
            prompt: "test",
            context: {
              featureId: "checkout-cta",
              route: "/",
              selector: "body",
              domSnippet: "",
              consoleErrors: [],
            },
          },
          MANIFEST,
          {
            provider: "openai",
            model: "gpt-4o-mini",
            mode: "byok",
            apiKey: "sk-proj-echoedSecret99999999",
          },
          { fetchImpl: failingFetch },
        ),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.message.includes("echoedSecret99999999"), false);
        assert.ok(err.message.includes("[REDACTED]"));
        return true;
      },
    );
  });

  it("scrubs secrets from submission.context BEFORE sending request body to upstream LLM", async () => {
    let outboundBody = "";
    const captureFetch: FetchLike = async (_input, init) => {
      outboundBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ changes: [] }) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    await generatePatchPlan(
      {
        prompt: "Fix button for alice@example.com",
        context: {
          featureId: "checkout-cta",
          route: "/checkout?api_key=superSecretRouteKey123",
          selector: "#cta",
          domSnippet: '<input value="sk-proj-secretDomToken999999" />',
          consoleErrors: [
            {
              timestamp: "2026-12-06T00:00:00Z",
              level: "error",
              message: "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig",
            },
          ],
        },
      },
      MANIFEST,
      { provider: "ollama", model: "qwen2.5-coder:7b", mode: "pool" },
      { fetchImpl: captureFetch },
    );

    assert.equal(outboundBody.includes("alice@example.com"), false);
    assert.equal(outboundBody.includes("superSecretRouteKey123"), false);
    assert.equal(outboundBody.includes("secretDomToken999999"), false);
    assert.equal(outboundBody.includes("eyJhbGciOiJIUzI1NiJ9"), false);
    assert.ok(outboundBody.includes("[REDACTED]"));
  });

  it("uses compact fenced-context budget for local Ollama while preserving full budget for cloud providers", async () => {
    const repoRoot = createTempRepo();
    try {
      // Create three 10 KB allowed files (~30 KB total)
      const chunk10kb = "// " + "x".repeat(10 * 1024) + "\n";
      fs.writeFileSync(
        path.join(repoRoot, "apps/web/src/features/checkout/a.ts"),
        `export const A = 1;\n${chunk10kb}`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(repoRoot, "apps/web/src/features/checkout/b.ts"),
        `export const B = 2;\n${chunk10kb}`,
        "utf8",
      );
      fs.writeFileSync(
        path.join(repoRoot, "apps/web/src/features/checkout/c.ts"),
        `export const C = 3;\n${chunk10kb}`,
        "utf8",
      );

      let capturedUserContent = "";
      const captureFetch: FetchLike = async (_input, init) => {
        const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ role: string; content: string }>;
        };
        capturedUserContent =
          parsedBody.messages?.find((m) => m.role === "user")?.content ?? "";
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ changes: [] }) } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      };

      const submission = {
        prompt: "Keep CTA concise",
        context: {
          featureId: "checkout-cta",
          route: "/checkout",
          selector: "#cta",
          domSnippet: "<button>Buy Now</button>",
          consoleErrors: [],
        },
      };

      // 1. Ollama uses compact 2048B/file and 4096B total cap
      await generatePatchPlan(
        submission,
        MANIFEST,
        { provider: "ollama", model: "qwen2.5:0.5b", mode: "pool" },
        { fetchImpl: captureFetch, repoRoot },
      );

      const ollamaPrompt = JSON.parse(capturedUserContent) as {
        sourceFiles?: Array<{ path: string; content: string; truncated: boolean }>;
      };
      assert.ok(Array.isArray(ollamaPrompt.sourceFiles));
      assert.ok(ollamaPrompt.sourceFiles.length >= 1);
      const ollamaTotalBytes = ollamaPrompt.sourceFiles.reduce(
        (sum, f) => sum + Buffer.byteLength(f.content, "utf8"),
        0,
      );
      assert.ok(
        ollamaTotalBytes <= OLLAMA_MAX_TOTAL_BYTES,
        `Expected Ollama total context <= ${OLLAMA_MAX_TOTAL_BYTES}, got ${ollamaTotalBytes}`,
      );
      for (const file of ollamaPrompt.sourceFiles) {
        assert.ok(
          Buffer.byteLength(file.content, "utf8") <= OLLAMA_MAX_FILE_BYTES,
          `Expected Ollama file ${file.path} <= ${OLLAMA_MAX_FILE_BYTES}`,
        );
      }
      assert.ok(
        ollamaPrompt.sourceFiles.some((f) => f.truncated),
        "Expected large file to be truncated under Ollama compact budget",
      );

      // 2. Cloud provider (gemini) uses 16KB/file, 32KB total budget (larger than Ollama)
      await generatePatchPlan(
        submission,
        MANIFEST,
        { provider: "gemini", model: "gemini-2.5-flash", mode: "byok", apiKey: "AIzaFakeKeyForBudgetTest123456" },
        { fetchImpl: captureFetch, repoRoot },
      );

      const geminiPrompt = JSON.parse(capturedUserContent) as {
        sourceFiles?: Array<{ path: string; content: string; truncated: boolean }>;
      };
      assert.ok(Array.isArray(geminiPrompt.sourceFiles));
      const geminiTotalBytes = geminiPrompt.sourceFiles.reduce(
        (sum, f) => sum + Buffer.byteLength(f.content, "utf8"),
        0,
      );
      assert.ok(
        geminiTotalBytes <= DEFAULT_MAX_TOTAL_BYTES,
        `Expected Gemini total context <= ${DEFAULT_MAX_TOTAL_BYTES}, got ${geminiTotalBytes}`,
      );
      assert.equal(geminiPrompt.sourceFiles.length, 4);
      for (const file of geminiPrompt.sourceFiles) {
        assert.ok(
          Buffer.byteLength(file.content, "utf8") <= DEFAULT_MAX_FILE_BYTES,
          `Expected Gemini file ${file.path} <= ${DEFAULT_MAX_FILE_BYTES}`,
        );
      }
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });
});

describe("@cmp/exp-feedback-runtime end-to-end detached worktree, triage UI, reject, and atomic promote (REQ-EXP006-01, REQ-EXP006-04, REQ-EXP006-05)", () => {
  it("runs full Stage 1 lifecycle with zero main-worktree mutation, 422 fence, zero-git reject, and 200/409 promote", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    let nextModelChanges = [
      {
        path: "apps/web/src/features/checkout/cta.ts",
        action: "modify",
        content: 'export const CTA_LABEL = "Complete Order";\n',
      },
    ];

    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Refine CTA copy",
                  changes: nextModelChanges,
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Fence violation returns 422 and leaves 0 orphaned worktrees
      nextModelChanges = [
        {
          path: "README.md",
          action: "modify",
          content: "pwned\n",
        },
      ];
      const violationRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Edit README outside fence",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(violationRes.status, 422);
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);

      // 2. Valid submission with BYOK key -> 201, zero BYOK leaks, zero main-worktree mutations
      nextModelChanges = [
        {
          path: "apps/web/src/features/checkout/cta.ts",
          action: "modify",
          content: 'export const CTA_LABEL = "Complete Order";\n',
        },
      ];
      const byokSecret = "sk-proj-superSecretBYOK99999";
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Make CTA say Complete Order (contact alice@example.com)",
          context: {
            featureId: "checkout-cta",
            route: "/checkout?api_key=leak123",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
          modelConfig: {
            provider: "openai",
            model: "gpt-4o-mini",
            mode: "byok",
            apiKey: byokSecret,
          },
        }),
      });
      assert.equal(submitRes.status, 201);
      const art1 = (await submitRes.json()) as { id: string; status: string };
      assert.equal(art1.status, "pending_review");

      // Main worktree file must be completely untouched
      assert.equal(
        fs.readFileSync(path.join(repoRoot, "apps/web/src/features/checkout/cta.ts"), "utf8"),
        'export const CTA_LABEL = "Buy Now";\n',
      );
      // Temp detached worktree must be cleaned up
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);

      // Verify zero BYOK key or email leaked to disk
      const metaDisk = fs.readFileSync(path.join(artifactsDir, art1.id, "meta.json"), "utf8");
      const indexDisk = fs.readFileSync(path.join(artifactsDir, "index.jsonl"), "utf8");
      assert.equal(metaDisk.includes(byokSecret), false);
      assert.equal(indexDisk.includes(byokSecret), false);
      assert.equal(metaDisk.includes("alice@example.com"), false);
      assert.equal(metaDisk.includes("leak123"), false);

      // 3. Triage UI renders sandboxed iframe + prompt + diff
      const reviewRes = await fetch(`${baseUrl}/__feedback/review?id=${encodeURIComponent(art1.id)}`);
      assert.equal(reviewRes.status, 200);
      const reviewHtml = await reviewRes.text();
      assert.ok(reviewHtml.includes('sandbox="allow-scripts"'));
      assert.equal(reviewHtml.includes("allow-same-origin"), false);
      assert.ok(reviewHtml.includes("Complete Order"));

      // Preview endpoint serves index.html with CSP sandbox header
      const previewRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art1.id)}/preview/index.html`,
      );
      assert.equal(previewRes.status, 200);
      assert.equal(previewRes.headers.get("content-security-policy"), "sandbox allow-scripts");

      // 4. Reject performs ZERO git operations
      const branchesBeforeReject = git(repoRoot, ["branch", "--list"]);
      const rejectRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art1.id)}/reject`,
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      );
      assert.equal(rejectRes.status, 200);
      const rejected = (await rejectRes.json()) as { status: string };
      assert.equal(rejected.status, "rejected");
      assert.equal(git(repoRoot, ["branch", "--list"]), branchesBeforeReject);

      // 5. Submit a second artifact and Accept/Promote -> creates local branch refine/<featureId>/<id>
      const submitRes2 = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Promote CTA copy update",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(submitRes2.status, 201);
      const art2 = (await submitRes2.json()) as { id: string };

      const acceptRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art2.id)}/accept`,
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      );
      assert.equal(acceptRes.status, 200);
      const promoted = (await acceptRes.json()) as { status: string; promotedBranch: string };
      assert.equal(promoted.status, "promoted");
      assert.equal(promoted.promotedBranch, `refine/checkout-cta/${art2.id}`);

      // Verify branch exists locally with the patch, while main worktree is untouched
      const promotedFile = git(repoRoot, [
        "show",
        `${promoted.promotedBranch}:apps/web/src/features/checkout/cta.ts`,
      ]);
      assert.equal(promotedFile, 'export const CTA_LABEL = "Complete Order";');
      assert.equal(git(repoRoot, ["branch", "--show-current"]), "main");
      assert.equal(
        fs.readFileSync(path.join(repoRoot, "apps/web/src/features/checkout/cta.ts"), "utf8"),
        'export const CTA_LABEL = "Buy Now";\n',
      );

      // 6. Conflict on Accept/Promote -> returns 409 and creates ZERO branch
      const submitRes3 = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Conflicting update",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(submitRes3.status, 201);
      const art3 = (await submitRes3.json()) as { id: string };

      // Advance main with a conflicting edit to cta.ts
      fs.writeFileSync(
        path.join(repoRoot, "apps/web/src/features/checkout/cta.ts"),
        'export const CTA_LABEL = "Different Main Value";\n',
        "utf8",
      );
      git(repoRoot, ["add", "apps/web/src/features/checkout/cta.ts"]);
      git(repoRoot, ["commit", "-m", "conflicting main commit"]);

      const conflictRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art3.id)}/accept`,
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      );
      assert.equal(conflictRes.status, 409);
      const branchCheck = git(repoRoot, ["branch", "--list", `refine/checkout-cta/${art3.id}`]);
      assert.equal(branchCheck, "");

      // Verify JSONL index recorded events
      const store = new FilesystemArtifactStore(artifactsDir);
      assert.ok(store.readIndex().length >= 5);

      // 7. Invalid artifact ID returns HTTP 400 (not 500)
      const badIdRes = await fetch(`${baseUrl}/__feedback/artifacts/bad!id`);
      assert.equal(badIdRes.status, 400);

      // 8. Promoting a rejected artifact returns HTTP 409 and creates 0 branches
      const promoteRejectedRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art1.id)}/accept`,
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      );
      assert.equal(promoteRejectedRes.status, 409);

      // 9. Tampered patch.diff touching a file outside FeatureManifest fails closed with 422 on /accept
      const tamperedPatch = [
        "diff --git a/README.md b/README.md",
        "--- a/README.md",
        "+++ b/README.md",
        "@@ -1 +1 @@",
        "-# Temp Repo",
        "+# Tampered Outside Fence",
        "",
      ].join("\n");
      fs.writeFileSync(store.patchPath(art3.id), tamperedPatch, "utf8");
      const tamperedAcceptRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art3.id)}/accept`,
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      );
      assert.equal(tamperedAcceptRes.status, 422);
      assert.equal(git(repoRoot, ["branch", "--list", `refine/checkout-cta/${art3.id}`]), "");

      // 10. Preview symlink escape returns HTTP 403
      const outsideSecret = path.join(os.tmpdir(), `exp006-secret-${Date.now()}.txt`);
      fs.writeFileSync(outsideSecret, "TOP_SECRET_OUTSIDE", "utf8");
      try {
        fs.symlinkSync(outsideSecret, path.join(store.previewDir(art1.id), "escape.txt"));
        const previewEscapeRes = await fetch(
          `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art1.id)}/preview/escape.txt`,
        );
        assert.equal(previewEscapeRes.status, 403);
      } finally {
        fs.rmSync(outsideSecret, { force: true });
      }

      // 11. Worktree symlink escape inside allowedGlobs returns HTTP 422 and never overwrites outside file
      const outsideVictim = path.join(os.tmpdir(), `exp006-victim-${Date.now()}.txt`);
      fs.writeFileSync(outsideVictim, "UNTOUCHED_VICTIM", "utf8");
      try {
        fs.symlinkSync(outsideVictim, path.join(repoRoot, "apps/web/src/features/checkout/symlink.ts"));
        git(repoRoot, ["add", "apps/web/src/features/checkout/symlink.ts"]);
        git(repoRoot, ["commit", "-m", "add symlink inside feature dir"]);

        nextModelChanges = [
          {
            path: "apps/web/src/features/checkout/symlink.ts",
            action: "modify",
            content: "OVERWRITTEN_BY_MODEL\n",
          },
        ];
        const symlinkRes = await fetch(`${baseUrl}/__feedback/submit`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prompt: "Attempt symlink overwrite",
            context: {
              featureId: "checkout-cta",
              route: "/checkout",
              selector: "#cta",
              domSnippet: "<button>Buy Now</button>",
              consoleErrors: [],
            },
          }),
        });
        assert.equal(symlinkRes.status, 422);
        assert.equal(fs.readFileSync(outsideVictim, "utf8"), "UNTOUCHED_VICTIM");
        assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);
      } finally {
        fs.rmSync(outsideVictim, { force: true });
      }

      // 12. Rejecting an already-promoted artifact returns 409 and preserves promoted status
      const rejectPromotedRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art2.id)}/reject`,
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      );
      assert.equal(rejectPromotedRes.status, 409);
      assert.equal(store.getArtifact(art2.id)?.status, "promoted");

      // Triage UI disables action buttons on terminal (promoted) artifacts and meets 44px target size
      const promotedReviewHtml = await (
        await fetch(`${baseUrl}/__feedback/review?id=${encodeURIComponent(art2.id)}`)
      ).text();
      assert.ok(promotedReviewHtml.includes("min-height: 44px"));
      assert.ok(promotedReviewHtml.includes('id="btn-reject" class="btn btn-danger" type="button" data-id="' + art2.id + '" disabled'));
      assert.ok(promotedReviewHtml.includes('id="btn-accept" class="btn btn-primary" type="button" data-id="' + art2.id + '" disabled'));

      // 13. Pre-existing target local branch refuses overwrite with HTTP 409
      nextModelChanges = [
        {
          path: "apps/web/src/features/checkout/cta.ts",
          action: "modify",
          content: 'export const CTA_LABEL = "Fresh Update";\n',
        },
      ];
      const submitRes4 = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Branch collision test",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(submitRes4.status, 201);
      const art4 = (await submitRes4.json()) as { id: string };
      const collidingBranch = `refine/checkout-cta/${art4.id}`;
      git(repoRoot, ["branch", collidingBranch]);
      const headBeforeCollision = git(repoRoot, ["rev-parse", collidingBranch]);

      const branchCollisionRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art4.id)}/accept`,
        { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      );
      assert.equal(branchCollisionRes.status, 409);
      assert.equal(git(repoRoot, ["rev-parse", collidingBranch]), headBeforeCollision);
      assert.equal(store.getArtifact(art4.id)?.status, "pending_review");
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("has zero node:sqlite imports in production source files", () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url));
    const srcDir = path.resolve(testDir, "../../src");
    const files = fs
      .readdirSync(srcDir)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    assert.ok(files.length >= 5);
    for (const file of files) {
      const content = fs.readFileSync(path.join(srcDir, file), "utf8");
      assert.equal(content.includes("node:sqlite"), false, `Found node:sqlite in ${file}`);
    }
  });

  it("injects fenced allowedGlobs source files into LLM prompt, scrubs secrets, respects size caps, and excludes out-of-glob files", async () => {
    const repoRoot = createTempRepo();
    try {
      // Add a secret inside an allowed file and a separate out-of-glob file
      fs.writeFileSync(
        path.join(repoRoot, "apps/web/src/features/checkout/cta.ts"),
        'export const CTA_LABEL = "Buy Now";\n// token sk-proj-sourceSecret123456789\n',
        "utf8",
      );
      fs.writeFileSync(
        path.join(repoRoot, "README.md"),
        "# Out Of Fence Secret Marker DO_NOT_INCLUDE_README\n",
        "utf8",
      );

      let capturedUserContent = "";
      const captureFetch: FetchLike = async (_input, init) => {
        const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
          messages?: Array<{ role: string; content: string }>;
        };
        const userMsg = parsedBody.messages?.find((m) => m.role === "user");
        capturedUserContent = userMsg?.content ?? "";
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "No-op",
                    changes: [
                      {
                        path: "apps/web/src/features/checkout/cta.ts",
                        action: "modify",
                        content: 'export const CTA_LABEL = "Buy Now!";\n',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      };

      await generatePatchPlan(
        {
          prompt: "Refine CTA copy",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        },
        MANIFEST,
        { provider: "ollama", model: "qwen2.5-coder:7b", mode: "pool" },
        { fetchImpl: captureFetch, repoRoot },
      );

      const parsedPrompt = JSON.parse(capturedUserContent) as {
        sourceFiles?: Array<{ path: string; content: string; truncated: boolean }>;
      };
      assert.ok(Array.isArray(parsedPrompt.sourceFiles));
      assert.equal(parsedPrompt.sourceFiles.length, 1);
      assert.equal(parsedPrompt.sourceFiles[0].path, "apps/web/src/features/checkout/cta.ts");
      assert.ok(parsedPrompt.sourceFiles[0].content.includes('CTA_LABEL = "Buy Now"'));
      assert.equal(parsedPrompt.sourceFiles[0].content.includes("sourceSecret123456789"), false);
      assert.ok(parsedPrompt.sourceFiles[0].content.includes("[REDACTED]"));
      assert.equal(capturedUserContent.includes("DO_NOT_INCLUDE_README"), false);
      assert.equal(capturedUserContent.includes("README.md"), false);
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("returns HTTP 422 with scrubbed error, writes 0 artifacts, and cleans up worktree when verifyWorktree fails", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    let verifiedWorktreeDir = "";
    let verifiedChangedFiles: readonly string[] = [];

    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Broken syntax change",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "modify",
                      content: "export const CTA_LABEL = ;\n",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
      verifyWorktree: async ({ worktreeDir, changedFiles }) => {
        verifiedWorktreeDir = worktreeDir;
        verifiedChangedFiles = changedFiles;
        assert.ok(fs.existsSync(path.join(worktreeDir, "apps/web/src/features/checkout/cta.ts")));
        return {
          ok: false,
          error: "TS1109: Expression expected (leaked sk-proj-verifySecret99999999)",
        };
      },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const res = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Break syntax",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });

      assert.equal(res.status, 422);
      const body = (await res.json()) as { error: string };
      assert.ok(body.error.includes("TS1109"));
      assert.equal(body.error.includes("verifySecret99999999"), false);
      assert.ok(body.error.includes("[REDACTED]"));

      // Verify callback received the detached worktree and changedFiles
      assert.ok(verifiedWorktreeDir.length > 0);
      assert.deepEqual(verifiedChangedFiles, ["apps/web/src/features/checkout/cta.ts"]);
      // Temp worktree must be completely cleaned up
      assert.equal(fs.existsSync(verifiedWorktreeDir), false);
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);
      // Zero artifacts written
      const store = new FilesystemArtifactStore(artifactsDir);
      assert.equal(store.listArtifacts().length, 0);
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("generates Before/After test deploy previews, checks live mergeability + PR payload, cleans baseline on verify fail, and renders side-by-side triage UI", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    let failVerify = true;
    let previewCalls = 0;

    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Update CTA label for clarity",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "modify",
                      content: 'export const CTA_LABEL = "Complete Order Now";\n',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
      verifyWorktree: () =>
        failVerify ? { ok: false, error: "Simulated compile failure" } : { ok: true },
      previewBuilder: ({ worktreeDir, previewDir }) => {
        previewCalls += 1;
        const content = fs.readFileSync(
          path.join(worktreeDir, "apps/web/src/features/checkout/cta.ts"),
          "utf8",
        );
        fs.mkdirSync(previewDir, { recursive: true });
        fs.writeFileSync(
          path.join(previewDir, "index.html"),
          `<!doctype html><html><body><pre>${content}</pre></body></html>`,
          "utf8",
        );
      },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. When verifyWorktree fails, baseline-preview and artifact dir are cleaned up so 0 artifacts remain
      const failRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Update CTA label",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(failRes.status, 422);
      assert.equal(
        previewCalls,
        2,
        "Baseline preview ran on initial attempt and 1-turn self-heal retry before verify failed",
      );
      if (fs.existsSync(artifactsDir)) {
        const remainingDirs = fs
          .readdirSync(artifactsDir, { withFileTypes: true })
          .filter((d) => d.isDirectory());
        assert.equal(remainingDirs.length, 0, "Expected 0 artifact dirs after verify failure");
      }

      // 2. When verifyWorktree passes, both baseline-preview (Before) and preview (After) are generated
      failVerify = false;
      previewCalls = 0;
      const okRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Make CTA say Complete Order Now for alice@example.com",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(okRes.status, 201);
      assert.equal(previewCalls, 2, "Expected previewBuilder to run once for baseline and once for candidate");
      const art = (await okRes.json()) as { id: string };

      const store = new FilesystemArtifactStore(artifactsDir);
      assert.equal(store.hasBaselinePreview(art.id), true);

      // Serve Before (baseline-preview) and After (preview) with CSP sandbox header
      const beforeRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/baseline-preview/index.html`,
      );
      assert.equal(beforeRes.status, 200);
      assert.equal(beforeRes.headers.get("content-security-policy"), "sandbox allow-scripts");
      const beforeHtml = await beforeRes.text();
      assert.ok(beforeHtml.includes("Buy Now"));
      assert.equal(beforeHtml.includes("Complete Order Now"), false);

      const afterRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/preview/index.html`,
      );
      assert.equal(afterRes.status, 200);
      assert.equal(afterRes.headers.get("content-security-policy"), "sandbox allow-scripts");
      const afterHtml = await afterRes.text();
      assert.ok(afterHtml.includes("Complete Order Now"));
      assert.equal(afterHtml.includes("Buy Now"), false);

      // Symlink escape on baseline-preview is blocked with 403
      const outsideSecret = path.join(os.tmpdir(), `exp006-baseline-secret-${Date.now()}.txt`);
      fs.writeFileSync(outsideSecret, "BASELINE_SECRET", "utf8");
      try {
        fs.symlinkSync(outsideSecret, path.join(store.baselinePreviewDir(art.id), "escape.txt"));
        const escapeRes = await fetch(
          `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/baseline-preview/escape.txt`,
        );
        assert.equal(escapeRes.status, 403);
      } finally {
        fs.rmSync(outsideSecret, { force: true });
      }

      // 3. Clean base -> mergeability.mergeable === true on both /artifacts/:id and /artifacts/:id/pr
      const detailRes = await fetch(`${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}`);
      assert.equal(detailRes.status, 200);
      const detail = (await detailRes.json()) as {
        hasBaselinePreview: boolean;
        mergeability: { mergeable: boolean; targetRef: string; branchName: string };
        prPayload: { title: string; branchName: string; baseRef: string; mergeable: boolean; body: string };
      };
      assert.equal(detail.hasBaselinePreview, true);
      assert.equal(detail.mergeability.mergeable, true);
      assert.equal(detail.mergeability.branchName, `refine/checkout-cta/${art.id}`);
      assert.equal(detail.prPayload.mergeable, true);
      assert.ok(detail.prPayload.title.includes("feat(checkout-cta):"));
      assert.equal(detail.prPayload.body.includes("http://127.0.0.1"), false);
      assert.ok(detail.prPayload.body.includes("guest-pr-preview.sh"));
      assert.ok(detail.prPayload.body.includes("Co-authored-by:"));
      assert.equal(detail.prPayload.body.includes("alice@example.com"), false);

      const prRes = await fetch(`${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/pr`);
      assert.equal(prRes.status, 200);
      const prJson = (await prRes.json()) as {
        mergeability: { mergeable: boolean; branchName: string };
        prPayload: { mergeable: boolean; title: string; body: string };
      };
      assert.equal(prJson.mergeability.mergeable, true);
      assert.equal(prJson.prPayload.mergeable, true);

      // 4. Side-by-side triage UI renders both Before & After iframes + Mergeable badge
      const reviewRes = await fetch(`${baseUrl}/__feedback/review?id=${encodeURIComponent(art.id)}`);
      assert.equal(reviewRes.status, 200);
      const reviewHtml = await reviewRes.text();
      assert.ok(reviewHtml.includes(`/baseline-preview/index.html`));
      assert.ok(reviewHtml.includes(`/preview/index.html`));
      assert.ok(reviewHtml.includes('data-mergeable="true"'));
      assert.ok(reviewHtml.includes("Mergeable"));
      assert.ok(reviewHtml.includes("Previous Test Deploy (Baseline)"));
      assert.ok(reviewHtml.includes("Updated Test Deploy (Candidate)"));
      assert.ok(reviewHtml.includes("PR Summary &amp; Copy Payload"));
      assert.equal(reviewHtml.includes("allow-same-origin"), false);
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);

      // 5. Diverge main with a conflicting commit -> mergeable flips to false
      fs.writeFileSync(
        path.join(repoRoot, "apps/web/src/features/checkout/cta.ts"),
        'export const CTA_LABEL = "Conflicting Main Update";\n',
        "utf8",
      );
      git(repoRoot, ["add", "apps/web/src/features/checkout/cta.ts"]);
      git(repoRoot, ["commit", "-m", "conflicting commit on main"]);

      const conflictDetailRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}`,
      );
      assert.equal(conflictDetailRes.status, 200);
      const conflictDetail = (await conflictDetailRes.json()) as {
        mergeability: { mergeable: boolean; reason?: string };
        prPayload: { mergeable: boolean };
      };
      assert.equal(conflictDetail.mergeability.mergeable, false);
      assert.ok(conflictDetail.mergeability.reason && conflictDetail.mergeability.reason.length > 0);
      assert.equal(conflictDetail.prPayload.mergeable, false);

      const conflictPrRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/pr`,
      );
      assert.equal(conflictPrRes.status, 200);
      const conflictPr = (await conflictPrRes.json()) as {
        mergeability: { mergeable: boolean };
        prPayload: { mergeable: boolean };
      };
      assert.equal(conflictPr.mergeability.mergeable, false);
      assert.equal(conflictPr.prPayload.mergeable, false);

      const conflictReviewHtml = await (
        await fetch(`${baseUrl}/__feedback/review?id=${encodeURIComponent(art.id)}`)
      ).text();
      assert.ok(conflictReviewHtml.includes('data-mergeable="false"'));
      assert.ok(conflictReviewHtml.includes("Merge Conflict"));
      assert.ok(
        conflictReviewHtml.includes(
          `id="btn-accept" class="btn btn-primary" type="button" data-id="${art.id}" disabled`,
        ),
      );
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("resolves HEAD to active branch, uses absolute URLs & word-boundary title in PR payload, evaluates generated feature tests (pass/422), runs backgroundTestRunner, and renders sidebar data-artifact-id + test report in triage UI", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");

    let mode: "fail_test" | "pass_model_tests" | "pass_fallback_tests" = "fail_test";
    const mockFetch: FetchLike = async () => {
      const plan =
        mode === "fail_test"
          ? {
              summary: "Update CTA with failing test",
              changes: [
                {
                  path: "apps/web/src/features/checkout/cta.ts",
                  action: "modify",
                  content: 'export const CTA_LABEL = "Order Complete";\n',
                },
              ],
              tests: [
                {
                  name: "CTA should include wrong text",
                  targetFile: "apps/web/src/features/checkout/cta.ts",
                  contains: "NON_EXISTENT_STRING",
                },
              ],
            }
          : mode === "pass_model_tests"
            ? {
                summary: "Update CTA with passing model tests",
                changes: [
                  {
                    path: "apps/web/src/features/checkout/cta.ts",
                    action: "modify",
                    content: 'export const CTA_LABEL = "Complete Order Now";\n',
                  },
                ],
                tests: [
                  {
                    name: "CTA exports updated Complete Order Now label",
                    targetFile: "apps/web/src/features/checkout/cta.ts",
                    contains: "Complete Order Now",
                    notContains: "Buy Now",
                  },
                ],
              }
            : {
                summary: "Update CTA with fallback tests",
                changes: [
                  {
                    path: "apps/web/src/features/checkout/cta.ts",
                    action: "modify",
                    content: 'export const CTA_LABEL = "Checkout Fast";\n',
                  },
                ],
              };

      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    let resolveBg!: () => void;
    const bgGate = new Promise<void>((r) => {
      resolveBg = r;
    });

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      publicBaseUrl: "https://preview.example.test/",
      modelRouterOptions: { fetchImpl: mockFetch },
      backgroundTestRunner: async ({ artifactId }) => {
        await bgGate;
        return { ok: true, summary: `Background suite passed for ${artifactId}` };
      },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Failing generated feature test -> HTTP 422 and 0 artifacts left behind
      const failRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Change CTA label",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(failRes.status, 422);
      const failJson = (await failRes.json()) as { error: string };
      assert.match(failJson.error, /Generated feature tests failed/i);
      if (fs.existsSync(artifactsDir)) {
        const dirs = fs
          .readdirSync(artifactsDir, { withFileTypes: true })
          .filter((d) => d.isDirectory());
        assert.equal(dirs.length, 0);
      }
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);

      // 2. Passing model-generated feature tests + long prompt word-boundary truncation + HEAD -> main
      mode = "pass_model_tests";
      const longPrompt =
        "Please update the primary checkout call to action button copy so customers clearly understand completion";
      const okRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: longPrompt,
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(okRes.status, 201);
      const created = (await okRes.json()) as {
        id: string;
        baseRef: string;
        testReport?: {
          inlinePassed: boolean;
          passedCount: number;
          totalCount: number;
          backgroundStatus: string;
          generatedTests: Array<{ name: string; source: string; passed: boolean }>;
        };
      };
      assert.equal(created.baseRef, "main");
      assert.ok(created.testReport);
      assert.equal(created.testReport.inlinePassed, true);
      assert.equal(created.testReport.passedCount, 1);
      assert.equal(created.testReport.totalCount, 1);
      assert.equal(created.testReport.generatedTests[0].source, "model");

      // Release background test runner and wait briefly for async persistence
      resolveBg();
      let bgStatus = "pending";
      for (let i = 0; i < 40; i++) {
        const dRes = await fetch(`${baseUrl}/__feedback/artifacts/${encodeURIComponent(created.id)}`);
        const dJson = (await dRes.json()) as {
          testReport?: { backgroundStatus: string; backgroundSummary?: string };
        };
        bgStatus = dJson.testReport?.backgroundStatus ?? "missing";
        if (bgStatus === "passed") {
          assert.ok(dJson.testReport?.backgroundSummary?.includes(created.id));
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }
      assert.equal(bgStatus, "passed");

      // 3. Verify PR payload uses resolved "main", absolute publicBaseUrl links, word-boundary title, and testReport
      const prRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(created.id)}/pr`,
      );
      assert.equal(prRes.status, 200);
      const prJson = (await prRes.json()) as {
        mergeability: { targetRef: string };
        prPayload: { title: string; baseRef: string; body: string };
        testReport: { backgroundStatus: string; passedCount: number; totalCount: number };
      };
      assert.equal(prJson.mergeability.targetRef, "main");
      assert.equal(prJson.prPayload.baseRef, "main");
      assert.equal(prJson.prPayload.title.endsWith("..."), true);
      // Should not cut mid-word: the word before "..." must be a complete word from longPrompt
      assert.ok(prJson.prPayload.title.startsWith("feat(checkout-cta): "));
      const summaryPart = prJson.prPayload.title
        .replace(/^feat\(checkout-cta\):\s*/, "")
        .replace(/\.\.\.$/, "");
      assert.ok(longPrompt.toLowerCase().startsWith(summaryPart.toLowerCase()));
      assert.equal(longPrompt[summaryPart.length], " ");
      assert.ok(
        prJson.prPayload.body.includes(
          `https://preview.example.test/__feedback/artifacts/${encodeURIComponent(created.id)}/baseline-preview/index.html`,
        ),
      );
      assert.ok(
        prJson.prPayload.body.includes(
          `https://preview.example.test/__feedback/artifacts/${encodeURIComponent(created.id)}/preview/index.html`,
        ),
      );
      assert.ok(
        prJson.prPayload.body.includes(
          `https://preview.example.test/__feedback/review?id=${encodeURIComponent(created.id)}`,
        ),
      );
      assert.ok(prJson.prPayload.body.includes("## Generated Feature Tests"));
      assert.ok(prJson.prPayload.body.includes("`passed`"));
      assert.equal(prJson.testReport.backgroundStatus, "passed");

      // 4. Verify triage UI renders data-artifact-id on sidebar items and test report section
      const reviewHtml = await (
        await fetch(`${baseUrl}/__feedback/review?id=${encodeURIComponent(created.id)}`)
      ).text();
      assert.ok(reviewHtml.includes(`data-artifact-id="${created.id}"`));
      assert.ok(reviewHtml.includes("Generated Feature Tests &amp; Background Test Status"));
      assert.ok(reviewHtml.includes('data-background-test-status="passed"'));
      assert.ok(reviewHtml.includes("CTA exports updated Complete Order Now label"));

      // 5. Fallback tests when model omits tests[]
      mode = "pass_fallback_tests";
      const fbRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Speed up checkout",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(fbRes.status, 201);
      const fbCreated = (await fbRes.json()) as {
        testReport?: {
          inlinePassed: boolean;
          passedCount: number;
          generatedTests: Array<{ source: string }>;
        };
      };
      assert.equal(fbCreated.testReport?.inlinePassed, true);
      assert.ok((fbCreated.testReport?.passedCount ?? 0) >= 1);
      assert.equal(fbCreated.testReport?.generatedTests[0]?.source, "fallback");
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("supports targeted action: 'replace' edits (201 + clean diff) and fails closed with 422 when search snippet is missing", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");

    // Populate a multi-line file (~36 KB) to verify both targeted replace and 48 KB cloud context cap
    const padding = "// " + "p".repeat(35 * 1024) + "\n";
    const initialFile = [
      padding,
      'export const CTA_HEADER = "Checkout";',
      'export const CTA_LABEL = "Buy Now";',
      'export const CTA_FOOTER = "Secure payment";',
      "",
    ].join("\n");
    fs.writeFileSync(
      path.join(repoRoot, "apps/web/src/features/checkout/cta.ts"),
      initialFile,
      "utf8",
    );
    git(repoRoot, ["add", "apps/web/src/features/checkout/cta.ts"]);
    git(repoRoot, ["commit", "-m", "add large cta file"]);

    assert.equal(DEFAULT_MAX_FILE_BYTES, 16 * 1024);

    let nextPlan: Record<string, unknown> = {
      summary: "Targeted replace of CTA_LABEL",
      changes: [
        {
          path: "apps/web/src/features/checkout/cta.ts",
          action: "replace",
          search: 'export const CTA_LABEL = "Buy Now";',
          replace: 'export const CTA_LABEL = "Complete $10 Order";',
        },
      ],
    };

    let capturedUserPrompt = "";
    const mockFetch: FetchLike = async (_input, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ role: string; content: string }>;
      };
      capturedUserPrompt =
        parsedBody.messages?.find((m) => m.role === "user")?.content ?? "";
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(nextPlan) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch, repoRoot },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Successful targeted replace on ~36 KB file (bottom of file not truncated for cloud provider)
      const okRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Change CTA label to Complete $10 Order",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
          modelConfig: {
            provider: "gemini",
            model: "gemini-3.8-flash",
            mode: "byok",
            apiKey: "AIzaFakeKeyForReplaceTest123456",
          },
        }),
      });
      assert.equal(okRes.status, 201);
      const created = (await okRes.json()) as {
        id: string;
        testReport?: { inlinePassed: boolean; passedCount: number };
      };
      assert.equal(created.testReport?.inlinePassed, true);
      assert.ok((created.testReport?.passedCount ?? 0) >= 1);

      // Verify bottom of the ~36 KB file was preserved via targeted line-window slicing in cloud prompt
      const parsedPrompt = JSON.parse(capturedUserPrompt) as {
        sourceFiles?: Array<{ path: string; content: string; truncated: boolean }>;
      };
      assert.equal(parsedPrompt.sourceFiles?.[0]?.truncated, true);
      assert.ok(parsedPrompt.sourceFiles?.[0]?.content.includes('CTA_FOOTER = "Secure payment"'));

      // Verify patch.diff only changes the targeted line and preserves literal "$10"
      const store = new FilesystemArtifactStore(artifactsDir);
      const patchDiff = fs.readFileSync(store.patchPath(created.id), "utf8");
      assert.ok(patchDiff.includes('-export const CTA_LABEL = "Buy Now";'));
      assert.ok(patchDiff.includes('+export const CTA_LABEL = "Complete $10 Order";'));
      assert.equal(patchDiff.includes("-export const CTA_HEADER"), false);

      // Main worktree remains untouched
      assert.equal(
        fs.readFileSync(path.join(repoRoot, "apps/web/src/features/checkout/cta.ts"), "utf8"),
        initialFile,
      );

      // 2. Missing search snippet returns HTTP 422 and cleans up worktree + artifact dir
      nextPlan = {
        summary: "Replace with non-existent snippet",
        changes: [
          {
            path: "apps/web/src/features/checkout/cta.ts",
            action: "replace",
            search: "DOES_NOT_EXIST_IN_FILE",
            replace: "SHOULD_NOT_APPLY",
          },
        ],
      };
      const missRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Try missing snippet",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
          modelConfig: {
            provider: "gemini",
            model: "gemini-3.8-flash",
            mode: "byok",
            apiKey: "AIzaFakeKeyForReplaceTest123456",
          },
        }),
      });
      assert.equal(missRes.status, 422);
      const missBody = (await missRes.json()) as { error: string };
      assert.match(missBody.error, /search snippet not found/i);
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);
      // Only the 1 successful artifact exists on disk
      assert.equal(store.listArtifacts().length, 1);

      // 3. Invalid replace payload (empty search) fails in parsePatchPlan with 502
      nextPlan = {
        summary: "Invalid empty search",
        changes: [
          {
            path: "apps/web/src/features/checkout/cta.ts",
            action: "replace",
            search: "",
            replace: "x",
          },
        ],
      };
      const invalidRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Empty search test",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
          modelConfig: {
            provider: "gemini",
            model: "gemini-3.8-flash",
            mode: "byok",
            apiKey: "AIzaFakeKeyForReplaceTest123456",
          },
        }),
      });
      assert.equal(invalidRes.status, 502);
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("collectFencedSourceFiles skips test/spec files unless requested, ranks mentioned files first, slices bottom-of-file line windows, and sets reasoning_effort=low for cloud models", async () => {
    const repoRoot = createTempRepo();
    try {
      const featureDir = path.join(repoRoot, "apps/web/src/features/checkout");
      fs.writeFileSync(
        path.join(featureDir, "cta.test.ts"),
        'import assert from "node:assert";\nassert.ok(true);\n',
        "utf8",
      );
      fs.writeFileSync(
        path.join(featureDir, "cta.spec.ts"),
        'export const SPEC_MARKER = true;\n',
        "utf8",
      );
      fs.writeFileSync(
        path.join(featureDir, "alpha.ts"),
        'export const ALPHA = "alpha";\n',
        "utf8",
      );

      // Large (>10KB) file with imports at top and target renderer at line ~260
      const largeLines: string[] = [
        'import { formatPrice } from "./alpha.js";',
        'export const TOP_EXPORT_MARKER = "kept-at-top";',
      ];
      for (let i = 0; i < 240; i++) {
        largeLines.push(
          `export const FILLER_${i} = "${"filler_padding_text_".repeat(3)}${i}";`,
        );
      }
      largeLines.push("export function renderDashboardHtml(): string {");
      largeLines.push('  return `<div id="eval-footer">BOTTOM_RENDERER_MARKER</div>`;');
      largeLines.push("}");
      fs.writeFileSync(
        path.join(featureDir, "eval-store.ts"),
        largeLines.join("\n") + "\n",
        "utf8",
      );

      // 1. Default prompt omits *.test.ts and *.spec.ts, ranks eval-store.ts first, and slices around bottom renderer
      const selected = collectFencedSourceFiles(repoRoot, MANIFEST, {
        prompt: "Update renderDashboardHtml in eval-store.ts to change BOTTOM_RENDERER_MARKER",
        context: {
          featureId: "checkout-cta",
          route: "/eval",
          selector: "#eval-footer",
          domSnippet: '<div id="eval-footer">BOTTOM_RENDERER_MARKER</div>',
          consoleErrors: [],
        },
      });

      assert.equal(
        selected.some((f) => f.path.endsWith(".test.ts") || f.path.endsWith(".spec.ts")),
        false,
        "Expected *.test.ts and *.spec.ts to be skipped by default",
      );
      assert.equal(selected[0]?.path, "apps/web/src/features/checkout/eval-store.ts");
      assert.equal(selected[0]?.truncated, true);
      assert.ok(selected[0]?.content.includes("TOP_EXPORT_MARKER"), "Top imports should be preserved");
      assert.ok(
        selected[0]?.content.includes("BOTTOM_RENDERER_MARKER"),
        "Bottom-of-file match should be preserved via line-window slicing",
      );
      assert.ok(
        selected[0]?.content.includes("// ... lines "),
        "Omitted line range marker should be present",
      );

      // 2. When no keyword matches in a large file, head + tail halves are both visible
      const headTail = collectFencedSourceFiles(repoRoot, MANIFEST, {
        prompt: "Adjust spacing on unrelated widget",
      });
      const evalEntry = headTail.find((f) => f.path.endsWith("eval-store.ts"));
      assert.ok(evalEntry);
      assert.equal(evalEntry.truncated, true);
      assert.ok(evalEntry.content.includes("TOP_EXPORT_MARKER"));
      assert.ok(evalEntry.content.includes("BOTTOM_RENDERER_MARKER"));

      // 3. When prompt mentions tests, *.test.ts and *.spec.ts are included
      const withTests = collectFencedSourceFiles(repoRoot, MANIFEST, {
        prompt: "Update unit test assertions in cta.test.ts",
      });
      assert.ok(withTests.some((f) => f.path.endsWith("cta.test.ts")));
      assert.equal(withTests[0]?.path, "apps/web/src/features/checkout/cta.test.ts");

      // 4. Verify reasoning_effort: "low" is sent for gemini & openai, but not ollama
      const payloads: Array<{ provider: string; body: Record<string, unknown> }> = [];
      const captureFetch: FetchLike = async (_input, init) => {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        payloads.push({ provider: String(parsed.model ?? ""), body: parsed });
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ changes: [] }) } }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      };

      const sub = {
        prompt: "Keep CTA concise",
        context: {
          featureId: "checkout-cta",
          route: "/checkout",
          selector: "#cta",
          domSnippet: "<button>Buy Now</button>",
          consoleErrors: [],
        },
      };
      await generatePatchPlan(
        sub,
        MANIFEST,
        { provider: "gemini", model: "gemini-2.5-flash", mode: "byok", apiKey: "AIzaFakeReasoningKey12345" },
        { fetchImpl: captureFetch },
      );
      await generatePatchPlan(
        sub,
        MANIFEST,
        { provider: "openai", model: "gpt-4o-mini", mode: "byok", apiKey: "sk-proj-FakeReasoningKey12345" },
        { fetchImpl: captureFetch },
      );
      await generatePatchPlan(
        sub,
        MANIFEST,
        { provider: "ollama", model: "qwen2.5-coder:7b", mode: "pool" },
        { fetchImpl: captureFetch },
      );

      assert.equal(payloads[0]?.body.reasoning_effort, "low");
      assert.equal(payloads[1]?.body.reasoning_effort, "low");
      assert.equal(payloads[2]?.body.reasoning_effort, undefined);
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("self-heals a VerificationFailedError in 1 bounded repair turn and returns healed: true", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    let modelCalls = 0;
    let repairUserPrompt = "";

    const mockFetch: FetchLike = async (_input, init) => {
      modelCalls += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ role: string; content: string }>;
      };
      if (modelCalls === 1) {
        // Attempt 1: broken snippet that fails verifyWorktree
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Initial attempt with syntax typo",
                    changes: [
                      {
                        path: "apps/web/src/features/checkout/cta.ts",
                        action: "replace",
                        search: 'export const CTA_LABEL = "Buy Now";',
                        replace: 'export const CTA_LABEL = "BROKEN_SYNTAX;',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      // Attempt 2 (repair turn): receives scrubbed verificationError + previousChanges
      repairUserPrompt = body.messages?.find((m) => m.role === "user")?.content ?? "";
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Repaired CTA label syntax",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "replace",
                      search: 'export const CTA_LABEL = "Buy Now";',
                      replace: 'export const CTA_LABEL = "Healed Order";',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    let verifyCalls = 0;
    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
      verifyWorktree: async ({ worktreeDir }) => {
        verifyCalls += 1;
        const text = fs.readFileSync(
          path.join(worktreeDir, "apps/web/src/features/checkout/cta.ts"),
          "utf8",
        );
        if (text.includes("BROKEN_SYNTAX")) {
          return {
            ok: false,
            error: "TS1002: Unterminated string literal (secret sk-proj-healLeak9999999)",
          };
        }
        return { ok: true };
      },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const res = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Change CTA label to Healed Order",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });

      assert.equal(res.status, 201);
      const data = (await res.json()) as { id: string; healed: boolean; reviewUrl: string };
      assert.equal(data.healed, true);
      assert.ok(data.reviewUrl.includes(data.id));
      assert.equal(modelCalls, 2);
      assert.equal(verifyCalls, 2);

      // Repair prompt received scrubbed error (no secret leaked) and previousChanges
      assert.ok(repairUserPrompt.includes("TS1002: Unterminated string literal"));
      assert.equal(repairUserPrompt.includes("healLeak9999999"), false);
      assert.ok(repairUserPrompt.includes("[REDACTED]"));
      assert.ok(repairUserPrompt.includes("previousChanges"));

      const store = new FilesystemArtifactStore(artifactsDir);
      const diff = fs.readFileSync(store.patchPath(data.id), "utf8");
      assert.ok(diff.includes('+export const CTA_LABEL = "Healed Order";'));
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("supports async POST /__feedback/jobs (202) and GET /__feedback/jobs/:id progress transitions to completed and failed", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");

    let failMode = false;
    const mockFetch: FetchLike = async () => {
      if (failMode) {
        return new Response("Unauthorized sk-proj-jobSecret12345678", { status: 401 });
      }
      await new Promise((r) => setTimeout(r, 25));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Async job CTA update",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "replace",
                      search: 'export const CTA_LABEL = "Buy Now";',
                      replace: 'export const CTA_LABEL = "Async Order";',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Unknown job returns 404
      const missingRes = await fetch(`${baseUrl}/__feedback/jobs/job-does-not-exist`);
      assert.equal(missingRes.status, 404);

      // 2. POST /__feedback/jobs returns 202 with jobId and initial steps
      const startRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Update CTA label asynchronously",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(startRes.status, 202);
      const started = (await startRes.json()) as {
        jobId: string;
        status: string;
        steps: Array<{ label: string; status: string }>;
      };
      assert.ok(started.jobId.startsWith("job-"));
      assert.equal(started.status, "running");
      assert.ok(started.steps.some((s) => s.label === "Selecting fenced files"));
      assert.ok(started.steps.some((s) => s.label === "Synthesizing patch"));

      // 3. Poll GET /__feedback/jobs/:id until completed
      interface CompletedJobPoll {
        jobId: string;
        status: string;
        currentStep: string;
        phase: string;
        steps: Array<{ label: string; status: string; durationMs?: number }>;
        id?: string;
        reviewUrl?: string;
        healed?: boolean;
        testReport?: { inlinePassed: boolean };
        result?: { id: string; reviewUrl: string; healed: boolean; changedFiles: string[] };
      }
      let finalJob: CompletedJobPoll | null = null;

      for (let i = 0; i < 60; i++) {
        const pollRes = await fetch(`${baseUrl}/__feedback/jobs/${encodeURIComponent(started.jobId)}`);
        assert.equal(pollRes.status, 200);
        const state = (await pollRes.json()) as CompletedJobPoll;
        if (state.status === "completed") {
          finalJob = state;
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }

      assert.ok(finalJob, "Expected job to reach completed status");
      assert.equal(finalJob.status, "completed");
      assert.ok(finalJob.id && finalJob.id.length > 0);
      assert.equal(finalJob.reviewUrl, `/__feedback/review?id=${encodeURIComponent(finalJob.id)}`);
      assert.equal(finalJob.healed, false);
      assert.equal(finalJob.testReport?.inlinePassed, true);
      assert.equal(finalJob.result?.id, finalJob.id);
      assert.equal(finalJob.result?.reviewUrl, finalJob.reviewUrl);
      assert.deepEqual(finalJob.result?.changedFiles, ["apps/web/src/features/checkout/cta.ts"]);
      assert.equal(
        finalJob.steps.every((s) => s.status === "done"),
        true,
        "Expected all job steps to finish with status=done",
      );

      // 4. Failed job transitions to status="failed" with scrubbed error and errorCode
      failMode = true;
      const failStartRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Trigger auth error",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
          modelConfig: {
            provider: "openai",
            model: "gpt-4o-mini",
            mode: "byok",
            apiKey: ["sk", "proj", "jobSecret12345678"].join("-"),
          },
        }),
      });
      assert.equal(failStartRes.status, 202);
      const failStarted = (await failStartRes.json()) as { jobId: string };

      interface FailedJobPoll {
        status: string;
        error?: string;
        errorCode?: string;
      }
      let failedJob: FailedJobPoll | null = null;
      for (let i = 0; i < 40; i++) {
        const pollRes = await fetch(`${baseUrl}/__feedback/jobs/${encodeURIComponent(failStarted.jobId)}`);
        const state = (await pollRes.json()) as FailedJobPoll;
        if (state.status === "failed") {
          failedJob = state;
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }

      assert.ok(failedJob, "Expected failing job to reach failed status");
      assert.equal(failedJob.status, "failed");
      assert.equal(failedJob.errorCode, "missing_credentials");
      assert.equal(failedJob.error?.includes("jobSecret12345678"), false);
      assert.ok(failedJob.error?.includes("[REDACTED]"));
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("rejects 0-byte no-op patches with HTTP 422, writes 0 artifacts, and cleans up temp worktree", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");

    // Model returns identical content to existing cta.ts -> 0-byte git diff
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "No-op change",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "modify",
                      content: 'export const CTA_LABEL = "Buy Now";\n',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
      previewBuilder: ({ previewDir }) => {
        fs.mkdirSync(previewDir, { recursive: true });
        fs.writeFileSync(path.join(previewDir, "index.html"), "<html>baseline</html>", "utf8");
      },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const res = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Make no actual change",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });

      assert.equal(res.status, 422);
      const body = (await res.json()) as { error: string };
      assert.ok(body.error.includes("Patch produced no file changes (no-op diff)."));

      const store = new FilesystemArtifactStore(artifactsDir);
      assert.equal(store.listArtifacts().length, 0);
      if (fs.existsSync(artifactsDir)) {
        const artifactSubdirs = fs
          .readdirSync(artifactsDir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory());
        assert.equal(artifactSubdirs.length, 0);
      }
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("deduplicates touchedFiles/changedFiles across multiple replace hunks in the same file", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    fs.writeFileSync(
      path.join(repoRoot, "apps/web/src/features/checkout/cta.ts"),
      'export const CTA_LABEL = "Buy Now";\nexport const CTA_SUBTITLE = "Fast shipping";\n',
      "utf8",
    );
    git(repoRoot, ["add", "apps/web/src/features/checkout/cta.ts"]);
    git(repoRoot, ["commit", "-m", "add CTA subtitle"]);

    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Update both CTA label and subtitle in two replace hunks",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "replace",
                      search: 'export const CTA_LABEL = "Buy Now";',
                      replace: 'export const CTA_LABEL = "Place Order";',
                    },
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "replace",
                      search: 'export const CTA_SUBTITLE = "Fast shipping";',
                      replace: 'export const CTA_SUBTITLE = "Free 2-day shipping";',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
      publicBaseUrl: "http://localhost:4200",
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Update CTA label and subtitle",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(submitRes.status, 201);
      const created = (await submitRes.json()) as { id: string; touchedFiles: string[] };
      assert.deepEqual(created.touchedFiles, ["apps/web/src/features/checkout/cta.ts"]);

      const metaOnDisk = JSON.parse(
        fs.readFileSync(path.join(artifactsDir, created.id, "meta.json"), "utf8"),
      ) as { touchedFiles: string[]; changeSummary?: string };
      assert.deepEqual(metaOnDisk.touchedFiles, ["apps/web/src/features/checkout/cta.ts"]);
      assert.equal(
        metaOnDisk.changeSummary,
        "Update both CTA label and subtitle in two replace hunks",
      );

      const prRes = await fetch(`${baseUrl}/__feedback/artifacts/${encodeURIComponent(created.id)}/pr`);
      assert.equal(prRes.status, 200);
      const prJson = (await prRes.json()) as { prPayload: { body: string } };
      assert.ok(prJson.prPayload.body.includes("## Changed Files (1 file,"));
      assert.ok(prJson.prPayload.body.includes("## Chat Explanation"));
      assert.ok(
        prJson.prPayload.body.includes(
          "Update both CTA label and subtitle in two replace hunks",
        ),
      );
      assert.equal(prJson.prPayload.body.includes("http://localhost:4200"), false);
      assert.ok(
        prJson.prPayload.body.includes(
          "./apps/pocket-chef-api/scripts/guest-pr-preview.sh",
        ),
      );
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("handles POST /__feedback/artifacts/:id/open-pr in dry-run mode and renders Guest Mode + Send to GitHub PR controls in triage UI", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");

    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Clarify checkout CTA text",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "modify",
                      content: 'export const CTA_LABEL = "Complete Purchase";\n',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
      publicBaseUrl: "https://guest.example.test",
      github: { token: "", repo: "" },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Unknown artifact returns 404
      const notFoundRes = await fetch(`${baseUrl}/__feedback/artifacts/art-missing123/open-pr`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dryRun: true }),
      });
      assert.equal(notFoundRes.status, 404);

      // 2. Submit valid artifact
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Clarify CTA copy for beta testers",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(submitRes.status, 201);
      const art = (await submitRes.json()) as { id: string };

      // 3. Triage UI includes Launch in Guest Mode link and Send to GitHub PR (v1) button
      const reviewHtml = await (
        await fetch(`${baseUrl}/__feedback/review?id=${encodeURIComponent(art.id)}`)
      ).text();
      assert.ok(reviewHtml.includes(`/evals?guest_preview=${encodeURIComponent(art.id)}`));
      assert.ok(reviewHtml.includes("Launch in Guest Mode"));
      assert.ok(reviewHtml.includes('id="btn-open-pr"'));
      assert.ok(reviewHtml.includes("Send to GitHub PR (v1)"));

      // 4. POST /open-pr in dry-run promotes locally and returns 200 dry_run with exact CLI commands + enriched PR payload
      const openPrRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true, dryRun: true }),
        },
      );
      assert.equal(openPrRes.status, 200);
      const openPrBody = (await openPrRes.json()) as {
        ok: boolean;
        mode: string;
        branchName: string;
        gitPushCommand: string;
        ghPrCommand: string;
        reason: string;
        prPayload: { title: string; branchName: string; baseRef: string; body: string };
      };
      const expectedBranch = `refine/checkout-cta/${art.id}`;
      assert.equal(openPrBody.ok, true);
      assert.equal(openPrBody.mode, "dry_run");
      assert.equal(openPrBody.branchName, expectedBranch);
      assert.equal(openPrBody.gitPushCommand, `git push -u origin ${expectedBranch}`);
      assert.ok(openPrBody.ghPrCommand.includes("gh pr create"));
      assert.ok(openPrBody.ghPrCommand.includes(expectedBranch));
      assert.ok(openPrBody.reason.length > 0);
      assert.ok(openPrBody.prPayload.body.includes("## Chat Explanation"));
      assert.ok(openPrBody.prPayload.body.includes("Clarify CTA copy for beta testers"));
      assert.ok(openPrBody.prPayload.body.includes("Clarify checkout CTA text"));
      assert.ok(openPrBody.prPayload.body.includes("## Launch in Guest Mode (Straight to Change)"));
      assert.ok(
        openPrBody.prPayload.body.includes(
          `https://guest.example.test/evals?guest_preview=${encodeURIComponent(art.id)}`,
        ),
      );
      assert.ok(
        openPrBody.prPayload.body.includes(
          "./apps/pocket-chef-api/scripts/guest-pr-preview.sh",
        ),
      );

      // Branch was promoted locally, main worktree remained untouched
      assert.equal(git(repoRoot, ["branch", "--show-current"]), "main");
      assert.equal(
        git(repoRoot, ["show", `${expectedBranch}:apps/web/src/features/checkout/cta.ts`]),
        'export const CTA_LABEL = "Complete Purchase";',
      );

      // 5. Rejected artifact returns 409 on /open-pr
      const submitRes2 = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Reject then attempt PR",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      const art2 = (await submitRes2.json()) as { id: string };
      await fetch(`${baseUrl}/__feedback/artifacts/${encodeURIComponent(art2.id)}/reject`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const rejectedOpenPr = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art2.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true }),
        },
      );
      assert.equal(rejectedOpenPr.status, 409);
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("opens live GitHub PR via POST /__feedback/artifacts/:id/open-pr with mocked pushBranch + fetchImpl, persists prUrl/prNumber, and scrubs tokens on error", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    const secretToken = "ghp_superSecretGithubToken9876543210";

    const mockLlmFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Promote live PR CTA wording",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "modify",
                      content: 'export const CTA_LABEL = "Confirm Order";\n',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const pushedBranches: Array<{ repoRoot: string; branchName: string; remote?: string }> = [];
    const githubCalls: Array<{
      url: string;
      method?: string;
      headers: Record<string, string>;
      body: { title: string; head: string; base: string; body: string };
    }> = [];
    let failGithubApi = false;

    const mockGithubFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
        title: string;
        head: string;
        base: string;
        body: string;
      };
      githubCalls.push({ url, method: init?.method, headers, body: parsedBody });

      if (failGithubApi) {
        return new Response(`Bad credentials for token ${secretToken}`, { status: 401 });
      }
      return new Response(
        JSON.stringify({
          html_url: "https://github.com/stefs-startup/monorepo/pull/42",
          number: 42,
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    };

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockLlmFetch },
      publicBaseUrl: "https://guest.example.test",
      github: {
        token: secretToken,
        repo: "stefs-startup/monorepo",
        fetchImpl: mockGithubFetch,
        pushBranch: (ctx) => {
          pushedBranches.push(ctx);
        },
      },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Ship CTA update to GitHub PR",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(submitRes.status, 201);
      const art = (await submitRes.json()) as { id: string };

      // 1. Without confirmPush: true, safety gate keeps it in dry_run and does NOT push or call GitHub
      const unconfirmedRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: false }),
        },
      );
      assert.equal(unconfirmedRes.status, 200);
      const unconfirmed = (await unconfirmedRes.json()) as { mode: string };
      assert.equal(unconfirmed.mode, "dry_run");
      assert.equal(pushedBranches.length, 0);
      assert.equal(githubCalls.length, 0);

      // 2. With confirmPush: true, pushes refine/* branch and opens GitHub PR -> 201
      const liveRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true }),
        },
      );
      assert.equal(liveRes.status, 201);
      const liveRaw = await liveRes.text();
      assert.equal(liveRaw.includes(secretToken), false);
      const liveBody = JSON.parse(liveRaw) as {
        ok: boolean;
        mode: string;
        prUrl: string;
        prNumber: number;
        branchName: string;
        prPayload: { title: string; body: string };
      };
      const expectedBranch = `refine/checkout-cta/${art.id}`;
      assert.equal(liveBody.ok, true);
      assert.equal(liveBody.mode, "github_pr");
      assert.equal(liveBody.prUrl, "https://github.com/stefs-startup/monorepo/pull/42");
      assert.equal(liveBody.prNumber, 42);
      assert.equal(liveBody.branchName, expectedBranch);

      assert.equal(pushedBranches.length, 1);
      assert.equal(pushedBranches[0].repoRoot, repoRoot);
      assert.equal(pushedBranches[0].branchName, expectedBranch);
      assert.equal(pushedBranches[0].remote, "origin");

      assert.equal(githubCalls.length, 1);
      assert.equal(githubCalls[0].url, "https://api.github.com/repos/stefs-startup/monorepo/pulls");
      assert.equal(githubCalls[0].method, "POST");
      assert.equal(githubCalls[0].headers.authorization, `Bearer ${secretToken}`);
      assert.equal(githubCalls[0].body.head, expectedBranch);
      assert.equal(githubCalls[0].body.base, "main");
      assert.ok(githubCalls[0].body.body.includes("## Chat Explanation"));
      assert.ok(githubCalls[0].body.body.includes("## Launch in Guest Mode (Straight to Change)"));

      // Verify prUrl & prNumber persisted to meta.json with zero token leaks on disk
      const metaDisk = fs.readFileSync(path.join(artifactsDir, art.id, "meta.json"), "utf8");
      const indexDisk = fs.readFileSync(path.join(artifactsDir, "index.jsonl"), "utf8");
      assert.equal(metaDisk.includes(secretToken), false);
      assert.equal(indexDisk.includes(secretToken), false);
      const parsedMeta = JSON.parse(metaDisk) as { prUrl?: string; prNumber?: number };
      assert.equal(parsedMeta.prUrl, "https://github.com/stefs-startup/monorepo/pull/42");
      assert.equal(parsedMeta.prNumber, 42);

      // 3. GitHub API error response scrubs secret token completely
      failGithubApi = true;
      const errRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true }),
        },
      );
      assert.equal(errRes.status, 401);
      const errText = await errRes.text();
      assert.equal(errText.includes(secretToken), false);
      assert.ok(errText.includes("[REDACTED]"));
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });
});

describe("@cmp/exp-feedback-runtime GitHub repo auto-detection, runnable gh command, and base fallback", () => {
  it("resolves owner/repo from HTTPS, SSH, and ssh:// GitHub remotes and returns null for missing or non-GitHub remotes", () => {
    const repoRoot = createTempRepo();
    try {
      // Missing remote returns null
      assert.equal(resolveGithubRepoFromRemote(repoRoot), null);
      assert.equal(resolveGithubRepoFromRemote(repoRoot, "upstream"), null);

      // HTTPS with and without .git and trailing slash
      git(repoRoot, ["remote", "add", "origin", "https://github.com/Stefs-Startup/monorepo.git"]);
      assert.equal(resolveGithubRepoFromRemote(repoRoot), "Stefs-Startup/monorepo");

      git(repoRoot, ["remote", "set-url", "origin", "https://github.com/Stefs-Startup/monorepo"]);
      assert.equal(resolveGithubRepoFromRemote(repoRoot), "Stefs-Startup/monorepo");

      git(repoRoot, ["remote", "set-url", "origin", "https://github.com/Stefs-Startup/monorepo.js.git/"]);
      assert.equal(resolveGithubRepoFromRemote(repoRoot), "Stefs-Startup/monorepo.js");

      // Embedded credentials in HTTPS URL are never returned
      git(repoRoot, [
        "remote",
        "set-url",
        "origin",
        "https://x-access-token:ghp_secretToken123@github.com/Stefs-Startup/monorepo.git",
      ]);
      assert.equal(resolveGithubRepoFromRemote(repoRoot), "Stefs-Startup/monorepo");

      // SCP-style SSH with and without .git
      git(repoRoot, ["remote", "set-url", "origin", "git@github.com:Stefs-Startup/monorepo.git"]);
      assert.equal(resolveGithubRepoFromRemote(repoRoot), "Stefs-Startup/monorepo");

      git(repoRoot, ["remote", "set-url", "origin", "git@github.com:Stefs-Startup/monorepo"]);
      assert.equal(resolveGithubRepoFromRemote(repoRoot), "Stefs-Startup/monorepo");

      // ssh:// URL
      git(repoRoot, ["remote", "set-url", "origin", "ssh://git@github.com/Stefs-Startup/monorepo.git"]);
      assert.equal(resolveGithubRepoFromRemote(repoRoot), "Stefs-Startup/monorepo");

      // Custom remote name
      git(repoRoot, ["remote", "add", "upstream", "git@github.com:org-two/repo-two.git"]);
      assert.equal(resolveGithubRepoFromRemote(repoRoot, "upstream"), "org-two/repo-two");

      // Non-GitHub remotes return null
      for (const nonGithubUrl of [
        "https://gitlab.com/Stefs-Startup/monorepo.git",
        "git@bitbucket.org:Stefs-Startup/monorepo.git",
        "https://github.com.evil.example/Stefs-Startup/monorepo.git",
        "https://github.com/Stefs-Startup/monorepo/extra",
        "file:///tmp/local-repo.git",
      ]) {
        git(repoRoot, ["remote", "set-url", "origin", nonGithubUrl]);
        assert.equal(
          resolveGithubRepoFromRemote(repoRoot),
          null,
          `Expected null for non-GitHub remote ${nonGithubUrl}`,
        );
      }

      // Invalid remote name fails closed with PromoteConflictError
      assert.throws(
        () => resolveGithubRepoFromRemote(repoRoot, "origin; rm -rf /"),
        PromoteConflictError,
      );
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("emits a self-contained single-line runnable gh pr create command without --body-file -", () => {
    const cmdWithRepo = buildGhPrCommand(
      {
        title: "refine(checkout-cta): Don't drop buyer's CTA",
        branchName: "refine/checkout-cta/art-abc123",
        baseRef: "main",
        mergeable: true,
        body: [
          "## Chat Explanation",
          "- **Change Summary:** Tighten copy so it doesn't wrap on mobile",
          "- **Guest Mode Preview Link:** https://guest.example.test/evals?guest_preview=art-abc123",
          "- **Secret check:** sk-proj-cliLeakSecret99999999",
        ].join("\n"),
      },
      "Stefs-Startup/monorepo",
    );

    assert.equal(cmdWithRepo.includes("--body-file -"), false);
    assert.equal(cmdWithRepo.includes("--body-file"), false);
    assert.equal(cmdWithRepo.includes("\n"), false);
    assert.equal(cmdWithRepo.includes("cliLeakSecret99999999"), false);
    assert.ok(cmdWithRepo.startsWith("gh pr create "));
    assert.ok(cmdWithRepo.includes("--repo 'Stefs-Startup/monorepo'"));
    assert.ok(cmdWithRepo.includes("--base 'main'"));
    assert.ok(cmdWithRepo.includes("--head 'refine/checkout-cta/art-abc123'"));
    assert.ok(cmdWithRepo.includes("--title 'refine(checkout-cta): Don'\\''t drop buyer'\\''s CTA'"));
    assert.ok(
      cmdWithRepo.includes(
        "--body 'Tighten copy so it doesn'\\''t wrap on mobile | Guest Mode: https://guest.example.test/evals?guest_preview=art-abc123'",
      ),
    );

    const cmdWithoutRepo = buildGhPrCommand({
      title: "refine(checkout-cta): Simple update",
      branchName: "refine/checkout-cta/art-def456",
      baseRef: "develop",
      mergeable: true,
      body: "Plain single-line fallback summary.",
    });
    assert.equal(cmdWithoutRepo.includes("--repo "), false);
    assert.equal(cmdWithoutRepo.includes("--body-file -"), false);
    assert.ok(cmdWithoutRepo.includes("--base 'develop'"));
    assert.ok(cmdWithoutRepo.includes("--head 'refine/checkout-cta/art-def456'"));
    assert.ok(cmdWithoutRepo.includes("--title 'refine(checkout-cta): Simple update'"));
    assert.ok(cmdWithoutRepo.includes("--body 'Plain single-line fallback summary.'"));
  });

  it("auto-detects repo from origin remote, falls back PR base to main for unpushed local branches, and reports githubConfigured/githubRepo in dry-run", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    const secretToken = "ghp_autoWireSecretToken1234567890";

    // Switch HEAD to an unpushed local feature branch and attach a GitHub origin remote
    git(repoRoot, ["checkout", "-b", "local-unpushed-feature"]);
    git(repoRoot, ["remote", "add", "origin", "git@github.com:Stefs-Startup/monorepo.git"]);

    const mockLlmFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Refine CTA copy on unpushed branch",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "modify",
                      content: 'export const CTA_LABEL = "Order Today";\n',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const githubCalls: Array<{
      url: string;
      body: { title: string; head: string; base: string; body: string };
    }> = [];
    const mockGithubFetch: FetchLike = async (input, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
        title: string;
        head: string;
        base: string;
        body: string;
      };
      githubCalls.push({ url: String(input), body: parsedBody });
      return new Response(
        JSON.stringify({
          html_url: "https://github.com/Stefs-Startup/monorepo/pull/99",
          number: 99,
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    };

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockLlmFetch },
      github: {
        token: secretToken,
        fetchImpl: mockGithubFetch,
        pushBranch: () => {},
      },
    });

    const unconfiguredServer = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockLlmFetch },
      github: {
        token: "",
        repo: "",
      },
    });

    const explicitBaseServer = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockLlmFetch },
      github: {
        token: secretToken,
        baseBranch: "release/v2",
        fetchImpl: mockGithubFetch,
        pushBranch: () => {},
      },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    await new Promise<void>((resolve) => unconfiguredServer.listen(0, "127.0.0.1", resolve));
    await new Promise<void>((resolve) => explicitBaseServer.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const unconfiguredUrl = `http://127.0.0.1:${(unconfiguredServer.address() as AddressInfo).port}`;
    const explicitBaseUrl = `http://127.0.0.1:${(explicitBaseServer.address() as AddressInfo).port}`;

    try {
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Update CTA label from unpushed branch",
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy Now</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(submitRes.status, 201);
      const art = (await submitRes.json()) as { id: string };

      // 1. Dry-run with auto-detected remote and token reports githubConfigured: true, githubRepo, and base='main' in ghPrCommand
      const dryRunRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true, dryRun: true }),
        },
      );
      assert.equal(dryRunRes.status, 200);
      const dryRunBody = (await dryRunRes.json()) as {
        mode: string;
        githubConfigured: boolean;
        githubRepo: string | null;
        ghPrCommand: string;
      };
      assert.equal(dryRunBody.mode, "dry_run");
      assert.equal(dryRunBody.githubConfigured, true);
      assert.equal(dryRunBody.githubRepo, "Stefs-Startup/monorepo");
      assert.ok(dryRunBody.ghPrCommand.includes("--repo 'Stefs-Startup/monorepo'"));
      assert.ok(dryRunBody.ghPrCommand.includes("--base 'main'"));
      assert.equal(dryRunBody.ghPrCommand.includes("local-unpushed-feature"), false);
      assert.equal(dryRunBody.ghPrCommand.includes("--body-file -"), false);
      assert.ok(dryRunBody.ghPrCommand.includes("--title "));
      assert.ok(dryRunBody.ghPrCommand.includes("--body "));

      // 2. Dry-run with explicit empty token/repo reports githubConfigured: false and githubRepo: null
      const unconfRes = await fetch(
        `${unconfiguredUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true, dryRun: true }),
        },
      );
      assert.equal(unconfRes.status, 200);
      const unconfBody = (await unconfRes.json()) as {
        githubConfigured: boolean;
        githubRepo: string | null;
      };
      assert.equal(unconfBody.githubConfigured, false);
      assert.equal(unconfBody.githubRepo, null);

      // 3. Live PR auto-detects repo from remote and falls back base to "main"
      const liveRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true }),
        },
      );
      assert.equal(liveRes.status, 201);
      assert.equal(githubCalls.length, 1);
      assert.equal(githubCalls[0].url, "https://api.github.com/repos/Stefs-Startup/monorepo/pulls");
      assert.equal(githubCalls[0].body.base, "main");

      // 4. Explicit github.baseBranch overrides fallback in both ghPrCommand and live API call
      const explicitDryRes = await fetch(
        `${explicitBaseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true, dryRun: true }),
        },
      );
      assert.equal(explicitDryRes.status, 200);
      const explicitDryBody = (await explicitDryRes.json()) as { ghPrCommand: string };
      assert.ok(explicitDryBody.ghPrCommand.includes("--base 'release/v2'"));

      const explicitLiveRes = await fetch(
        `${explicitBaseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true }),
        },
      );
      assert.equal(explicitLiveRes.status, 201);
      assert.equal(githubCalls.length, 2);
      assert.equal(githubCalls[1].body.base, "release/v2");

      // 5. When refs/remotes/origin/local-unpushed-feature exists, it is kept as base instead of falling back to main
      const headCommit = git(repoRoot, ["rev-parse", "HEAD"]);
      git(repoRoot, ["update-ref", "refs/remotes/origin/local-unpushed-feature", headCommit]);
      const pushedDryRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true, dryRun: true }),
        },
      );
      assert.equal(pushedDryRes.status, 200);
      const pushedDryBody = (await pushedDryRes.json()) as { ghPrCommand: string };
      assert.ok(pushedDryBody.ghPrCommand.includes("--base 'local-unpushed-feature'"));
    } finally {
      server.close();
      unconfiguredServer.close();
      explicitBaseServer.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });
});

describe("@cmp/exp-feedback-runtime multi-turn iteration, resilient replace, conversation persistence, and aligned prPayload.baseRef", () => {
  it("applies baseArtifactId onto base worktree for sourceFiles + cumulative diff, scrubs/caps history, and aligns prPayload.baseRef", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    git(repoRoot, ["checkout", "-b", "local-iter-branch"]);

    const capturedRequests: Array<{ system: string; user: string }> = [];
    let callIdx = 0;

    const mockFetch: FetchLike = async (_input, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: Array<{ role: string; content: string }>;
      };
      const system = parsedBody.messages?.find((m) => m.role === "system")?.content ?? "";
      const user = parsedBody.messages?.find((m) => m.role === "user")?.content ?? "";
      capturedRequests.push({ system, user });
      callIdx += 1;

      if (callIdx === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Turn 1: add promotional badge",
                    changes: [
                      {
                        path: "apps/web/src/features/checkout/cta.ts",
                        action: "modify",
                        content:
                          'export const CTA_LABEL = "Complete Order";\nexport const CTA_BADGE = "Limited Time";\n',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (callIdx === 2) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Turn 2: refine badge added in Turn 1",
                    changes: [
                      {
                        path: "apps/web/src/features/checkout/cta.ts",
                        action: "replace",
                        search: 'export const CTA_BADGE = "Limited Time";',
                        replace: 'export const CTA_BADGE = "Save 20%";',
                      },
                      {
                        path: "apps/web/src/features/checkout/note.ts",
                        action: "create",
                        content: 'export const CTA_NOTE = "Free returns";\n',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      // Call 3: Self-heal test on top of Turn 1 (first emits bad replace, call 4 fixes it)
      if (callIdx === 3) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: "Turn 3 bad initial replace",
                    changes: [
                      {
                        path: "apps/web/src/features/checkout/cta.ts",
                        action: "replace",
                        search: 'export const CTA_BADGE = "WRONG VALUE";',
                        replace: 'export const CTA_BADGE = "Healed Badge";',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Turn 3 healed badge update",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "replace",
                      search: 'export const CTA_BADGE = "Limited Time";',
                      replace: 'export const CTA_BADGE = "Healed Badge";',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
      previewBuilder: ({ worktreeDir, previewDir }) => {
        const cta = fs.readFileSync(
          path.join(worktreeDir, "apps/web/src/features/checkout/cta.ts"),
          "utf8",
        );
        fs.mkdirSync(previewDir, { recursive: true });
        fs.writeFileSync(path.join(previewDir, "index.html"), `<pre>${cta}</pre>`, "utf8");
      },
      github: { token: "", repo: "" },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      // Validation: invalid baseArtifactId -> 400, missing baseArtifactId -> 404, non-array history -> 400
      const badBaseRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "bad base",
          baseArtifactId: "../escape",
          context: { featureId: "checkout-cta", route: "/", selector: "#cta", domSnippet: "", consoleErrors: [] },
        }),
      });
      assert.equal(badBaseRes.status, 400);

      const missingBaseRes = await fetch(`${baseUrl}/__feedback/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "missing base",
          baseArtifactId: "art-doesnotexist",
          context: { featureId: "checkout-cta", route: "/", selector: "#cta", domSnippet: "", consoleErrors: [] },
        }),
      });
      assert.equal(missingBaseRes.status, 404);

      const badHistoryRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "bad history",
          history: "not-an-array",
          context: { featureId: "checkout-cta", route: "/", selector: "#cta", domSnippet: "", consoleErrors: [] },
        }),
      });
      assert.equal(badHistoryRes.status, 400);

      // Turn 1
      const turn1Res = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Change CTA label and add badge sk-proj-turn1SecretToken99999",
          context: { featureId: "checkout-cta", route: "/checkout", selector: "#cta", domSnippet: "", consoleErrors: [] },
        }),
      });
      assert.equal(turn1Res.status, 201);
      const art1 = (await turn1Res.json()) as { id: string };

      // Turn 2 with 10 history turns (exceeding 8-turn prompt cap) and >1500 char turn + secret
      const longHistory = Array.from({ length: 10 }, (_, idx) => ({
        role: idx % 2 === 0 ? "user" : "assistant",
        text:
          idx === 9
            ? `turn-${idx} sk-proj-historySecret99999 ${"x".repeat(1800)}`
            : `turn-${idx} message`,
      }));

      const turn2Res = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Update badge to Save 20% and add note",
          baseArtifactId: art1.id,
          history: longHistory,
          context: { featureId: "checkout-cta", route: "/checkout", selector: "#cta", domSnippet: "", consoleErrors: [] },
        }),
      });
      assert.equal(turn2Res.status, 201);
      const art2 = (await turn2Res.json()) as { id: string; touchedFiles: string[] };
      assert.deepEqual(
        [...art2.touchedFiles].sort(),
        [
          "apps/web/src/features/checkout/cta.ts",
          "apps/web/src/features/checkout/note.ts",
        ],
      );

      // Verify collectFencedSourceFiles() in Turn 2 saw Turn 1's lines + scrubbed/capped history + baseArtifactId
      const turn2Prompt = JSON.parse(capturedRequests[1].user) as {
        baseArtifactId?: string;
        history?: Array<{ role: string; text: string }>;
        sourceFiles?: Array<{ path: string; content: string }>;
      };
      assert.equal(turn2Prompt.baseArtifactId, art1.id);
      assert.ok(Array.isArray(turn2Prompt.history));
      assert.equal(turn2Prompt.history.length, 8);
      assert.equal(turn2Prompt.history[0].text, "turn-2 message");
      assert.ok(turn2Prompt.history[7].text.length <= 1500);
      assert.equal(turn2Prompt.history[7].text.includes("historySecret99999"), false);
      assert.ok(turn2Prompt.history[7].text.includes("[REDACTED]"));
      const ctaSource = turn2Prompt.sourceFiles?.find(
        (f) => f.path === "apps/web/src/features/checkout/cta.ts",
      );
      assert.ok(ctaSource?.content.includes('CTA_BADGE = "Limited Time"'));
      assert.ok(ctaSource?.content.includes('CTA_LABEL = "Complete Order"'));

      // Verify cumulative patch.diff contains BOTH Turn 1 and Turn 2
      const store = new FilesystemArtifactStore(artifactsDir);
      const cumulativeDiff = store.readPatchDiff(art2.id).diff;
      assert.ok(cumulativeDiff.includes('export const CTA_LABEL = "Complete Order";'));
      assert.ok(cumulativeDiff.includes('export const CTA_BADGE = "Save 20%";'));
      assert.ok(cumulativeDiff.includes('export const CTA_NOTE = "Free returns";'));

      // Verify baseline-preview compares unmodified HEAD while preview shows cumulative prototype
      const baselineHtml = fs.readFileSync(
        path.join(store.baselinePreviewDir(art2.id), "index.html"),
        "utf8",
      );
      const previewHtml = fs.readFileSync(
        path.join(store.previewDir(art2.id), "index.html"),
        "utf8",
      );
      assert.ok(baselineHtml.includes('CTA_LABEL = "Buy Now"'));
      assert.equal(baselineHtml.includes("CTA_BADGE"), false);
      assert.ok(previewHtml.includes('CTA_BADGE = "Save 20%"'));

      // Turn 3: self-heal receives Turn 1's live sourceFiles + closest-match excerpt
      const turn3Res = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Heal badge update on Turn 1",
          baseArtifactId: art1.id,
          context: { featureId: "checkout-cta", route: "/checkout", selector: "#cta", domSnippet: "", consoleErrors: [] },
        }),
      });
      assert.equal(turn3Res.status, 201);
      const art3 = (await turn3Res.json()) as { id: string; healed: boolean };
      assert.equal(art3.healed, true);

      const repairSystem = capturedRequests[3].system;
      assert.ok(repairSystem.includes("closest-match snippet"));
      const repairUser = JSON.parse(capturedRequests[3].user) as {
        verificationError?: string;
        sourceFiles?: Array<{ path: string; content: string }>;
        history?: Array<{ role: string; text: string }>;
      };
      assert.ok(repairUser.verificationError?.includes('export const CTA_BADGE = "Limited Time";'));
      const repairCta = repairUser.sourceFiles?.find(
        (f) => f.path === "apps/web/src/features/checkout/cta.ts",
      );
      assert.ok(repairCta?.content.includes('CTA_BADGE = "Limited Time"'));
      assert.ok(
        repairUser.history?.some((t) => t.text.includes("Turn 1: add promotional badge")),
      );

      // Verify zero leaked secrets in conversation.json and fetchable via GET endpoints
      const convRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art2.id)}/conversation`,
      );
      assert.equal(convRes.status, 200);
      const convRaw = await convRes.text();
      assert.equal(convRaw.includes("historySecret99999"), false);
      assert.ok(convRaw.includes("[REDACTED]"));
      const conv = JSON.parse(convRaw) as {
        artifactId: string;
        baseArtifactId?: string;
        turns: Array<{ role: string; text: string }>;
        updatedAt: string;
      };
      assert.equal(conv.artifactId, art2.id);
      assert.equal(conv.baseArtifactId, art1.id);
      assert.equal(conv.turns.length, 12);
      assert.equal(conv.turns[10].role, "user");
      assert.equal(conv.turns[10].text, "Update badge to Save 20% and add note");
      assert.equal(conv.turns[11].role, "assistant");
      assert.equal(conv.turns[11].text, "Turn 2: refine badge added in Turn 1");
      assert.ok(conv.updatedAt.length > 0);

      // Detail endpoint also exposes conversation
      const detailRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art2.id)}`,
      );
      assert.equal(detailRes.status, 200);
      const detail = (await detailRes.json()) as {
        conversation?: { artifactId: string; turns: Array<{ role: string; text: string }> };
      };
      assert.equal(detail.conversation?.artifactId, art2.id);
      assert.equal(detail.conversation?.turns.length, 12);

      // Conversation endpoint returns 404 when missing and 400 when invalid ID
      const missingConvRes = await fetch(
        `${baseUrl}/__feedback/artifacts/art-missingconv/conversation`,
      );
      assert.equal(missingConvRes.status, 404);
      const invalidConvRes = await fetch(`${baseUrl}/__feedback/artifacts/bad!id/conversation`);
      assert.equal(invalidConvRes.status, 400);

      // open-pr aligns prPayload.baseRef with resolvedBaseBranch ("main" fallback on unpushed branch)
      const openPrRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art2.id)}/open-pr`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true, dryRun: true }),
        },
      );
      assert.equal(openPrRes.status, 200);
      const openPrBody = (await openPrRes.json()) as {
        prPayload: { baseRef: string };
        ghPrCommand: string;
      };
      assert.equal(openPrBody.prPayload.baseRef, "main");
      assert.ok(openPrBody.ghPrCommand.includes("--base 'main'"));

      // Main worktree and worktree list remain completely clean
      assert.equal(
        fs.readFileSync(path.join(repoRoot, "apps/web/src/features/checkout/cta.ts"), "utf8"),
        'export const CTA_LABEL = "Buy Now";\n',
      );
      assert.equal(git(repoRoot, ["worktree", "list"]).split("\n").length, 1);
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("supports unique whitespace-tolerant replace and emits closest-match ~15-line excerpt on miss/ambiguity", () => {
    const sampleLines = Array.from({ length: 30 }, (_, idx) => {
      if (idx === 19) return "    const checkoutDiscountRate = 0.25;";
      if (idx === 20) return "    return computeCheckoutTotal(price, checkoutDiscountRate);";
      return `export const fillerLine${idx} = ${idx};`;
    });
    const sourceCrlf = `${sampleLines.join("\r\n")}\r\n`;

    // 1. Whitespace-tolerant + CRLF-normalized unique match succeeds cleanly
    const tolerant = applyResilientReplace(
      sourceCrlf,
      "const checkoutDiscountRate = 0.25;\nreturn computeCheckoutTotal(price, checkoutDiscountRate);\n",
      "const checkoutDiscountRate = 0.30;\nreturn computeCheckoutTotal(price, checkoutDiscountRate);\n",
    );
    assert.equal(tolerant.ok, true);
    if (tolerant.ok) {
      assert.equal(tolerant.mode, "whitespace_tolerant");
      assert.ok(tolerant.updated.includes("const checkoutDiscountRate = 0.30;"));
      assert.equal(tolerant.updated.includes("checkoutDiscountRate = 0.25"), false);
      assert.equal(tolerant.updated.includes("0.30;\nreturn computeCheckoutTotal(price, checkoutDiscountRate);\r\n\r\n"), false);
    }

    // 2. Non-matching search returns closest ~15-line excerpt centered around overlapping tokens (with secrets scrubbed)
    const linesWithSecret = [...sampleLines];
    linesWithSecret[21] = "    // token sk-proj-excerptLeakSecret99999";
    const miss = applyResilientReplace(
      `${linesWithSecret.join("\r\n")}\r\n`,
      "const checkoutDiscountRate = 0.99;\nreturn computeCheckoutTotal(subtotal, checkoutDiscountRate);",
      "const checkoutDiscountRate = 0.30;",
    );
    assert.equal(miss.ok, false);
    if (!miss.ok) {
      assert.equal(miss.reason, "not_found");
      assert.equal(miss.endLine - miss.startLine + 1, 15);
      assert.ok(miss.excerpt.includes("const checkoutDiscountRate = 0.25;"));
      assert.ok(miss.excerpt.includes("computeCheckoutTotal(price, checkoutDiscountRate);"));
      assert.equal(miss.excerpt.includes("excerptLeakSecret99999"), false);
      assert.ok(miss.excerpt.includes("[REDACTED]"));
    }

    // 3. Ambiguous match (2 identical trimmed lines) fails closed without mutating
    const dupSource = [
      "function a() {",
      "  const value = 1;",
      "}",
      "function b() {",
      "    const value = 1;",
      "}",
    ].join("\n");
    const ambiguous = applyResilientReplace(
      dupSource,
      "\tconst value = 1;",
      "\tconst value = 2;",
    );
    assert.equal(ambiguous.ok, false);
    if (!ambiguous.ok) {
      assert.equal(ambiguous.reason, "ambiguous");
      assert.equal(ambiguous.matchCount, 2);
      assert.ok(ambiguous.excerpt.includes("const value = 1;"));
    }
  });

  it("dedupes trailing user turn in conversation.json when history ends with the same scrubbed prompt", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Deduped reply",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "modify",
                      content: 'export const CTA_LABEL = "Complete Order";\n',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
      github: { token: "", repo: "" },
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "Refine CTA copy with sk-proj-dedupeSecret12345",
          history: [
            { role: "user", text: "First prompt" },
            { role: "assistant", text: "First reply" },
            { role: "user", text: "  Refine CTA copy with sk-proj-dedupeSecret12345  " },
          ],
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(submitRes.status, 201);
      const art = (await submitRes.json()) as { id: string };

      const convRes = await fetch(
        `${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/conversation`,
      );
      assert.equal(convRes.status, 200);
      const convRaw = await convRes.text();
      assert.equal(convRaw.includes("dedupeSecret12345"), false);
      const conv = JSON.parse(convRaw) as {
        turns: Array<{ role: string; text: string }>;
      };
      assert.equal(conv.turns.length, 4);
      assert.deepEqual(
        conv.turns.map((t) => t.role),
        ["user", "assistant", "user", "assistant"],
      );
      assert.equal(conv.turns[2].text, "Refine CTA copy with [REDACTED]");
      assert.equal(conv.turns[3].text, "Deduped reply");
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("omits loopback URLs in PR payload, formats Conventional Commits titles, and applies baseRefOverride", () => {
    assert.equal(isPublicRoutableOrigin("http://127.0.0.1:8788"), false);
    assert.equal(isPublicRoutableOrigin("http://localhost:4200"), false);
    assert.equal(isPublicRoutableOrigin("http://10.0.0.5:8787"), false);
    assert.equal(isPublicRoutableOrigin("http://192.168.1.2:8787"), false);
    assert.equal(isPublicRoutableOrigin("http://172.16.0.10:8787"), false);
    assert.equal(isPublicRoutableOrigin("https://preview.example.com"), true);

    assert.equal(
      formatConventionalPrSubject("So lets add charts and human readable descriptions"),
      "so lets add charts and human readable descriptions",
    );
    assert.equal(
      formatConventionalPrSubject("SVG charts for eval summary"),
      "SVG charts for eval summary",
    );

    const artifact = {
      id: "art-test-payload",
      featureId: "pocket-chef-evals",
      status: "promoted" as const,
      createdAt: "2026-12-19T00:00:00.000Z",
      updatedAt: "2026-12-19T00:00:00.000Z",
      baseRef: "add_feedback_button_food_app",
      prompt: "So lets add charts and human readable descriptions",
      context: {
        featureId: "pocket-chef-evals",
        route: "/evals",
        selector: "#root",
        domSnippet: "<div></div>",
        consoleErrors: [],
      },
      provider: "gemini" as const,
      model: "gemini-3.8-flash",
      mode: "pool" as const,
      touchedFiles: ["apps/pocket-chef-api/src/eval-store.ts"],
      patchPath: "/tmp/patch.diff",
      previewPath: "/tmp/preview",
      changeSummary: "Add SVG charts and narrative explanations",
      promotedBranch: "refine/pocket-chef-evals/art-test-payload",
    };

    const mergeability = {
      mergeable: true,
      targetRef: "add_feedback_button_food_app",
      branchName: "refine/pocket-chef-evals/art-test-payload",
    };

    const localPayload = buildPrPayload(artifact, mergeability, "+line", undefined, {
      publicOrigin: "http://127.0.0.1:8788",
      baseRefOverride: "main",
    });
    assert.equal(localPayload.title, "feat(pocket-chef-evals): so lets add charts and human readable descriptions");
    assert.equal(localPayload.baseRef, "main");
    assert.equal(localPayload.body.includes("127.0.0.1:8788"), false);
    assert.equal(localPayload.body.includes("add_feedback_button_food_app"), false);
    assert.ok(localPayload.body.includes("Mergeable ✓ against `main`"));
    assert.ok(localPayload.body.includes("- **Base Ref:** `main`"));
    assert.ok(localPayload.body.includes("./apps/pocket-chef-api/scripts/guest-pr-preview.sh"));

    const hostedPayload = buildPrPayload(artifact, mergeability, "+line", undefined, {
      publicOrigin: "https://preview.example.com/",
      baseRefOverride: "main",
    });
    assert.ok(hostedPayload.body.includes("https://preview.example.com/evals?guest_preview=art-test-payload"));
    assert.ok(
      hostedPayload.body.includes(
        "https://preview.example.com/__feedback/artifacts/art-test-payload/baseline-preview/index.html",
      ),
    );
  });

  it("writes Conventional Commit subjects and parseable Feedback-* trailers on promote without extra files", async () => {
    const repoRoot = createTempRepo();
    const artifactsDir = path.join(repoRoot, ".feedback-artifacts");
    const mockFetch: FetchLike = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: "Add accessible SVG chart",
                  changes: [
                    {
                      path: "apps/web/src/features/checkout/cta.ts",
                      action: "modify",
                      content: 'export const CTA_LABEL = "Complete Order";\n',
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );

    const server = createFeedbackRuntimeServer({
      repoRoot,
      artifactsDir,
      manifests: [MANIFEST],
      modelRouterOptions: { fetchImpl: mockFetch },
      github: { token: "", repo: "" },
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const submitRes = await fetch(`${baseUrl}/__feedback/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: "So lets improve checkout clarity",
          modelConfig: { provider: "openai", model: "gpt-4o-mini", mode: "byok", apiKey: ["sk", "trailerTest123456"].join("-") },
          history: [
            { role: "user", text: "So lets improve checkout clarity" },
            { role: "assistant", text: "Added clearer CTA wording" },
          ],
          context: {
            featureId: "checkout-cta",
            route: "/checkout",
            selector: "#cta",
            domSnippet: "<button>Buy</button>",
            consoleErrors: [],
          },
        }),
      });
      assert.equal(submitRes.status, 201);
      const art = (await submitRes.json()) as { id: string; featureId: string };

      const acceptRes = await fetch(`${baseUrl}/__feedback/artifacts/${encodeURIComponent(art.id)}/accept`, {
        method: "POST",
      });
      assert.equal(acceptRes.status, 200);
      const branchName = `refine/${art.featureId}/${art.id}`;

      const commitMsg = git(repoRoot, ["log", "-1", "--format=%B", branchName]);
      assert.ok(commitMsg.startsWith("feat(checkout-cta): so lets improve checkout clarity"));
      const parsed = parseFeedbackCommitTrailers(commitMsg);
      assert.ok(parsed);
      assert.equal(parsed.artifactId, art.id);
      assert.equal(parsed.featureId, "checkout-cta");
      assert.equal(parsed.baseRef, "main");
      assert.equal(parsed.prompt, "So lets improve checkout clarity");
      assert.equal(parsed.changeSummary, "Add accessible SVG chart");
      assert.equal(parsed.conversationTurns?.[0]?.text, "So lets improve checkout clarity");
      assert.equal(commitMsg.includes("trailerTest123456"), false);

      const changedFiles = git(repoRoot, ["diff", "--name-only", `${branchName}~1`, branchName])
        .split(/\r?\n/)
        .filter(Boolean);
      assert.deepEqual(changedFiles, ["apps/web/src/features/checkout/cta.ts"]);
    } finally {
      server.close();
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });
});
