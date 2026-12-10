# ADR-MEM-005: YC & Linear-Method Startup Operating Model Across GitHub, Linear & Drive

- **Status**: Accepted (2026-12-06)
- **Context**: Early Drive updates (`CEO Executive Update — 2026-12-06`) used upward corporate-memo framing (*"To: Stefan (CEO)"*, *"29 Story Points"*, static copied Linear ticket tables that immediately drifted behind `exp-006` commits `de586a8..81ff4c3`), while `Pocket Chef` accumulated ~1.3 MB of upfront waterfall specs before shipping.
- **Decision**:
  1. **Strict Source-of-Truth Separation (Zero Duplication)**:
     - **GitHub Monorepo**: Code, local setup/OAuth (`apps/*/README.md`), per-app `AGENTS.md`, ADRs (`docs/adr/`, `.agents/memory/decisions/`), and cycle retros (`docs/experiments/iteration-log/`).
     - **Linear (`STE`)**: Project overviews, 1–2 week milestones, and plain-language issues — **no story points**, no user-story templates, and no copied ticket tables in Drive.
     - **Google Drive (`Startup & Projects/`)**: Peer-to-peer builder docs only — `00 — Weekly Company Pulse.md`, **2 living docs per active project** (`01 — Brief & Launch Checklist.md` + `02 — Weekly Log & User Signal.md`), and 1-page post-mortems for parked projects (`99 — Parked & Archived/`).
  2. **YC Weekly Progress Ritual**: Track **1 Primary KPI** per active project and append one `<150`-word weekly update (`Primary KPI + WoW Δ`, `Shipped`, `Raw User/Dogfood Signal`, `Next 3`, `Ship/Hold/Kill` call).
  3. **Ban Upward CEO-Memo Theater**: Write all project docs for builders sitting in the same trenches.
- **Consequences**: Eliminates spec-to-code drift across GitHub, Linear, and Drive while preserving lightweight KPI and user-signal tracking.
- **Evidence**:
  - External primary sources: Paul Graham [*Startups in 13 Sentences*](https://paulgraham.com/13sentences.html) & [*Do Things that Don't Scale*](https://paulgraham.com/ds.html); Y Combinator Library (Michael Seibel [*How to Plan an MVP*](https://www.ycombinator.com/library/), Adora Cheung [*How to Set KPIs and Goals*](https://www.ycombinator.com/library/)); [Linear Method](https://linear.app/method).
  - Internal Drive hub: [Startup & Projects](https://drive.google.com/drive/folders/1rtLZl4oLo1ZFXghF2oZjvfMefo0oz0r2) & [01 — Builder Learnings & Startup Operating Playbook](https://docs.google.com/document/d/1mJHYidJ4uk66iaUG9E5mDV1YttTHkxWVdMY7tBBE8EA).
