# Verification

## The principle

Automated checks can establish **correctness of implementation**: the code compiles, passes
security rules, and satisfies tests it was not allowed to change.

They cannot establish **correctness of intent**: whether a feature should exist, and whether
it fits the wider system. That stays a human decision, recorded in specs and acceptance tests
that people own.

So the rule of thumb for this repo:

> Humans own intent (specs and acceptance tests). Agents own implementation and must make
> the locked tests pass without editing them.

## Two failure modes we design against

1. **The left-side trap (intent vs. structure).** Spec-driven tools such as GitHub Spec-Kit,
   OpenSpec, BMAD and AI-SDLC make an agent get a structured spec approved before writing
   code. That is a workflow guardrail, not a verifier. If the spec has a wrong business
   assumption, every later check passes green while the wrong thing ships.
2. **Circular tests.** When the same agent writes the code and its tests, the tests tend to
   assert whatever the code does, bugs included. For tests to verify anything, acceptance
   tests must be derived from the spec and locked where the coding agent cannot edit them.

A third, smaller one: **service boundaries.** Single-repo scanners and unit tests do not catch
broken contracts between services. That needs explicit contracts and contract tests.

## Pages

- [Coverage map](coverage-map.md)
- [Current state](current-state.md)
- [Roadmap](roadmap.md)

The matching agent rules are in [`agents/verification.md`](../../agents/verification.md).
