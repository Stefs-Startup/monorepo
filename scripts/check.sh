#!/usr/bin/env bash
# =============================================================================
# scripts/check.sh — run the exact CI gates locally, per stack.
#
# CI (.github/workflows/ci-stack-*.yml, uat.yml) is a thin orchestrator over
# native commands. This script is the single local entry point for the same
# commands, so "green locally" means "green in CI" (see docs/local-validation.md).
#
# Usage:
#   scripts/check.sh --changed                 # stacks touched vs. main (+ dirty tree)
#   scripts/check.sh --staged                  # stacks touched in git index (what pre-commit runs)
#   scripts/check.sh --stack angular           # one stack (repeatable)
#   scripts/check.sh --all                     # every stack
#   scripts/check.sh --changed --gate quality  # Gate 1 only
#   scripts/check.sh --gate eval               # @cmp/factory golden-dataset evals
#   scripts/check.sh --gate verify             # @cmp/factory workspace/slice verification
#   scripts/check.sh --gate uat                # spec-bound automated UAT suite
#   scripts/check.sh --list                    # list stacks and their commands
#
# Options:
#   --gate quality|build|test|e2e|security|arch|a11y|mutation|contract|eval|verify|uat|all
#                                            Which CI gate(s) to run (default: all)
#   --base <ref>                             Diff base for --changed (default: origin/main, then main)
#   --json                                   Emit machine-readable JSON summary on stdout
#
# Environment:
#   CHECK_STRICT=1   Fail (instead of skip) when a required tool/SDK is missing.
#   CHECK_INSTALL=0  Never run dependency installs automatically.
#
# Gate mapping (identical to CI):
#   quality  = Gate 1 (lint / typecheck / compile / boundary rules)
#   build    = Gate 2
#   test     = Gate 3
#   security = optional local security gate (gitleaks staged + osv-scanner)
#   arch     = architecture fitness gate (dependency-cruiser + ArchUnit)
#   a11y     = accessibility E2E gate (apps/web Playwright a11y)
#   mutation = mutation testing gate (Stryker + Pitest)
#   contract = OpenAPI 3.1 sync + oasdiff breaking-change gate (RFC-0003 / ADR-0005)
#   eval     = deterministic evaluation gate (@cmp/factory golden datasets)
#   verify   = closed-loop factory verification gate (AGENTS.md, WCAG/PII, req-trace)
#   uat      = spec-bound automated UAT against production entrypoints
# Gate 4 (Deploy & Distribution) only aggregates Gates 1-3 and has no local step.
# =============================================================================
set -uo pipefail
# Auto-detect user or system truststore if default JRE cacerts is absent
if [[ -z "${JAVA_TOOL_OPTIONS:-}" && -f "$HOME/.local/share/ca-certificates/cacerts" ]]; then
  export JAVA_TOOL_OPTIONS="-Djavax.net.ssl.trustStore=$HOME/.local/share/ca-certificates/cacerts -Djavax.net.ssl.trustStorePassword=changeit"
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

ALL_STACKS=(pnpm-turborepo gov-org-chart angular springboot android pocket-chef kmp ytm-menubar)

GATE="all"
BASE=""
MODE=""
JSON_OUT=0
SELECTED=()
RESULTS=()
JSON_ENTRIES=()
FAILED=0

usage() { sed -n '2,41p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --changed) MODE="changed" ;;
    --staged) MODE="staged" ;;
    --all) MODE="all" ;;
    --stack) MODE="stack"; shift; SELECTED+=("${1:?--stack needs a name}") ;;
    --gate) shift; GATE="${1:?--gate needs a value}" ;;
    --base) shift; BASE="${1:?--base needs a ref}" ;;
    --json) JSON_OUT=1 ;;
    --list) MODE="list" ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

case "$GATE" in
  quality|build|test|e2e|security|arch|a11y|mutation|contract|eval|verify|uat|all) ;;
  *) echo "Invalid --gate: $GATE" >&2; exit 2 ;;
esac

