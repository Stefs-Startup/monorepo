# Agent knowledge base

Instructions for coding agents working in this repo. Keep each file short and imperative.
The reasoning behind these rules is in [`docs/`](../docs/README.md); read it when a rule is
unclear, but follow the rule as written here.

## Files

- [verification.md](verification.md): rules for tests, checks and verification. **Read before
  writing or changing code or tests.**

## Repo map

- `apps/frontend`: Expo / React Native app.
- `backends/web-api`: Next.js app. Read its own `AGENTS.md` first; its Next.js version
  differs from what you may know.
- `packages/shared`: Kotlin Multiplatform shared logic (Android + iOS).

## Keeping this folder current

If you add or change a check, rule or folder convention, update the matching page under
`docs/` and the matching rule here in the same change.
