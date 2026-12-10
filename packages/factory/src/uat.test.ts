import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runUatCli } from "./uat-cli.js";
import {
  evaluateUatRun,
  extractTaskCriteriaFromMarkdown,
  formatUatReportMarkdown,
  getJsonDotPath,
  runUatManifest,
  validateUatManifest,
} from "./uat.js";

function withTempDir(fn: (dir: string) => Promise<void> | void): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cmp-uat-test-"));
  return Promise.resolve()
    .then(() => fn(tmpDir))
    .finally(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
}

test("extractTaskCriteriaFromMarkdown extracts REQ-*/UAT-* IDs and acceptance bullets", () => {
  const md = [
    "# Task Spec",
    "- Linked: REQ-AUTH-01",
    "",
    "## Acceptance criteria",
    "- [ ] UAT-WEB-01: Home page renders HTTP 200",
    "- Verify REQ-AUTH-02 session persists across reload",
    "",
    "```md",
    "- REQ-IGNORED-99 inside code fence",
    "```",
    "",
    "## Out of scope",
    "- Native mobile",
  ].join("\n");

  const extracted = extractTaskCriteriaFromMarkdown(md);
  assert.deepEqual(extracted.requirementIds, [
    "REQ-AUTH-01",
    "REQ-AUTH-02",
    "REQ-IGNORED-99",
    "UAT-WEB-01",
  ]);
  assert.deepEqual(extracted.acceptanceBullets, [
    "UAT-WEB-01: Home page renders HTTP 200",
    "Verify REQ-AUTH-02 session persists across reload",
  ]);
});

test("getJsonDotPath safely resolves nested objects and array indices", () => {
  const sample = {
    passed: true,
    summary: { items: [{ id: "UAT-1" }, { id: "UAT-2" }] },
  };
  assert.equal(getJsonDotPath(sample, "passed"), true);
  assert.equal(getJsonDotPath(sample, "summary.items.1.id"), "UAT-2");
  assert.equal(getJsonDotPath(sample, "summary.missing.key"), undefined);
  assert.equal(getJsonDotPath(sample, "summary.items.9.id"), undefined);
});

test("validateUatManifest enforces required fields, unique IDs, and spec coverage", () => {
  const validManifest = {
    schemaVersion: 1,
    name: "Test Suite",
    scenarios: [
      {
        id: "UAT-1",
        title: "Check CLI",
        surface: "cli",
        entrypoint: "dist/cli.js",
        requirements: ["REQ-1"],
        type: "command",
        command: "node -v",
      },
    ],
  };

  const spec = "## Acceptance criteria\n- Verify REQ-1 passes\n";
  const ok = validateUatManifest(validManifest, spec);
  assert.equal(ok.passed, true);
  assert.deepEqual(ok.errors, []);

  const missingReqSpec = "## Acceptance criteria\n- Verify REQ-1 and REQ-2\n";
  const uncovered = validateUatManifest(validManifest, missingReqSpec);
  assert.equal(uncovered.passed, false);
  assert.deepEqual(uncovered.uncoveredRequirements, ["REQ-2"]);

  const invalid = validateUatManifest({
    schemaVersion: 2,
    name: "",
    scenarios: [
      {
        id: "DUP",
        title: "Bad",
        surface: "web",
        entrypoint: "",
        requirements: [],
        type: "http",
      },
      {
        id: "DUP",
        title: "Bad 2",
        surface: "web",
        entrypoint: "server.js",
        requirements: [],
        type: "manual",
      },
    ],
  });
  assert.equal(invalid.passed, false);
  assert.ok(invalid.errors.some((e) => e.includes("schemaVersion")));
  assert.ok(invalid.errors.some((e) => e.includes("Duplicate scenario id")));
  assert.ok(invalid.errors.some((e) => e.includes("entrypoint")));
  assert.ok(invalid.errors.some((e) => e.includes("http.url")));
  assert.ok(invalid.errors.some((e) => e.includes("manualInstructions")));
});

test("evaluateUatRun computes PASS, FAIL, NEEDS_HUMAN_UAT and formats Markdown", () => {
  const passReport = evaluateUatRun(
    "Suite",
    [
      {
        id: "UAT-1",
        title: "Cmd",
        surface: "cli",
        entrypoint: "cli.js",
        requirements: ["REQ-1"],
        type: "command",
        status: "PASS",
        durationMs: 12,
        evidence: "exit=0",
      },
    ],
    ["REQ-1"],
  );
  assert.equal(passReport.verdict, "PASS");
  assert.equal(passReport.summary.requirementCoverage.ratio, 1);

  const manualReport = evaluateUatRun("Suite", [
    {
      id: "UAT-M",
      title: "Visual sign-in",
      surface: "desktop",
      entrypoint: "app.bin",
      requirements: [],
      type: "manual",
      status: "MANUAL_REQUIRED",
      durationMs: 0,
      evidence: "Human verification required",
      manualInstructions: "Sign in via browser OAuth and verify session persists.",
    },
  ]);
  assert.equal(manualReport.verdict, "NEEDS_HUMAN_UAT");
  const md = formatUatReportMarkdown(manualReport);
  assert.match(md, /NEEDS_HUMAN_UAT/);
  assert.match(md, /Human UAT Required/);

  const failReport = evaluateUatRun(
    "Suite",
    [
      {
        id: "UAT-1",
        title: "Cmd",
        surface: "cli",
        entrypoint: "cli.js",
        requirements: ["REQ-1"],
        type: "command",
        status: "PASS",
        durationMs: 5,
        evidence: "exit=0",
      },
    ],
    ["REQ-1", "REQ-2"],
  );
  assert.equal(failReport.verdict, "FAIL");
  assert.deepEqual(failReport.summary.requirementCoverage.uncovered, ["REQ-2"]);
});