if [[ -z "$MODE" ]]; then
  case "$GATE" in
    security|arch|a11y|mutation|contract|eval|verify|uat) MODE="$GATE" ;;
    *) usage >&2; exit 2 ;;
  esac
fi

log() {
  if [[ "$JSON_OUT" -eq 1 ]]; then
    printf '%s\n' "$*" >&2
  else
    printf '%s\n' "$*"
  fi
}

run_step_cmd() {
  if [[ "$JSON_OUT" -eq 1 ]]; then
    "$@" >&2
  else
    "$@"
  fi
}

record_result() { # status target duration_or_detail
  local status="$1" target="$2" detail="$3"
  RESULTS+=("$status  $target  ($detail)")
  JSON_ENTRIES+=("${status}|${target}|${detail}")
}

emit_summary() {
  local ok_label="$1" fail_label="$2"
  if [[ "$JSON_OUT" -eq 1 ]]; then
    if command -v node >/dev/null 2>&1; then
      local joined=""
      local item
      if [[ ${#JSON_ENTRIES[@]} -gt 0 ]]; then
        for item in "${JSON_ENTRIES[@]}"; do
          joined+="${item}"$'\n'
        done
      fi
      CHECK_GATE="$GATE" CHECK_MODE="$MODE" CHECK_FAILED="$FAILED" CHECK_ENTRIES="$joined" node -e '
        const lines = (process.env.CHECK_ENTRIES || "").split("\n").filter(Boolean);
        const results = lines.map((line) => {
          const [status, target, ...rest] = line.split("|");
          return { status, target, detail: rest.join("|") };
        });
        console.log(JSON.stringify({
          gate: process.env.CHECK_GATE,
          mode: process.env.CHECK_MODE,
          passed: process.env.CHECK_FAILED === "0",
          results,
        }, null, 2));
      '
    else
      printf '{"gate":"%s","mode":"%s","passed":%s}\n' \
        "$GATE" "$MODE" "$([[ $FAILED -eq 0 ]] && echo true || echo false)"
    fi
    return
  fi

  echo
  echo "══════════ Summary ══════════"
  if [[ ${#RESULTS[@]} -gt 0 ]]; then
    printf '%s\n' "${RESULTS[@]}"
  fi
  if [[ $FAILED -eq 0 ]]; then
    echo "$ok_label"
  else
    echo "$fail_label"
  fi
}

pnpm_bin() {
  if command -v pnpm >/dev/null 2>&1; then
    echo "pnpm"
  elif command -v npx >/dev/null 2>&1; then
    echo "npx --yes pnpm@9.12.3"
  else
    return 1
  fi
}

# --- stack definitions -------------------------------------------------------
# For each stack: working dir, tool requirements, and the command per gate.
# Keep these in sync with .github/workflows/ci-stack-<stack>.yml.
stack_dir() {
  case "$1" in
    pnpm-turborepo) echo "." ;;
    gov-org-chart)  echo "apps/gov-org-chart" ;;
    angular)        echo "apps/pulse/web" ;;
    springboot)     echo "apps/pulse/backend" ;;
    android)        echo "apps/pulse" ;;
    pocket-chef)    echo "apps/pocket-chef" ;;
    kmp)            echo "apps/pulse/kmp" ;;
    ytm-menubar)    echo "apps/ytm-menubar" ;;
  esac
}

