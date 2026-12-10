#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { formatUatReportMarkdown, runUatManifest } from "./uat.js";

function printUsage(): void {
  console.log(`Usage: cmp-uat [options]

Options:
  --manifest=<path>   Path to UAT manifest JSON (default: uat/manifest.json)
  --spec=<path>       Optional Markdown task/spec file with REQ-* / UAT-* criteria
  --surface=<name>    Run only scenarios matching surface
  --scenario=<id>     Run only the scenario with matching id
  --dry-run           Validate manifest and spec traceability without executing probes
  --json              Emit machine-readable JSON report to stdout
  --out=<file>        Write JSON report to file
  --md-out=<file>     Write Markdown report to file
  --strict-manual     Exit 2 when verdict is NEEDS_HUMAN_UAT
  --root=<dir>        Workspace root directory (default: cwd)
`);
}

function readFlagValue(
  args: readonly string[],
  flag: string,
): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg) {
      continue;
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
    if (arg === flag && i + 1 < args.length) {
      return args[i + 1];
    }
  }
  return undefined;
}

/**
 * CLI entrypoint for spec-bound automated UAT execution and reporting.
 */
export async function runUatCli(rawArgv: readonly string[]): Promise<number> {
  const argv = rawArgv[0] === "--" ? rawArgv.slice(1) : rawArgv;
  if (argv.includes("--help") || argv.includes("-h")) {
    printUsage();
    return 0;
  }

  const rootDir = path.resolve(readFlagValue(argv, "--root") ?? process.cwd());
  const manifestPath = readFlagValue(argv, "--manifest") ?? "uat/manifest.json";
  const specPath = readFlagValue(argv, "--spec");
  const surface = readFlagValue(argv, "--surface");
  const scenarioId = readFlagValue(argv, "--scenario");
  const dryRun = argv.includes("--dry-run");
  const json = argv.includes("--json");
  const outPath = readFlagValue(argv, "--out");
  const mdOutPath = readFlagValue(argv, "--md-out");
  const strictManual = argv.includes("--strict-manual");

  const report = await runUatManifest({
    rootDir,
    manifestPath,
    specPath,
    surface,
    scenarioId,
    dryRun,
  });

  if (outPath) {
    const resolvedOut = path.isAbsolute(outPath)
      ? outPath
      : path.resolve(rootDir, outPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(
      resolvedOut,
      `${JSON.stringify(report, null, 2)}\n`,
      "utf8",
    );
  }

  if (mdOutPath) {
    const resolvedMdOut = path.isAbsolute(mdOutPath)
      ? mdOutPath
      : path.resolve(rootDir, mdOutPath);
    fs.mkdirSync(path.dirname(resolvedMdOut), { recursive: true });
    fs.writeFileSync(resolvedMdOut, formatUatReportMarkdown(report), "utf8");
  }

  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `UAT (${report.manifestName}): ${report.verdict} (${report.summary.passed} passed, ${report.summary.failed} failed, ${report.summary.skipped} skipped, ${report.summary.manualRequired} manual)`,
    );
    for (const row of report.results) {
      console.log(
        `  [${row.status}] ${row.id} (${row.surface} -> ${row.entrypoint}) ${row.durationMs}ms: ${row.evidence}`,
      );
    }
  }

  if (report.verdict === "FAIL") {
    return 1;
  }
  if (report.verdict === "NEEDS_HUMAN_UAT" && strictManual) {
    return 2;
  }
  return 0;
}

function isExecutedDirectly(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    const invoked = fs.realpathSync(path.resolve(process.argv[1]));
    const current = fs.realpathSync(fileURLToPath(import.meta.url));
    return invoked === current;
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runUatCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