test("runUatManifest executes command and HTTP probes with ephemeral server teardown", async () => {
  await withTempDir(async (tmpDir) => {
    const port = 4399;
    const serverScript = [
      "const http = require('node:http');",
      "const s = http.createServer((req, res) => {",
      "  res.writeHead(200, { 'content-type': 'text/html' });",
      "  res.end('<h1>UAT Live Server OK</h1>');",
      "});",
      `s.listen(${port}, '127.0.0.1');`,
    ].join(" ");

    const specPath = path.join(tmpDir, "task-spec.md");
    fs.writeFileSync(
      specPath,
      [
        "# Feature Spec",
        "## Acceptance criteria",
        "- REQ-CLI-1: JSON status reports ok=true",
        "- REQ-HTTP-1: Live server serves HTTP 200 with heading",
      ].join("\n"),
      "utf8",
    );

    const manifestPath = path.join(tmpDir, "uat.manifest.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          schemaVersion: 1,
          name: "Temp UAT Suite",
          specPath: "task-spec.md",
          scenarios: [
            {
              id: "UAT-CMD-OK",
              title: "JSON command check",
              surface: "cli",
              entrypoint: "node -e",
              requirements: ["REQ-CLI-1"],
              type: "command",
              command:
                "node -e 'console.log(JSON.stringify({ ok: true, nested: { count: 2 } }))'",
              expectExitCode: 0,
              expectStdoutIncludes: ['"ok":true'],
              expectJsonPath: {
                ok: true,
                "nested.count": 2,
              },
            },
            {
              id: "UAT-HTTP-OK",
              title: "Live HTTP server probe",
              surface: "web",
              entrypoint: "inline-http-server",
              requirements: ["REQ-HTTP-1"],
              type: "http",
              setupServer: {
                command: `node -e "${serverScript}"`,
                readyUrl: `http://127.0.0.1:${port}/`,
                readyTimeoutMs: 5000,
              },
              http: {
                url: `http://127.0.0.1:${port}/`,
                expectStatus: 200,
                expectBodyIncludes: ["UAT Live Server OK"],
              },
            },
          ],
        },
        null,
        2,
      ),
      "utf8",
    );

    const dryRunReport = await runUatManifest({
      rootDir: tmpDir,
      manifestPath,
      dryRun: true,
    });
    assert.equal(dryRunReport.verdict, "PASS");
    assert.equal(dryRunReport.summary.skipped, 2);

    const liveReport = await runUatManifest({
      rootDir: tmpDir,
      manifestPath,
    });
    assert.equal(liveReport.verdict, "PASS");
    assert.equal(liveReport.summary.passed, 2);
    assert.equal(liveReport.summary.failed, 0);

    // Confirm server port was released cleanly after runUatManifest
    await assert.rejects(
      fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(300) }),
    );
  });
});

test("runUatManifest fails on command assertion mismatch and supports manual strict exit code", async () => {
  await withTempDir(async (tmpDir) => {
    const manifestPath = path.join(tmpDir, "uat.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        name: "Failure & Manual Suite",
        scenarios: [
          {
            id: "UAT-FAIL-1",
            title: "Failing command",
            surface: "cli",
            entrypoint: "node -e",
            requirements: ["REQ-FAIL-1"],
            type: "command",
            command: "node -e 'process.exit(3)'",
            expectExitCode: 0,
          },
          {
            id: "UAT-MANUAL-1",
            title: "Human check",
            surface: "ui",
            entrypoint: "browser",
            requirements: ["REQ-MAN-1"],
            type: "manual",
            manualInstructions: "Verify OAuth redirect manually.",
          },
        ],
      }),
      "utf8",
    );

    const failCode = await runUatCli([
      `--root=${tmpDir}`,
      "--manifest=uat.json",
      "--surface=cli",
      "--json",
    ]);
    assert.equal(failCode, 1);

    const manualPassCode = await runUatCli([
      `--root=${tmpDir}`,
      "--manifest=uat.json",
      "--surface=ui",
      "--json",
    ]);
    assert.equal(manualPassCode, 0);

    const strictManualCode = await runUatCli([
      `--root=${tmpDir}`,
      "--manifest=uat.json",
      "--surface=ui",
      "--strict-manual",
      "--json",
    ]);
    assert.equal(strictManualCode, 2);
  });
});