stack_cmd() { # stack gate
  local pbin="pnpm"
  if [[ "$1" == "pnpm-turborepo" ]]; then
    pbin="$(pnpm_bin 2>/dev/null || echo pnpm)"
  fi
  case "$1:$2" in
    pnpm-turborepo:quality) echo "$pbin run lint && $pbin run typecheck" ;;
    pnpm-turborepo:build)   echo "$pbin run build" ;;
    pnpm-turborepo:test)    echo "$pbin run test" ;;
    gov-org-chart:quality)  echo "npm run lint" ;;
    gov-org-chart:build)    echo "npm run build" ;;
    gov-org-chart:test)     echo "npm test" ;;
    gov-org-chart:e2e)      echo "npm run test:e2e" ;;
    angular:quality)        echo "npm run lint && npm run typecheck" ;;
    angular:build)          echo "npm run build" ;;
    angular:test)           echo "npm test" ;;
    springboot:quality)     echo "./gradlew codeQuality --stacktrace" ;;
    springboot:build)       echo "./gradlew bootJar testClasses --stacktrace" ;;
    springboot:test)        echo "./gradlew test --stacktrace" ;;
    android:quality)        echo "./gradlew :app:lintDebug --stacktrace" ;;
    android:build)          echo "./gradlew :app:assembleDebug --stacktrace" ;;
    android:test)           echo "./gradlew :app:testDebugUnitTest --stacktrace" ;;
    pocket-chef:quality)    echo "./gradlew :app:lintDebug --stacktrace" ;;
    pocket-chef:build)      echo "./gradlew :app:assembleDebug --stacktrace" ;;
    pocket-chef:test)       echo "./gradlew :app:testDebugUnitTest --stacktrace" ;;
    kmp:quality)            echo "./gradlew codeQuality --stacktrace" ;;
    kmp:build)              echo "./gradlew jvmJar compileProductionExecutableKotlinWasmJs --stacktrace" ;;
    kmp:test)               echo "./gradlew jvmTest --stacktrace" ;;
    ytm-menubar:quality)    echo "SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk swift build --build-system native" ;;
    ytm-menubar:build)      echo "SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk swift build --build-system native" ;;
    ytm-menubar:test)       echo "SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk swift test --build-system native -Xswiftc -F -Xswiftc /Library/Developer/CommandLineTools/Library/Developer/Frameworks -Xlinker -F -Xlinker /Library/Developer/CommandLineTools/Library/Developer/Frameworks" ;;
  esac
}

# Returns non-zero (with a reason on stdout) when the stack cannot run here.
stack_prereq() {
  case "$1" in
    pnpm-turborepo) pnpm_bin >/dev/null || { echo "pnpm or npx not found"; return 1; } ;;
    angular)        command -v npm >/dev/null || { echo "npm not found"; return 1; } ;;
    springboot|kmp) command -v java >/dev/null || { echo "JDK not found";  return 1; } ;;
    android)
      command -v java >/dev/null || { echo "JDK not found"; return 1; }
      if [[ -z "${ANDROID_HOME:-}${ANDROID_SDK_ROOT:-}" && ! -f apps/pulse/local.properties ]]; then
        echo "Android SDK not found (set ANDROID_HOME or apps/pulse/local.properties)"; return 1
      fi ;;
    pocket-chef)
      command -v java >/dev/null || { echo "JDK not found"; return 1; }
      if [[ -z "${ANDROID_HOME:-}${ANDROID_SDK_ROOT:-}" && ! -f apps/pocket-chef/local.properties ]]; then
        echo "Android SDK not found (set ANDROID_HOME or apps/pocket-chef/local.properties)"; return 1
      fi ;;
    ytm-menubar)
      command -v swift >/dev/null || { echo "swift not found"; return 1; }
      if [[ ! -d "/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk" ]]; then
        echo "MacOSX26.5.sdk not found at /Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk"; return 1
      fi ;;
    gov-org-chart)
      command -v npm >/dev/null || { echo "npm not found"; return 1; }
      if ! node -e 'process.exit(parseInt(process.versions.node,10)>=22?0:1)' >/dev/null 2>&1; then
        echo "Node 22+ required for gov-org-chart (found $(node -v 2>/dev/null || echo missing))"; return 1
      fi ;;
  esac
}

# Install dependencies only when they are clearly missing.
stack_install() {
  [[ "${CHECK_INSTALL:-1}" == "0" ]] && return 0
  local pm
  pm="$(pnpm_bin 2>/dev/null || echo pnpm)"
  case "$1" in
    pnpm-turborepo) [[ -d node_modules ]] || eval "$pm install --frozen-lockfile" ;;
    gov-org-chart)
      if [[ -d node_modules ]]; then return 0
      elif [[ -f package-lock.json ]]; then npm ci
      else ( cd ../.. && eval "$pm install --frozen-lockfile" )
      fi ;;
    angular) [[ -d node_modules ]] || npm ci ;;
  esac
}

