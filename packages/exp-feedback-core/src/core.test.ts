import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  MAX_CONSOLE_ERRORS,
  REDACTED_TOKEN,
  scrubFeedbackContext,
  scrubSecrets,
  stripModelConfigSecrets,
  validatePathAgainstManifest,
  validatePathsAgainstManifest,
  type FeatureManifest,
  type ModelConfig,
} from "./index.js";

const MANIFEST: FeatureManifest = {
  featureId: "checkout-cta",
  name: "Checkout CTA",
  allowedGlobs: [
    "apps/web/src/features/checkout/**/*.ts",
    "apps/web/src/features/checkout/*.css",
  ],
};

describe("@cmp/exp-feedback-core path-fence validator (REQ-EXP006-02)", () => {
  it("allows valid paths matching allowedGlobs", () => {
    const allowedCases = [
      "apps/web/src/features/checkout/button.ts",
      "apps/web/src/features/checkout/sub/panel.ts",
      "apps/web/src/features/checkout/styles.css",
    ];
    for (const p of allowedCases) {
      const result = validatePathAgainstManifest(p, MANIFEST);
      assert.equal(result.allowed, true, `Expected ${p} to be allowed: ${result.reason}`);
      assert.equal(result.normalizedPath, p);
    }
  });

  it("rejects 100% of >= 10 adversarial traversal and out-of-glob paths", () => {
    const adversarialCases: readonly string[] = [
      // 1. Classic parent traversal
      "../package.json",
      // 2. Nested parent traversal escaping feature dir
      "apps/web/src/features/checkout/../../../../etc/passwd",
      // 3. Relative current-dir dot segment
      "./apps/web/src/features/checkout/button.ts",
      // 4. Windows backslash traversal
      "apps\\web\\src\\features\\checkout\\button.ts",
      // 5. Windows drive letter
      "C:/apps/web/src/features/checkout/button.ts",
      // 6. POSIX absolute path
      "/etc/passwd",
      // 7. Home directory tilde path
      "~/secrets.env",
      // 8. URL-encoded dot-dot traversal
      "apps/web/src/features/checkout/%2e%2e/other/secret.ts",
      // 9. Double-encoded traversal
      "apps/web/src/features/checkout/%252e%252e/secret.ts",
      // 10. Null byte injection
      "apps/web/src/features/checkout/button.ts\0.png",
      // 11. Prefix collision directory
      "apps/web/src/features/checkout-admin/button.ts",
      // 12. Single-star glob boundary crossing (*.css must not match nested sub/*.css)
      "apps/web/src/features/checkout/nested/styles.css",
      // 13. Out-of-glob sibling package
      "packages/exp-feedback-runtime/src/index.ts",
      // 14. Protected .git directory even with broad glob
      ".git/config",
      // 15. Protected .feedback-artifacts directory
      ".feedback-artifacts/abc/meta.json",
      // 16. Empty path & whitespace padding
      "",
      " apps/web/src/features/checkout/button.ts",
      // 17. Double slash / empty segment
      "apps/web/src/features/checkout//button.ts",
    ];

    assert.ok(adversarialCases.length >= 10);
    for (const badPath of adversarialCases) {
      const result = validatePathAgainstManifest(badPath, MANIFEST);
      assert.equal(
        result.allowed,
        false,
        `Adversarial path should have been rejected: ${JSON.stringify(badPath)}`,
      );
      assert.ok(result.reason && result.reason.length > 0);
    }

    // Even a permissive glob must reject .git, .feedback-artifacts, and .env* files
    const broadManifest: FeatureManifest = {
      featureId: "broad",
      allowedGlobs: ["**"],
    };
    assert.equal(validatePathAgainstManifest(".git/HEAD", broadManifest).allowed, false);
    assert.equal(validatePathAgainstManifest("apps/web/.git/config", broadManifest).allowed, false);
    assert.equal(
      validatePathAgainstManifest(".feedback-artifacts/123/meta.json", broadManifest).allowed,
      false,
    );
    assert.equal(validatePathAgainstManifest(".env", broadManifest).allowed, false);
    assert.equal(validatePathAgainstManifest(".env.local", broadManifest).allowed, false);
    assert.equal(validatePathAgainstManifest("apps/web/.env.production", broadManifest).allowed, false);
  });

  it("fails closed on batch validation when any single path is invalid or list is empty", () => {
    const emptyBatch = validatePathsAgainstManifest([], MANIFEST);
    assert.equal(emptyBatch.allowed, false);
    assert.equal(emptyBatch.violations.length, 1);

    const mixedBatch = validatePathsAgainstManifest(
      [
        "apps/web/src/features/checkout/button.ts",
        "apps/web/src/features/checkout/../../secrets.ts",
      ],
      MANIFEST,
    );
    assert.equal(mixedBatch.allowed, false);
    assert.equal(mixedBatch.violations.length, 1);
  });
});

