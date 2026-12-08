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
import { generatePatchPlan, type FetchLike } from "./model-router.js";
import { createFeedbackRuntimeServer } from "./server.js";
import { cleanGitEnv } from "./worktree-engine.js";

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
});
