# Product Guidelines — Company of One Monorepo (CMP)

## 1. Core Delivery Philosophy: Fast Iteration First, Harden Later

Products and features in CMP evolve in stages. Do not let premature polish or enterprise hardening slow down early validation:

- **Stage 1 — Early Iteration & Validation (Default for New Work):** Optimize for speed to working functionality. Focus on core domain logic, APIs, data flows, and end-to-end usability with minimal UI overhead.
- **Stage 2 — Stabilization & Production Hardening (Later Stage):** Layer in comprehensive accessibility audits (WCAG 2.2 AA), privacy/Zero-PII telemetry pipelines, visual polish, and strict operational hardening once a product or feature has proven its direction and is moving toward broader release.

## 2. UI & Design Philosophy

- **Functionality Over Styling:** During initial iteration, prioritize working behavior over visual polish. Bare-bones, unstyled, or minimally styled frontends (or CLI/API-first vertical slices) are preferred until the core workflow is validated.
- **Use Public Design Libraries:** When styling and layout become necessary, adopt established public design systems and component libraries rather than hand-crafting custom CSS frameworks or bespoke styling rules.
- **Keep Guidelines General:** Monorepo-wide guidelines stay product-agnostic and avoid carrying over app-specific styling preferences or past UI grievances; individual apps may keep their own local UX notes if and when needed.

## 3. Accessibility & Privacy (Staged Adoption)

- **Early Stage:** Keep fundamentals sensible (e.g., never hardcode secrets, use semantic HTML/native controls where free), without blocking prototypes on full contrast-matrix tests, Playwright/axe-core gates, or observability pipelines.
- **Later Stage (Pre-Release / Production Hardening):** When graduating an app toward public or sustained production use, introduce accessibility verification (WCAG 2.2 AA contrast, keyboard navigation, axe-core checks) and privacy/Zero-PII telemetry scrubbing (using `@cmp/utils` or stack equivalents).

## 4. Collaboration & Human Review via Linear

- **Epic Streams in Linear:** Organize product initiatives and multi-step work into **Epic Streams** in Linear (projects, milestones, or parent issues with clear scope and user outcomes).
- **Asynchronous Human Review Checkpoints:** Use Linear Epic Streams as the primary control plane for human review—allowing the maintainer to inspect direction, reprioritize, pivot, or green-light the next phase before committing deeper engineering effort.
- **Transparent Handoffs:** Flag external dependencies, cloud console steps, or directional trade-offs directly in the relevant Linear stream so decisions remain visible and trackable.

## 5. Documentation Voice & Editorial Style

Documentation serves both the **human maintainer** returning later and **AI agents** executing tasks:

- **Precise & Lean:** Reference exact paths and commands; avoid duplicating code structure that can be read directly.
- **Contextual:** Capture *why* major decisions were made (via append-only ADRs in `docs/adr/` once settled) rather than narrating every prototype detail.
- **Direct & Candid:** Clear, concise prose with zero fluff or vanity copy.
