import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

export type UatProbeType = "command" | "http" | "manual";
export type UatStatus = "PASS" | "FAIL" | "SKIP" | "MANUAL_REQUIRED";
export type UatVerdict = "PASS" | "FAIL" | "NEEDS_HUMAN_UAT";

export interface UatHttpProbe {
  url: string;
  method?: string;
  expectStatus?: number;
  expectBodyIncludes?: string[];
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface UatServerSetup {
  command: string;
  cwd?: string;
  readyUrl: string;
  readyStatus?: number;
  readyTimeoutMs?: number;
  env?: Record<string, string>;
}

export interface UatScenario {
  id: string;
  title: string;
  surface: string;
  entrypoint: string;
  requirements: string[];
  type: UatProbeType;
  command?: string;
  cwd?: string;
  timeoutMs?: number;
  expectExitCode?: number;
  expectStdoutIncludes?: string[];
  expectJsonPath?: Record<string, unknown>;
  http?: UatHttpProbe;
  setupServer?: UatServerSetup;
  manualInstructions?: string;
  tags?: string[];
}

export interface UatManifest {
  schemaVersion: 1;
  name: string;
  specPath?: string;
  scenarios: UatScenario[];
}

export interface UatManifestValidationResult {
  passed: boolean;
  errors: string[];
  declaredRequirements: string[];
  uncoveredRequirements: string[];
}

export interface UatScenarioResult {
  id: string;
  title: string;
  surface: string;
  entrypoint: string;
  requirements: string[];
  type: UatProbeType;
  status: UatStatus;
  durationMs: number;
  evidence: string;
  manualInstructions?: string;
}

export interface UatEvaluationReport {
  schemaVersion: 1;
  manifestName: string;
  verdict: UatVerdict;
  summary: {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    manualRequired: number;
    durationMs: number;
    requirementCoverage: {
      declared: number;
      covered: number;
      uncovered: string[];
      ratio: number;
    };
  };
  results: UatScenarioResult[];
}

export interface RunUatManifestOptions {
  rootDir?: string;
  manifestPath: string;
  specPath?: string;
  surface?: string;
  scenarioId?: string;
  dryRun?: boolean;
}

const REQ_OR_UAT_ID_RE = /\b(?:REQ|UAT)-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/g;
const CRITERIA_HEADING_RE = /^#{1,4}\s+(?:acceptance\s+criteria|uat(?:\s+criteria|\s+scenarios)?)\b/i;
const ANY_HEADING_RE = /^#{1,6}\s+/;
const BULLET_RE = /^\s*(?:[-*]|\d+\.)\s+(?:\[[ xX]\]\s*)?(.+)$/;
const FENCE_RE = /^```/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Extracts unique `REQ-*` and `UAT-*` requirement IDs and acceptance/UAT
 * bullet lines from a Markdown task description or specification.
 */
export function extractTaskCriteriaFromMarkdown(markdown: string): {
  requirementIds: string[];
  acceptanceBullets: string[];
} {
  const requirementIds = new Set<string>();
  const acceptanceBullets: string[] = [];

  for (const match of markdown.matchAll(REQ_OR_UAT_ID_RE)) {
    requirementIds.add(match[0]);
  }

  let inCriteriaSection = false;
  let inCodeFence = false;

  for (const line of markdown.split(/\r?\n/)) {
    if (FENCE_RE.test(line.trim())) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) {
      continue;
    }
    if (ANY_HEADING_RE.test(line)) {
      inCriteriaSection = CRITERIA_HEADING_RE.test(line.trim());
      continue;
    }
    if (inCriteriaSection) {
      const bulletMatch = line.match(BULLET_RE);
      if (bulletMatch?.[1]) {
        const text = bulletMatch[1].trim();
        if (text.length > 0) {
          acceptanceBullets.push(text);
        }
      }
    }
  }

  return {
    requirementIds: [...requirementIds].sort(),
    acceptanceBullets,
  };
}

/**
 * Resolves a dot-separated property path (e.g., `"summary.passed"` or `"items.0.id"`)
 * against an unknown JSON value without using `any`.
 */
export function getJsonDotPath(obj: unknown, dotPath: string): unknown {
  if (!dotPath) {
    return undefined;
  }
  const segments = dotPath.split(".");
  let current: unknown = obj;

  for (const segment of segments) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return undefined;
      }
      current = current[index];
      continue;
    }
    if (isRecord(current) && Object.prototype.hasOwnProperty.call(current, segment)) {
      current = current[segment];
      continue;
    }
    return undefined;
  }

  return current;
}

/**
 * Validates a parsed UAT manifest object and optionally cross-checks scenario
 * requirement coverage against `REQ-*` / `UAT-*` IDs in a Markdown spec.
 */
export function validateUatManifest(
  manifest: unknown,
  specMarkdown?: string,
): UatManifestValidationResult {
  const errors: string[] = [];
  const declaredRequirements = specMarkdown
    ? extractTaskCriteriaFromMarkdown(specMarkdown).requirementIds
    : [];

  if (!isRecord(manifest)) {
    return {
      passed: false,
      errors: ["Manifest must be a JSON object."],
      declaredRequirements,
      uncoveredRequirements: declaredRequirements,
    };
  }

  if (manifest.schemaVersion !== 1) {
    errors.push("Manifest 'schemaVersion' must equal 1.");
  }
  if (!isNonEmptyString(manifest.name)) {
    errors.push("Manifest 'name' must be a non-empty string.");
  }
  if (!Array.isArray(manifest.scenarios) || manifest.scenarios.length === 0) {
    errors.push("Manifest 'scenarios' must be a non-empty array.");
  }

  const seenIds = new Set<string>();
  const coveredRequirements = new Set<string>();

  if (Array.isArray(manifest.scenarios)) {
    manifest.scenarios.forEach((rawScenario, idx) => {
      const label = `scenarios[${idx}]`;
      if (!isRecord(rawScenario)) {
        errors.push(`${label} must be an object.`);
        return;
      }

      const id = rawScenario.id;
      if (!isNonEmptyString(id)) {
        errors.push(`${label}.id must be a non-empty string.`);
      } else if (seenIds.has(id)) {
        errors.push(`Duplicate scenario id '${id}'.`);
      } else {
        seenIds.add(id);
      }

      if (!isNonEmptyString(rawScenario.title)) {
        errors.push(`${label}.title must be a non-empty string.`);
      }
      if (!isNonEmptyString(rawScenario.surface)) {
        errors.push(`${label}.surface must be a non-empty string.`);
      }
      if (!isNonEmptyString(rawScenario.entrypoint)) {
        errors.push(
          `${label}.entrypoint must specify the production entrypoint path or command.`,
        );
      }

      if (!Array.isArray(rawScenario.requirements)) {
        errors.push(`${label}.requirements must be an array of requirement IDs.`);
      } else {
        for (const req of rawScenario.requirements) {
          if (!isNonEmptyString(req)) {
            errors.push(`${label}.requirements must contain non-empty strings.`);
          } else {
            coveredRequirements.add(req);
          }
        }
      }

      const probeType = rawScenario.type;
      if (probeType !== "command" && probeType !== "http" && probeType !== "manual") {
        errors.push(`${label}.type must be 'command', 'http', or 'manual'.`);
        return;
      }

      if (probeType === "command" && !isNonEmptyString(rawScenario.command)) {
        errors.push(`${label} (type='command') requires a non-empty 'command'.`);
      }

      if (probeType === "http") {
        if (!isRecord(rawScenario.http) || !isNonEmptyString(rawScenario.http.url)) {
          errors.push(`${label} (type='http') requires 'http.url'.`);
        }
        if (rawScenario.setupServer !== undefined) {
          if (
            !isRecord(rawScenario.setupServer) ||
            !isNonEmptyString(rawScenario.setupServer.command) ||
            !isNonEmptyString(rawScenario.setupServer.readyUrl)
          ) {
            errors.push(
              `${label}.setupServer requires both 'command' and 'readyUrl'.`,
            );
          }
        }
      }

      if (probeType === "manual" && !isNonEmptyString(rawScenario.manualInstructions)) {
        errors.push(
          `${label} (type='manual') requires non-empty 'manualInstructions'.`,
        );
      }
    });
  }

  const uncoveredRequirements = declaredRequirements.filter(
    (req) => !coveredRequirements.has(req),
  );

  if (uncoveredRequirements.length > 0) {
    errors.push(
      `Spec requirement(s) not covered by any UAT scenario: ${uncoveredRequirements.join(", ")}`,
    );
  }

  return {
    passed: errors.length === 0,
    errors,
    declaredRequirements,
    uncoveredRequirements,
  };
}

/**
 * Aggregates scenario execution results and requirement traceability into a
 * deterministic UAT evaluation report and verdict.
 */
export function evaluateUatRun(
  manifestName: string,
  results: UatScenarioResult[],
  declaredRequirements: string[] = [],
): UatEvaluationReport {
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const skipped = results.filter((r) => r.status === "SKIP").length;
  const manualRequired = results.filter(
    (r) => r.status === "MANUAL_REQUIRED",
  ).length;
  const durationMs = results.reduce((sum, r) => sum + r.durationMs, 0);

  const coveredSet = new Set<string>();
  for (const result of results) {
    for (const req of result.requirements) {
      coveredSet.add(req);
    }
  }

  const uncovered = declaredRequirements
    .filter((req) => !coveredSet.has(req))
    .sort();
  const declared = declaredRequirements.length;
  const covered = declared - uncovered.length;
  const ratio = declared === 0 ? 1 : Number((covered / declared).toFixed(4));

  let verdict: UatVerdict;
  if (failed > 0 || uncovered.length > 0 || results.length === 0) {
    verdict = "FAIL";
  } else if (manualRequired > 0) {
    verdict = "NEEDS_HUMAN_UAT";
  } else {
    verdict = "PASS";
  }

  return {
    schemaVersion: 1,
    manifestName,
    verdict,
    summary: {
      total: results.length,
      passed,
      failed,
      skipped,
      manualRequired,
      durationMs,
      requirementCoverage: {
        declared,
        covered,
        uncovered,
        ratio,
      },
    },
    results,
  };
}

function escapeMarkdownCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

/**
 * Formats a UAT evaluation report as concise GitHub-flavored Markdown for
 * `$GITHUB_STEP_SUMMARY`, PR artifacts, and terminal review.
 */
export function formatUatReportMarkdown(report: UatEvaluationReport): string {
  const { summary } = report;
  const lines: string[] = [
    `## Automated UAT Report — ${report.manifestName}`,
    "",
    `- **Verdict:** \`${report.verdict}\``,
    `- **Scenarios:** ${summary.passed} passed, ${summary.failed} failed, ${summary.skipped} skipped, ${summary.manualRequired} manual (${summary.total} total, ${summary.durationMs}ms)`,
    `- **Requirement Coverage:** ${summary.requirementCoverage.covered}/${summary.requirementCoverage.declared} (${Math.round(summary.requirementCoverage.ratio * 100)}%)`,
    "",
    "| ID | Surface | Entrypoint | Status | Duration | Evidence |",
    "| :--- | :--- | :--- | :---: | ---: | :--- |",
  ];

  for (const r of report.results) {
    lines.push(
      `| \`${escapeMarkdownCell(r.id)}\` | \`${escapeMarkdownCell(r.surface)}\` | \`${escapeMarkdownCell(r.entrypoint)}\` | \`${r.status}\` | ${r.durationMs}ms | ${escapeMarkdownCell(r.evidence)} |`,
    );
  }

  if (summary.requirementCoverage.uncovered.length > 0) {
    lines.push(
      "",
      "### Uncovered Requirements",
      "",
      ...summary.requirementCoverage.uncovered.map((req) => `- \`${req}\``),
    );
  }

  const manualRows = report.results.filter((r) => r.status === "MANUAL_REQUIRED");
  if (manualRows.length > 0) {
    lines.push("", "### Human UAT Required", "");
    for (const row of manualRows) {
      lines.push(
        `- **${row.id} (${row.title}):** ${row.manualInstructions ?? row.evidence}`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

function deepEquals(actual: unknown, expected: unknown): boolean {
  if (Object.is(actual, expected)) {
    return true;
  }
  if (typeof actual !== typeof expected || actual === null || expected === null) {
    return false;
  }
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return (
      actual.length === expected.length &&
      actual.every((item, idx) => deepEquals(item, expected[idx]))
    );
  }
  if (isRecord(actual) && isRecord(expected)) {
    const keysA = Object.keys(actual);
    const keysB = Object.keys(expected);
    return (
      keysA.length === keysB.length &&
      keysA.every((k) => Object.prototype.hasOwnProperty.call(expected, k) && deepEquals(actual[k], expected[k]))
    );
  }
  return false;
}

function runCommandScenario(
  scenario: UatScenario,
  rootDir: string,
): UatScenarioResult {
  const start = Date.now();
  const cwd = scenario.cwd ? path.resolve(rootDir, scenario.cwd) : rootDir;
  const timeout = scenario.timeoutMs ?? 30000;
  const expectedExit = scenario.expectExitCode ?? 0;

  const exec = spawnSync(scenario.command ?? "", {
    cwd,
    shell: true,
    encoding: "utf8",
    timeout,
  });

  const durationMs = Date.now() - start;
  const stdout = exec.stdout ?? "";
  const stderr = exec.stderr ?? "";

  if (exec.error) {
    return {
      id: scenario.id,
      title: scenario.title,
      surface: scenario.surface,
      entrypoint: scenario.entrypoint,
      requirements: scenario.requirements,
      type: scenario.type,
      status: "FAIL",
      durationMs,
      evidence: `Process error: ${exec.error.message}`,
    };
  }

  if (exec.status !== expectedExit) {
    const snippet = `${stderr}\n${stdout}`.trim().slice(-300);
    return {
      id: scenario.id,
      title: scenario.title,
      surface: scenario.surface,
      entrypoint: scenario.entrypoint,
      requirements: scenario.requirements,
      type: scenario.type,
      status: "FAIL",
      durationMs,
      evidence: `Expected exit code ${expectedExit}, got ${exec.status ?? "null"}${snippet ? `: ${snippet}` : ""}`,
    };
  }

  for (const expectedText of scenario.expectStdoutIncludes ?? []) {
    if (!stdout.includes(expectedText)) {
      return {
        id: scenario.id,
        title: scenario.title,
        surface: scenario.surface,
        entrypoint: scenario.entrypoint,
        requirements: scenario.requirements,
        type: scenario.type,
        status: "FAIL",
        durationMs,
        evidence: `Stdout missing expected substring: '${expectedText}'`,
      };
    }
  }

  if (scenario.expectJsonPath) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stdout);
    } catch (err) {
      return {
        id: scenario.id,
        title: scenario.title,
        surface: scenario.surface,
        entrypoint: scenario.entrypoint,
        requirements: scenario.requirements,
        type: scenario.type,
        status: "FAIL",
        durationMs,
        evidence: `Stdout was not valid JSON (${err instanceof Error ? err.message : String(err)})`,
      };
    }

    for (const [dotPath, expectedVal] of Object.entries(scenario.expectJsonPath)) {
      const actualVal = getJsonDotPath(parsedJson, dotPath);
      if (!deepEquals(actualVal, expectedVal)) {
        return {
          id: scenario.id,
          title: scenario.title,
          surface: scenario.surface,
          entrypoint: scenario.entrypoint,
          requirements: scenario.requirements,
          type: scenario.type,
          status: "FAIL",
          durationMs,
          evidence: `JSON path '${dotPath}' expected ${JSON.stringify(expectedVal)}, got ${JSON.stringify(actualVal)}`,
        };
      }
    }
  }

  return {
    id: scenario.id,
    title: scenario.title,
    surface: scenario.surface,
    entrypoint: scenario.entrypoint,
    requirements: scenario.requirements,
    type: scenario.type,
    status: "PASS",
    durationMs,
    evidence: `exit=${exec.status}; verified ${scenario.entrypoint}`,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForReadyUrl(
  readyUrl: string,
  readyStatus: number,
  timeoutMs: number,
  child: ChildProcess,
  stderrChunks: string[],
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "Server did not respond before timeout";

  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Server exited prematurely (${child.exitCode ?? child.signalCode}): ${stderrChunks.join("").trim().slice(-300)}`,
      );
    }
    try {
      const res = await fetch(readyUrl, {
        signal: AbortSignal.timeout(Math.min(2000, timeoutMs)),
      });
      if (res.status === readyStatus) {
        return;
      }
      lastError = `Received HTTP ${res.status} from ${readyUrl} (expected ${readyStatus})`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await sleep(100);
  }

  throw new Error(`Readiness timeout (${timeoutMs}ms) at ${readyUrl}: ${lastError}`);
}

async function terminateProcessTree(child: ChildProcess): Promise<void> {
  const isRunning = (): boolean =>
    child.exitCode === null && child.signalCode === null;

  if (!isRunning() || !child.pid) {
    return;
  }

  const sendSignal = (sig: NodeJS.Signals): void => {
    try {
      if (process.platform !== "win32" && child.pid) {
        process.kill(-child.pid, sig);
      } else {
        child.kill(sig);
      }
    } catch {
      try {
        child.kill(sig);
      } catch {
        // Process already exited.
      }
    }
  };

  sendSignal("SIGTERM");
  const deadline = Date.now() + 2000;
  while (isRunning() && Date.now() < deadline) {
    await sleep(50);
  }

  if (isRunning()) {
    sendSignal("SIGKILL");
  }
}

async function runHttpScenario(
  scenario: UatScenario,
  rootDir: string,
): Promise<UatScenarioResult> {
  const start = Date.now();
  const probe = scenario.http;
  if (!probe) {
    return {
      id: scenario.id,
      title: scenario.title,
      surface: scenario.surface,
      entrypoint: scenario.entrypoint,
      requirements: scenario.requirements,
      type: scenario.type,
      status: "FAIL",
      durationMs: Date.now() - start,
      evidence: "Missing http probe configuration.",
    };
  }

  let serverProcess: ChildProcess | null = null;
  const stderrChunks: string[] = [];

  try {
    if (scenario.setupServer) {
      const serverCwd = scenario.setupServer.cwd
        ? path.resolve(rootDir, scenario.setupServer.cwd)
        : rootDir;
      serverProcess = spawn(scenario.setupServer.command, {
        cwd: serverCwd,
        shell: true,
        detached: process.platform !== "win32",
        stdio: ["ignore", "ignore", "pipe"],
        env: {
          ...process.env,
          ...(scenario.setupServer.env ?? {}),
        },
      });
      serverProcess.stderr?.on("data", (chunk: Buffer) => {
        stderrChunks.push(chunk.toString("utf8"));
      });

      await waitForReadyUrl(
        scenario.setupServer.readyUrl,
        scenario.setupServer.readyStatus ?? 200,
        scenario.setupServer.readyTimeoutMs ?? 15000,
        serverProcess,
        stderrChunks,
      );
    }

    const res = await fetch(probe.url, {
      method: probe.method ?? "GET",
      headers: probe.headers,
      signal: AbortSignal.timeout(probe.timeoutMs ?? 10000),
    });

    const expectedStatus = probe.expectStatus ?? 200;
    const body = await res.text();
    const durationMs = Date.now() - start;

    if (res.status !== expectedStatus) {
      return {
        id: scenario.id,
        title: scenario.title,
        surface: scenario.surface,
        entrypoint: scenario.entrypoint,
        requirements: scenario.requirements,
        type: scenario.type,
        status: "FAIL",
        durationMs,
        evidence: `HTTP ${res.status} from ${probe.url} (expected ${expectedStatus})`,
      };
    }

    for (const expectedBody of probe.expectBodyIncludes ?? []) {
      if (!body.includes(expectedBody)) {
        return {
          id: scenario.id,
          title: scenario.title,
          surface: scenario.surface,
          entrypoint: scenario.entrypoint,
          requirements: scenario.requirements,
          type: scenario.type,
          status: "FAIL",
          durationMs,
          evidence: `Response body from ${probe.url} missing '${expectedBody}'`,
        };
      }
    }

    return {
      id: scenario.id,
      title: scenario.title,
      surface: scenario.surface,
      entrypoint: scenario.entrypoint,
      requirements: scenario.requirements,
      type: scenario.type,
      status: "PASS",
      durationMs,
      evidence: `HTTP ${res.status} from ${probe.url} (${probe.expectBodyIncludes?.length ?? 0} body checks passed)`,
    };
  } catch (err) {
    return {
      id: scenario.id,
      title: scenario.title,
      surface: scenario.surface,
      entrypoint: scenario.entrypoint,
      requirements: scenario.requirements,
      type: scenario.type,
      status: "FAIL",
      durationMs: Date.now() - start,
      evidence: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (serverProcess) {
      await terminateProcessTree(serverProcess);
    }
  }
}

/**
 * Loads a UAT manifest (and optional Markdown spec), validates the contract,
 * executes command/HTTP probes against real entrypoints, and returns a
 * structured evaluation report.
 */
export async function runUatManifest(
  options: RunUatManifestOptions,
): Promise<UatEvaluationReport> {
  const rootDir = path.resolve(options.rootDir ?? process.cwd());
  const resolvedManifest = path.isAbsolute(options.manifestPath)
    ? options.manifestPath
    : path.resolve(rootDir, options.manifestPath);

  if (!fs.existsSync(resolvedManifest)) {
    return evaluateUatRun("unknown", [
      {
        id: "UAT-MANIFEST-VALIDATION",
        title: "Load UAT manifest",
        surface: "manifest",
        entrypoint: options.manifestPath,
        requirements: [],
        type: "command",
        status: "FAIL",
        durationMs: 0,
        evidence: `Manifest file not found: ${resolvedManifest}`,
      },
    ]);
  }

  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(fs.readFileSync(resolvedManifest, "utf8"));
  } catch (err) {
    return evaluateUatRun("unknown", [
      {
        id: "UAT-MANIFEST-VALIDATION",
        title: "Parse UAT manifest JSON",
        surface: "manifest",
        entrypoint: options.manifestPath,
        requirements: [],
        type: "command",
        status: "FAIL",
        durationMs: 0,
        evidence: `Invalid manifest JSON: ${err instanceof Error ? err.message : String(err)}`,
      },
    ]);
  }

  const rawManifestName =
    isRecord(parsedManifest) && isNonEmptyString(parsedManifest.name)
      ? parsedManifest.name
      : path.basename(resolvedManifest);

  const specPathCandidate =
    options.specPath ??
    (isRecord(parsedManifest) && isNonEmptyString(parsedManifest.specPath)
      ? parsedManifest.specPath
      : undefined);

  let specMarkdown: string | undefined;
  if (specPathCandidate) {
    const resolvedSpec = path.isAbsolute(specPathCandidate)
      ? specPathCandidate
      : path.resolve(rootDir, specPathCandidate);
    if (!fs.existsSync(resolvedSpec)) {
      return evaluateUatRun(rawManifestName, [
        {
          id: "UAT-SPEC-VALIDATION",
          title: "Load UAT spec file",
          surface: "spec",
          entrypoint: specPathCandidate,
          requirements: [],
          type: "command",
          status: "FAIL",
          durationMs: 0,
          evidence: `Spec file not found: ${resolvedSpec}`,
        },
      ]);
    }
    specMarkdown = fs.readFileSync(resolvedSpec, "utf8");
  }

  const validation = validateUatManifest(parsedManifest, specMarkdown);
  if (!validation.passed) {
    return evaluateUatRun(
      rawManifestName,
      [
        {
          id: "UAT-MANIFEST-VALIDATION",
          title: "Validate UAT manifest contract",
          surface: "manifest",
          entrypoint: options.manifestPath,
          requirements: [],
          type: "command",
          status: "FAIL",
          durationMs: 0,
          evidence: validation.errors.join("; "),
        },
      ],
      validation.declaredRequirements,
    );
  }

  const manifest = parsedManifest as UatManifest;
  const matched = manifest.scenarios.filter((scenario) => {
    if (options.surface && scenario.surface !== options.surface) {
      return false;
    }
    if (options.scenarioId && scenario.id !== options.scenarioId) {
      return false;
    }
    return true;
  });

  if (matched.length === 0) {
    return evaluateUatRun(
      manifest.name,
      [
        {
          id: "UAT-FILTER-EMPTY",
          title: "Filter UAT scenarios",
          surface: options.surface ?? "all",
          entrypoint: options.manifestPath,
          requirements: [],
          type: "command",
          status: "FAIL",
          durationMs: 0,
          evidence: `No scenarios matched filters (surface=${options.surface ?? "*"}, scenario=${options.scenarioId ?? "*"})`,
        },
      ],
      validation.declaredRequirements,
    );
  }

  const isFiltered = Boolean(options.surface || options.scenarioId);
  const declaredForReport = isFiltered
    ? Array.from(new Set(matched.flatMap((s) => s.requirements))).sort()
    : validation.declaredRequirements;

  const results: UatScenarioResult[] = [];
  for (const scenario of matched) {
    if (scenario.type === "manual") {
      results.push({
        id: scenario.id,
        title: scenario.title,
        surface: scenario.surface,
        entrypoint: scenario.entrypoint,
        requirements: scenario.requirements,
        type: scenario.type,
        status: "MANUAL_REQUIRED",
        durationMs: 0,
        evidence: "Human verification required",
        manualInstructions: scenario.manualInstructions,
      });
      continue;
    }

    if (options.dryRun) {
      results.push({
        id: scenario.id,
        title: scenario.title,
        surface: scenario.surface,
        entrypoint: scenario.entrypoint,
        requirements: scenario.requirements,
        type: scenario.type,
        status: "SKIP",
        durationMs: 0,
        evidence: "dry-run: validated manifest and entrypoint contract",
      });
      continue;
    }

    if (scenario.type === "command") {
      results.push(runCommandScenario(scenario, rootDir));
      continue;
    }

    results.push(await runHttpScenario(scenario, rootDir));
  }

  return evaluateUatRun(manifest.name, results, declaredForReport);
}
