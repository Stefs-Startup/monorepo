# Verification rules for agents

Background: [`docs/verification/`](../docs/verification/README.md). Current state of checks:
[`docs/verification/current-state.md`](../docs/verification/current-state.md).

## Core rule

Humans own intent. You own implementation. Your job is to make human-owned specs and
acceptance tests pass without changing them.

## Tests

1. **Write tests from intended behavior, not from the code.** Base expected values on the
   spec, issue, docstring or the user's request. Never copy the current output of the code
   into an assertion.
2. **If code and intent disagree, the code is wrong.** Fix the code, or report the conflict.
   Do not write a test that locks in the current behavior.
3. **Do not edit `acceptance/` or `specs/`** (once they exist) unless the user explicitly asks
   in this conversation. If an acceptance test looks wrong, stop and say so.
4. **Never skip, disable, weaken or delete a test to get a green run.**
5. **A new test must be able to fail.** Check that it fails against the broken behavior, or
   would fail if the line it covers were changed.

## Checks and builds

6. **Do not hide failures.** No `|| true`, `|| echo`, `continue-on-error`, or catch-and-ignore
   around build, lint, test or scan steps.
7. **Before finishing, run the checks that exist for what you touched** and report the real
   result, including failures:
   - `backends/web-api`: `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm build`.
   - `packages/shared`: `./gradlew :packages:shared:check`.
   If a check cannot run here (for example iOS targets on Linux), say so.
8. **Do not suppress scanner or linter findings** (inline disables, baseline edits, rule
   removals) without stating why in the change and in your reply.

## Boundaries between services

9. **Changes to an interface between `apps/`, `backends/` and `packages/` need a contract.**
   Once `packages/contracts` exists, change the contract first and regenerate types; do not
   hand-edit generated types.
10. **Respect module boundaries.** `apps/` must not import from `backends/`. Kotlin
    `commonMain` must not use platform-specific APIs.

## Limits to state plainly

Passing checks show the code matches the tests and rules. They do not show the feature is
the right one. When a change rests on a product or business assumption you could not verify,
say so in your reply.