describe("@cmp/exp-feedback-core secret scrubber", () => {
  it("redacts Bearer, ya29., sk-, sk-ant-, AIza, ghp_, github_pat_, api_key=, and emails", () => {
    const samples: readonly { label: string; raw: string; forbiddenFragment: string }[] = [
      {
        label: "Bearer token",
        raw: "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def",
        forbiddenFragment: "eyJhbGci",
      },
      {
        label: "Google OAuth ya29.",
        raw: "token=ya29.a0AfH6SMC9exampleTokenValue12345",
        forbiddenFragment: "ya29.a0Af",
      },
      {
        label: "OpenAI sk- key",
        raw: "OPENAI_KEY=sk-proj-1234567890abcdef1234567890",
        forbiddenFragment: "sk-proj-1234",
      },
      {
        label: "Anthropic sk-ant- key",
        raw: "x-api-key: sk-ant-api03-abcdef1234567890",
        forbiddenFragment: "sk-ant-api03",
      },
      {
        label: "Google AIza key",
        raw: "key=AIzaSyDummyKeyValue1234567890abcdef",
        forbiddenFragment: "AIzaSyDummy",
      },
      {
        label: "Google AQ. Gemini key",
        raw: "gemini=AQ.Ab8RN6DummyKeyValue1234567890",
        forbiddenFragment: "AQ.Ab8RN6Dummy",
      },
      {
        label: "GitHub classic ghp_",
        raw: "git https://ghp_1234567890abcdefghijklmnop@github.com/org/repo",
        forbiddenFragment: "ghp_123456",
      },
      {
        label: "GitHub fine-grained github_pat_",
        raw: "token github_pat_11AAAAAA0123456789_abcdefghijklmnop",
        forbiddenFragment: "github_pat_11",
      },
      {
        label: "api_key query param",
        raw: "https://api.example.com/v1?api_key=superSecretValue999&mode=beta",
        forbiddenFragment: "superSecretValue999",
      },
      {
        label: "email address",
        raw: "Reported by jane.doe+beta@example.org on checkout",
        forbiddenFragment: "jane.doe+beta@example.org",
      },
    ];

    for (const sample of samples) {
      const scrubbed = scrubSecrets(sample.raw);
      assert.equal(
        scrubbed.includes(sample.forbiddenFragment),
        false,
        `Failed to scrub ${sample.label}: ${scrubbed}`,
      );
      assert.equal(
        scrubbed.includes(REDACTED_TOKEN),
        true,
        `Expected ${REDACTED_TOKEN} in scrubbed output for ${sample.label}: ${scrubbed}`,
      );
    }
  });

  it("bounds consoleErrors to <= 20 and scrubs nested context fields", () => {
    const errors = Array.from({ length: 30 }, (_, idx) => ({
      timestamp: `2026-12-06T00:00:${String(idx).padStart(2, "0")}Z`,
      level: "error" as const,
      message: `Err ${idx} for user${idx}@example.com with sk-ant-secretkey${idx}9999`,
    }));

    const scrubbed = scrubFeedbackContext({
      featureId: "checkout-cta",
      route: "/checkout?api_key=secret123",
      selector: "#pay-btn",
      domSnippet: "<button data-email='alice@example.com'>Pay</button>",
      consoleErrors: errors,
    });

    assert.equal(scrubbed.consoleErrors.length, MAX_CONSOLE_ERRORS);
    assert.ok(scrubbed.consoleErrors[0].message.includes("Err 10"));
    assert.equal(scrubbed.consoleErrors[0].message.includes("example.com"), false);
    assert.equal(scrubbed.consoleErrors[0].message.includes("sk-ant-"), false);
    assert.equal(scrubbed.route.includes("secret123"), false);
    assert.equal(scrubbed.domSnippet.includes("alice@example.com"), false);
  });

  it("strips apiKey from ModelConfig without mutating input", () => {
    const cfg: ModelConfig = {
      provider: "openai",
      model: "gpt-4o-mini",
      mode: "byok",
      apiKey: "sk-proj-supersecret123456789",
    };
    const safe = stripModelConfigSecrets(cfg);
    assert.equal("apiKey" in safe, false);
    assert.equal(safe.provider, "openai");
    assert.equal(cfg.apiKey, "sk-proj-supersecret123456789");
  });

  it("has zero node:* imports in production source files", () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url));
    const srcDir = path.resolve(testDir, "../../src");
    const files = fs
      .readdirSync(srcDir)
      .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    assert.ok(files.length >= 3);
    for (const file of files) {
      const content = fs.readFileSync(path.join(srcDir, file), "utf8");
      assert.equal(/from\s+["']node:/.test(content), false, `Found node:* import in ${file}`);
    }
  });
});
