#!/usr/bin/env node
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatCodemodReportMarkdown,
  runBoundedCodemodLoop,
} from "./codemod-loop.js";
import {
  generateApp,
  generateSlice,
  type FactoryStack,
} from "./generators.js";
import { auditPlan } from "./plan-critic.js";
import {
  formatScorecardMarkdown,
  formatScorecardTable,
  generateScorecard,
} from "./scorecard.js";
import { runUatCli } from "./uat-cli.js";
import { verifyWorkspace } from "./verify.js";

function printUsage(): void {
  console.log(`Usage: cmp-factory <command> [options]

Commands:
  gen:app <name> [--stack=web-ts|angular-spring|kmp]   Scaffold a new @cmp/<name> app
  gen:slice <app> <slice>                               Scaffold a vertical slice in apps/<app>
  verify [--target=<pkg>] [--json]                      Run factory guardrails, WCAG/Zero-PII, and test gates
  plan:critic <file> [--json]                           Audit a plan/spec for completeness and risk escalation
  scorecard [--json] [--write] [--check]                Generate engineering & release readiness scorecard (--check fails on red capabilities)
  codemod:loop --scope=<path[,path2]> [options]         Run bounded agentic codemod loop (RFC-0005 / STE-66)
  uat [--manifest=<path>] [--spec=<path>] [--surface=<name>] [--dry-run] [--json]
                                                        Run spec-bound automated UAT against production entrypoints
`);
}

function readFlagValue(args: string[], flag: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
    if (arg === flag && i + 1 < args.length) {
      return args[i + 1];
    }
  }
  return undefined;
}

function positionalArgs(args: string[]): string[] {
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--stack" || arg === "--target" || arg === "--root") {
      i += 1;
      continue;
    }
    if (arg.startsWith("-")) {
      continue;
    }
    positionals.push(arg);
  }
  return positionals;
}

export function runCli(rawArgv: string[]): number {
  const argv = rawArgv[0] === "--" ? rawArgv.slice(1) : rawArgv;
  const [command, ...rest] = argv;

  if (!command || command === "--help" || command === "-h") {
    printUsage();
    return 0;
  }

  try {
    if (command === "gen:app") {
      const [name] = positionalArgs(rest);
      if (!name) {
        console.error("Error: gen:app requires <name>.");
        printUsage();
        return 1;
      }
      const stack = (readFlagValue(rest, "--stack") ?? "web-ts") as FactoryStack;
      const rootDir = readFlagValue(rest, "--root");
      const result = generateApp({ name, stack, rootDir });
      console.log(`Generated app at ${result.appDir}`);
      for (const file of result.filesCreated) {
        console.log(`  + ${file}`);
      }
      return 0;
    }

    if (command === "gen:slice") {
      const [app, slice] = positionalArgs(rest);
      if (!app || !slice) {
        console.error("Error: gen:slice requires <app> <slice>.");
        printUsage();
        return 1;
      }
      const rootDir = readFlagValue(rest, "--root");
      const result = generateSlice({ app, slice, rootDir });
      console.log(`Generated slice at ${result.sliceDir}`);
      for (const file of result.filesCreated) {
        console.log(`  + ${file}`);
      }
      return 0;
    }

    if (command === "verify") {
      const target = readFlagValue(rest, "--target");
      const rootDir = readFlagValue(rest, "--root");
      const json = rest.includes("--json");
      const result = verifyWorkspace({ rootDir, target, json });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        for (const check of result.checks) {
          const icon = check.passed ? "PASS" : "FAIL";
          console.log(`[${icon}] ${check.name}: ${check.details}`);
        }
        console.log(
          result.passed
            ? "Factory verification passed."
            : "Factory verification failed.",
        );
      }
      return result.passed ? 0 : 1;
    }

    if (command === "plan:critic") {
      const [planFile] = positionalArgs(rest);
      if (!planFile) {
        console.error("Error: plan:critic requires <file>.");
        printUsage();
        return 1;
      }
      const rootDir = readFlagValue(rest, "--root") ?? process.cwd();
      const resolvedPlan = path.isAbsolute(planFile)
        ? planFile
        : path.resolve(rootDir, planFile);
      if (!fs.existsSync(resolvedPlan)) {
        console.error(`Error: Plan file not found: ${resolvedPlan}`);
        return 1;
      }
      const json = rest.includes("--json");
      const result = auditPlan(resolvedPlan, rootDir);

      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `Plan Critic: ${result.passed ? "PASS" : "FAIL"} (score=${result.score}, decision=${result.escalationDecision})`,
        );
        for (const issue of result.issues) {
          console.log(
            `  [${issue.severity.toUpperCase()}] (${issue.category} -> ${issue.escalation}): ${issue.message}`,
          );
        }
      }
      return result.passed ? 0 : 1;
    }

    if (command === "scorecard") {
      const rootDir = readFlagValue(rest, "--root") ?? process.cwd();
      const json = rest.includes("--json");
      const write = rest.includes("--write");
      const check = rest.includes("--check");
      const report = generateScorecard(rootDir);

      if (write) {
        const docsDir = path.join(rootDir, "docs");
        fs.mkdirSync(docsDir, { recursive: true });
        fs.writeFileSync(
          path.join(docsDir, "scorecard.md"),
          formatScorecardMarkdown(report),
          "utf8",
        );

        const turboDir = path.join(rootDir, ".turbo");
        fs.mkdirSync(turboDir, { recursive: true });
        fs.writeFileSync(
          path.join(turboDir, "scorecard.json"),
          `${JSON.stringify(report, null, 2)}\n`,
          "utf8",
        );
      }

      if (json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(formatScorecardTable(report));
      }
      if (check) {
        const allPassed = Object.values(report.capabilities).every(
          (cap) => cap.passed,
        );
        return allPassed ? 0 : 1;
      }
      return 0;
    }

    if (command === "codemod:loop") {
      const rawScope = readFlagValue(rest, "--scope");
      const scopes = (rawScope ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (scopes.length === 0) {
        console.error(
          "Error: codemod:loop requires --scope=<path[,path2]> (e.g. --scope=packages/utils).",
        );
        printUsage();
        return 1;
      }
      const rootDir = readFlagValue(rest, "--root") ?? process.cwd();
      const maxAttemptsRaw = readFlagValue(rest, "--max-attempts");
      const maxFilesRaw = readFlagValue(rest, "--max-files");
      const allowModerateBlastRadius = rest.includes("--allow-moderate");
      const autoRollback = !rest.includes("--no-rollback");
      const json = rest.includes("--json");

      const result = runBoundedCodemodLoop({
        rootDir,
        scopes,
        maxAttempts: maxAttemptsRaw
          ? Number.parseInt(maxAttemptsRaw, 10)
          : undefined,
        maxTouchedFiles: maxFilesRaw
          ? Number.parseInt(maxFilesRaw, 10)
          : undefined,
        allowModerateBlastRadius,
        autoRollback,
      });

      if (json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(formatCodemodReportMarkdown(result));
      }
      return result.passed ? 0 : 1;
    }

    console.error(`Unknown command: ${command}`);
    printUsage();
    return 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${message}`);
    return 1;
  }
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
  const rawArgv = process.argv.slice(2);
  const argv = rawArgv[0] === "--" ? rawArgv.slice(1) : rawArgv;
  if (argv[0] === "uat") {
    runUatCli(argv.slice(1)).then((code) => {
      process.exitCode = code;
    });
  } else {
    process.exitCode = runCli(rawArgv);
  }
}