# Map a changed path to the stack(s) it affects.
path_to_stacks() {
  case "$1" in
    packages/exp-feedback-*/*)
      echo pnpm-turborepo gov-org-chart ;;
    apps/gov-org-chart/*)
      echo gov-org-chart ;;
    package.json|pnpm-lock.yaml|pnpm-workspace.yaml|turbo.json|.nvmrc|.node-version|mise.toml|apps/web/*|apps/exp-*/*|apps/pocket-chef-api/*|packages/*|tools/*|uat/*|.github/workflows/ci-stack-pnpm-turborepo.yml|.github/workflows/uat.yml)
      echo pnpm-turborepo ;;
    apps/pulse/web/*|.github/workflows/ci-stack-angular.yml) echo angular ;;
    build-logic/*|gradle/libs.versions.toml)
      echo springboot; echo kmp; echo android; echo pocket-chef ;;
    apps/pulse/backend/*|.github/workflows/ci-stack-springboot-java.yml) echo springboot ;;
    apps/pulse/kmp/*|.github/workflows/ci-stack-kmp-multiplatform.yml) echo kmp ;;
    apps/pulse/contracts/*|scripts/api-contract.sh|.github/workflows/ci-contract-pulse-api.yml) echo "springboot angular kmp" ;;
    apps/pulse/app/*|apps/pulse/google-auth/*|apps/pulse/gradle/*|apps/pulse/build.gradle.kts|apps/pulse/settings.gradle.kts|apps/pulse/gradle.properties|apps/pulse/gradlew*|.github/workflows/ci-stack-android-kotlin.yml)
      echo android ;;
    apps/pocket-chef/*) echo pocket-chef ;;
    apps/ytm-menubar/*) echo ytm-menubar ;;
    .github/workflows/ci.yml|.github/ci-projects.json|.github/workflows/reusable-*|.github/scripts/*|scripts/check.sh) echo "${ALL_STACKS[@]}" ;;
  esac
}

changed_files() {
  local base="${BASE:-}"
  if [[ -z "$base" ]]; then
    if git rev-parse --verify -q origin/main >/dev/null; then base="origin/main"
    elif git rev-parse --verify -q main >/dev/null; then base="main"
    else base="HEAD~1"; fi
  fi
  local mb; mb="$(git merge-base "$base" HEAD 2>/dev/null || echo "$base")"
  {
    git diff --name-only "$mb"...HEAD
    git diff --name-only HEAD                        # staged + unstaged
    git ls-files --others --exclude-standard         # untracked
  } | sort -u
}

ensure_node_workspace_ready() {
  local pm
  if ! pm="$(pnpm_bin)"; then
    log "pnpm or npx not found"
    return 1
  fi
  if [[ ! -d node_modules && "${CHECK_INSTALL:-1}" != "0" ]]; then
    run_step_cmd $pm install --frozen-lockfile || return 1
  fi
  if [[ ! -f "packages/factory/dist/src/cli.js" || ! -f "apps/web/dist/src/index.js" ]]; then
    run_step_cmd $pm --filter @cmp/factory... --filter @cmp/web... build || return 1
  fi
  return 0
}

staged_files() {
  git diff --cached --name-only --diff-filter=ACMR | sort -u
}

# --- resolve selection -------------------------------------------------------
case "$MODE" in
  list)
    for s in "${ALL_STACKS[@]}"; do
      echo "[$s] (cd $(stack_dir "$s"))"
      for g in quality build test e2e; do
        c="$(stack_cmd "$s" "$g" || true)"
        [[ -n "$c" ]] && echo "  $g: $c"
      done
    done
    exit 0 ;;
  all) SELECTED=("${ALL_STACKS[@]}") ;;
  security|arch|a11y|mutation|contract|eval|verify|uat) SELECTED=() ;;
  changed|staged)
    seen_list=""
    while IFS= read -r f; do
      [[ -z "$f" ]] && continue
      for s in $(path_to_stacks "$f"); do
        case " $seen_list " in
          *" $s "*) ;;
          *) seen_list="$seen_list $s" ;;
        esac
      done
    done < <([[ "$MODE" == "staged" ]] && staged_files || changed_files)
    for s in "${ALL_STACKS[@]}"; do
      case " $seen_list " in
        *" $s "*) SELECTED+=("$s") ;;
      esac
    done
    if [[ ${#SELECTED[@]} -eq 0 && "$GATE" != "security" && "$GATE" != "arch" && "$GATE" != "a11y" && "$GATE" != "mutation" && "$GATE" != "contract" && "$GATE" != "eval" && "$GATE" != "verify" && "$GATE" != "uat" ]]; then
      record_result "SKIP" "$MODE" "no stack-affecting changes"
      if [[ "$JSON_OUT" -eq 1 ]]; then
        emit_summary "✓ No stack-affecting changes ($MODE); nothing to check." ""
      else
        echo "✓ No stack-affecting changes ($MODE); nothing to check."
      fi
      exit 0
    fi ;;
  stack)
    for s in "${SELECTED[@]}"; do
      [[ " ${ALL_STACKS[*]} " == *" $s "* ]] || { echo "Unknown stack: $s (valid: ${ALL_STACKS[*]})" >&2; exit 2; }
    done ;;
esac

if [[ "$GATE" == "security" ]]; then
  log "Gate: security (repo-wide)"
  for tool in gitleaks osv-scanner; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      if [[ "${CHECK_STRICT:-0}" == "1" ]]; then
        log "✗ [security:$tool] $tool not installed (CHECK_STRICT=1)"
        record_result "FAIL" "security:$tool" "$tool not installed"
        FAILED=1
      else
        log "⚠ [security:$tool] skipped: $tool not installed"
        record_result "SKIP" "security:$tool" "$tool not installed"
      fi
      continue
    fi
    start=$SECONDS
    case "$tool" in
      gitleaks)
        log ""; log "━━ [security] gitleaks protect --staged --no-banner"
        if run_step_cmd gitleaks protect --staged --no-banner; then
          record_result "PASS" "security:gitleaks" "$((SECONDS - start))s"
        else
          record_result "FAIL" "security:gitleaks" "$((SECONDS - start))s"; FAILED=1
        fi ;;
      osv-scanner)
        log ""; log "━━ [security] osv-scanner scan -r ."
        if run_step_cmd osv-scanner scan -r .; then
          record_result "PASS" "security:osv-scanner" "$((SECONDS - start))s"
        else
          record_result "FAIL" "security:osv-scanner" "$((SECONDS - start))s"; FAILED=1
        fi ;;
    esac
  done
  emit_summary "✓ Security gate passed." "✗ Security gate failed."
  exit $FAILED
fi

if [[ "$GATE" == "arch" ]]; then
  log "Gate: arch (repo-wide)"
  if [[ ! -f ".dependency-cruiser.cjs" ]]; then
    if [[ "${CHECK_STRICT:-0}" == "1" ]]; then
      log "✗ [arch:dependency-cruiser] .dependency-cruiser.cjs not found (CHECK_STRICT=1)"
      record_result "FAIL" "arch:dependency-cruiser" "config missing"; FAILED=1
    else
      log "⚠ [arch:dependency-cruiser] skipped: .dependency-cruiser.cjs not found"
      record_result "SKIP" "arch:dependency-cruiser" "config missing"
    fi
  elif ! command -v npx >/dev/null 2>&1; then
    if [[ "${CHECK_STRICT:-0}" == "1" ]]; then
      log "✗ [arch:dependency-cruiser] npx not installed (CHECK_STRICT=1)"
      record_result "FAIL" "arch:dependency-cruiser" "npx not installed"; FAILED=1
    else
      log "⚠ [arch:dependency-cruiser] skipped: npx not installed"
      record_result "SKIP" "arch:dependency-cruiser" "npx not installed"
    fi
  else
    start=$SECONDS
    log ""; log "━━ [arch] npx --yes dependency-cruiser --config .dependency-cruiser.cjs packages apps/web"
    if run_step_cmd npx --yes dependency-cruiser --config .dependency-cruiser.cjs packages apps/web; then
      record_result "PASS" "arch:dependency-cruiser" "$((SECONDS - start))s"
    else
      record_result "FAIL" "arch:dependency-cruiser" "$((SECONDS - start))s"; FAILED=1
    fi
  fi

  if [[ ! -x "apps/pulse/backend/gradlew" ]] || ! command -v java >/dev/null 2>&1; then
    reason="apps/pulse/backend/gradlew or JDK not available"
    if [[ "${CHECK_STRICT:-0}" == "1" ]]; then
      log "✗ [arch:archunit] $reason (CHECK_STRICT=1)"
      record_result "FAIL" "arch:archunit" "$reason"; FAILED=1
    else
      log "⚠ [arch:archunit] skipped: $reason"
      record_result "SKIP" "arch:archunit" "$reason"
    fi
  else
    start=$SECONDS
    log ""; log "━━ [arch] (cd apps/pulse/backend) ./gradlew test --stacktrace"
    if ( cd apps/pulse/backend && run_step_cmd ./gradlew test --stacktrace ); then
      record_result "PASS" "arch:archunit" "$((SECONDS - start))s"
    else
      record_result "FAIL" "arch:archunit" "$((SECONDS - start))s"; FAILED=1
    fi
  fi

  emit_summary "✓ Architecture gate passed." "✗ Architecture gate failed."
  exit $FAILED
fi

if [[ "$GATE" == "a11y" ]]; then
  log "Gate: a11y (apps/web)"
  if [[ ! -d "apps/web" ]]; then
    log "✗ [a11y:playwright] apps/web directory missing"
    record_result "FAIL" "a11y:playwright" "apps/web missing"; FAILED=1
  elif [[ ! -x "apps/web/node_modules/.bin/playwright" ]] && ! ( cd apps/web && node -e "require.resolve('@playwright/test')" >/dev/null 2>&1 ); then
    if [[ "${CHECK_STRICT:-0}" == "1" ]]; then
      log "✗ [a11y:playwright] Playwright not installed in apps/web (CHECK_STRICT=1)"
      record_result "FAIL" "a11y:playwright" "Playwright not installed"; FAILED=1
    else
      log "⚠ [a11y:playwright] skipped: Playwright not installed in apps/web"
      record_result "SKIP" "a11y:playwright" "Playwright not installed"
    fi
  else
    start=$SECONDS
    log ""; log "━━ [a11y] (cd apps/web) npx playwright test e2e/a11y.spec.ts"
    if ( cd apps/web && run_step_cmd npx playwright test e2e/a11y.spec.ts ); then
      record_result "PASS" "a11y:playwright" "$((SECONDS - start))s"
    else
      record_result "FAIL" "a11y:playwright" "$((SECONDS - start))s"; FAILED=1
    fi
  fi

  emit_summary "✓ A11y gate passed." "✗ A11y gate failed."
  exit $FAILED
fi

if [[ "$GATE" == "mutation" ]]; then
  log "Gate: mutation (repo-wide)"
  if [[ ! -f "stryker.config.mjs" ]]; then
    if [[ "${CHECK_STRICT:-0}" == "1" ]]; then
      log "✗ [mutation:stryker] stryker.config.mjs not found (CHECK_STRICT=1)"
      record_result "FAIL" "mutation:stryker" "config missing"; FAILED=1
    else
      log "⚠ [mutation:stryker] skipped: stryker.config.mjs not found"
      record_result "SKIP" "mutation:stryker" "config missing"
    fi
  elif [[ ! -x "node_modules/.bin/stryker" ]] && ! npx --no-install stryker --version >/dev/null 2>&1; then
    if [[ "${CHECK_STRICT:-0}" == "1" ]]; then
      log "✗ [mutation:stryker] stryker not installed (CHECK_STRICT=1)"
      record_result "FAIL" "mutation:stryker" "stryker not installed"; FAILED=1
    else
      log "⚠ [mutation:stryker] skipped: stryker not installed"
      record_result "SKIP" "mutation:stryker" "stryker not installed"
    fi
  else
    start=$SECONDS
    log ""; log "━━ [mutation] npx stryker run stryker.config.mjs"
    if run_step_cmd npx stryker run stryker.config.mjs; then
      record_result "PASS" "mutation:stryker" "$((SECONDS - start))s"
    else
      record_result "FAIL" "mutation:stryker" "$((SECONDS - start))s"; FAILED=1
    fi
  fi

  if [[ ! -x "apps/pulse/backend/gradlew" ]] || ! command -v java >/dev/null 2>&1 || ! grep -q "pitest" apps/pulse/backend/build.gradle* 2>/dev/null; then
    reason="pitest or JDK not configured in apps/pulse/backend"
    if [[ "${CHECK_STRICT:-0}" == "1" ]]; then
      log "✗ [mutation:pitest] $reason (CHECK_STRICT=1)"
      record_result "FAIL" "mutation:pitest" "$reason"; FAILED=1
    else
      log "⚠ [mutation:pitest] skipped: $reason"
      record_result "SKIP" "mutation:pitest" "$reason"
    fi
  else
    start=$SECONDS
    log ""; log "━━ [mutation] (cd apps/pulse/backend) ./gradlew pitest --stacktrace"
    if ( cd apps/pulse/backend && run_step_cmd ./gradlew pitest --stacktrace ); then
      record_result "PASS" "mutation:pitest" "$((SECONDS - start))s"
    else
      record_result "FAIL" "mutation:pitest" "$((SECONDS - start))s"; FAILED=1
    fi
  fi

  emit_summary "✓ Mutation gate passed." "✗ Mutation gate failed."
  exit $FAILED
fi

if [[ "$GATE" == "eval" ]]; then
  log "Gate: eval (@cmp/factory golden datasets)"
  if ! ensure_node_workspace_ready; then
    record_result "FAIL" "eval:factory" "workspace build/install failed"; FAILED=1
    emit_summary "✓ Eval gate passed." "✗ Eval gate failed."
    exit $FAILED
  fi
  pm="$(pnpm_bin)"
  start=$SECONDS
  log ""; log "━━ [eval] $pm --filter @cmp/factory run eval"
  if run_step_cmd $pm --filter @cmp/factory run eval; then
    record_result "PASS" "eval:factory" "$((SECONDS - start))s"
  else
    record_result "FAIL" "eval:factory" "$((SECONDS - start))s"; FAILED=1
  fi
  emit_summary "✓ Eval gate passed." "✗ Eval gate failed."
  exit $FAILED
fi

if [[ "$GATE" == "verify" ]]; then
  log "Gate: verify (@cmp/factory closed-loop verification)"
  if ! ensure_node_workspace_ready; then
    record_result "FAIL" "verify:slice" "workspace build/install failed"; FAILED=1
    emit_summary "✓ Verify gate passed." "✗ Verify gate failed."
    exit $FAILED
  fi
  start=$SECONDS
  log ""; log "━━ [verify] node packages/factory/dist/src/cli.js verify"
  if run_step_cmd node packages/factory/dist/src/cli.js verify; then
    record_result "PASS" "verify:slice" "$((SECONDS - start))s"
  else
    record_result "FAIL" "verify:slice" "$((SECONDS - start))s"; FAILED=1
  fi
  emit_summary "✓ Verify gate passed." "✗ Verify gate failed."
  exit $FAILED
fi

if [[ "$GATE" == "uat" ]]; then
  log "Gate: uat (spec-bound automated UAT)"
  if ! ensure_node_workspace_ready; then
    record_result "FAIL" "uat:manifest" "workspace build/install failed"; FAILED=1
    emit_summary "✓ UAT gate passed." "✗ UAT gate failed."
    exit $FAILED
  fi
  start=$SECONDS
  log ""; log "━━ [uat] node packages/factory/dist/src/cli.js uat --manifest=uat/manifest.json"
  if run_step_cmd node packages/factory/dist/src/cli.js uat --manifest=uat/manifest.json; then
    record_result "PASS" "uat:manifest" "$((SECONDS - start))s"
  else
    record_result "FAIL" "uat:manifest" "$((SECONDS - start))s"; FAILED=1
  fi
  emit_summary "✓ UAT gate passed." "✗ UAT gate failed."
  exit $FAILED
fi

if [[ "$GATE" == "contract" ]]; then
  echo "Gate: contract (OpenAPI 3.1 sync + oasdiff breaking-change check)"
  RESULTS=(); FAILED=0

  if [[ ! -f "scripts/api-contract.sh" ]]; then
    echo "✗ [contract:sync] scripts/api-contract.sh not found"
    RESULTS+=("FAIL  contract:sync  (script missing)"); FAILED=1
  else
    start=$SECONDS
    echo; echo "━━ [contract] /bin/bash scripts/api-contract.sh check"
    if /bin/bash scripts/api-contract.sh check; then
      RESULTS+=("PASS  contract:sync-check  ($((SECONDS - start))s)")
    else
      RESULTS+=("FAIL  contract:sync-check  ($((SECONDS - start))s)"); FAILED=1
    fi

    start=$SECONDS
    echo; echo "━━ [contract] /bin/bash scripts/api-contract.sh breaking"
    if /bin/bash scripts/api-contract.sh breaking; then
      RESULTS+=("PASS  contract:oasdiff-breaking  ($((SECONDS - start))s)")
    else
      RESULTS+=("FAIL  contract:oasdiff-breaking  ($((SECONDS - start))s)"); FAILED=1
    fi
  fi

  echo; echo "══════════ Summary ══════════"
  printf '%s\n' "${RESULTS[@]}"
  [[ $FAILED -eq 0 ]] && echo "✓ Contract gate passed." || echo "✗ Contract gate failed."
  exit $FAILED
fi

if [[ "$GATE" == "all" ]]; then GATES=(quality build test); else GATES=("$GATE"); fi

# --- run ---------------------------------------------------------------------
log "Stacks: ${SELECTED[*]}  |  Gates: ${GATES[*]}"

for s in "${SELECTED[@]}"; do
  if ! reason="$(stack_prereq "$s")"; then
    if [[ "${CHECK_STRICT:-0}" == "1" ]]; then
      log "✗ [$s] $reason (CHECK_STRICT=1)"; record_result "FAIL" "$s" "$reason"; FAILED=1
    else
      log "⚠ [$s] skipped: $reason"; record_result "SKIP" "$s" "$reason"
    fi
    continue
  fi
  dir="$(stack_dir "$s")"
  if ! ( cd "$dir" && run_step_cmd stack_install "$s" ); then
    record_result "FAIL" "$s" "dependency install"; FAILED=1; continue
  fi
  for g in "${GATES[@]}"; do
    cmd="$(stack_cmd "$s" "$g" || true)"
    if [[ -z "$cmd" ]]; then
      log "⚠ [$s] gate:$g skipped: no $g command configured"
      record_result "SKIP" "$s:$g" "no command configured"
      continue
    fi
    log ""; log "━━ [$s] gate:$g → (cd $dir) $cmd"
    start=$SECONDS
    if ( cd "$dir" && run_step_cmd bash -c "$cmd" ); then
      record_result "PASS" "$s:$g" "$((SECONDS - start))s"
    else
      record_result "FAIL" "$s:$g" "$((SECONDS - start))s"; FAILED=1
      break   # later gates depend on earlier ones
    fi
  done
done

emit_summary "✓ All selected checks passed." "✗ Some checks failed."
exit $FAILED
