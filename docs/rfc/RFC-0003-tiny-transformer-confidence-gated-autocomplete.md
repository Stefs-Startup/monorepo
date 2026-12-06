# RFC-0003: Tiny Transformer & Confidence-Gated Inline Autocomplete

**Status:** Proposed  
**Date:** 2026-12-05  
**Deciders:** Company of One  
**Reference Implementation:** [`apps/exp-autocomplete-mesh/`](../../apps/exp-autocomplete-mesh/README.md) (EXP-005)

---

## Context

General-purpose 0.5B–1B chat/instruct models waste parameter capacity on encyclopedic trivia and chat formatting, causing two failure modes in inline end-of-sentence autocomplete:
1. **Hallucination & Boilerplate**: Without per-token confidence gating, small instruct models emit noisy guesses (`2018 model...`, `____`) whenever uncertain instead of staying silent.
2. **BPE Trailing-Space Artifacts**: Passing trailing whitespace (`"hearing "`) into raw BPE tokenizers forces a standalone space token that biases continuation toward list indices or numbers (`"10 more..."`) rather than natural space-prefixed words (`" from"`).

This RFC establishes the research-backed architecture for tiny transformer inline autocomplete across the monorepo.

---

## Decision

All inline text-completion engines in this monorepo MUST implement the following four mechanisms, plus the Phase 2 amplifier roadmap:

### 1. Tiny Dedicated Continuation Transformer (`<= 150M` Parameters)
- Prefer compact causal continuation transformers (e.g., **`SmolLM2-135M`** at 270 MB Q8_0 / ~80 MB Q4) over 0.5B–1B instruct/chat models.
- Keep inference hot in Apple Silicon unified memory (`keep_alive: "30m"`) so warm sentence-ending predictions complete in **25–120 ms** within `< 300 MB` RAM.

### 2. Gmail Smart Compose Length-Normalized Logprob Confidence Gating
*(Chen et al., Google AI — "Gmail Smart Compose: Real-Time Assisted Writing")*
- Request per-token `logprobs` during decoding and enforce **early abstention** (`""`) whenever the model is uncertain:
  - **First-token floor**: Reject immediately if the first emitted token has `logprob < -1.75` ($p < 0.174$).
  - **Per-token floor**: Truncate before any token with `logprob < -3.0` ($p < 0.05$) to prevent hallucinated tails.
  - **Length-normalized sequence floor**: Compute $\bar{\ell} = \frac{1}{k}\sum_{i=1}^k \log p(t_i \mid t_{<i})$; reject if $\bar{\ell} < -1.35$ ($\exp(\bar{\ell}) < 0.26$).
- Never fall back to static boilerplate when the transformer intentionally abstains due to low confidence.

### 3. BPE Trailing-Space Normalization & Sentence-Boundary Cut
- Strip trailing `' '` / `'\t'` before BPE tokenization (`prepareBPEPrompt`) while recording `hadTrailingSpace`.
- When `hadTrailingSpace` is true, require the first generated token to begin with whitespace (a clean word boundary) and strip the leading space before display.
- Truncate cleanly at the end of the current sentence (`.`, `!`, `?` followed by space or EOS) and cap at `<= 72` characters.

### 4. Personal Dynamic Cache & Copy-Mechanism Interpolation
*(Grave et al. Neural Cache + Smart Compose $P_{\text{final}} = \alpha P_{\text{personal}} + (1 - \alpha) P_{\text{global}}$)*
- Serve `< 1 ms` high-precision personal matches **before** invoking the transformer:
  - Local `0600` `profile.json` form-field autofill (`MatchFieldAndActivityCompletion`)
  - Volatile `< 4 KB` `ActivityContextRing` copy entities (ticket IDs, URLs, `@handles`)
  - Accepted WAL phrases (`Weight >= 2.4` via `ScorePersonalCompletion`)

---

## Phase 2 Performance Amplifiers (Roadmap)
1. **Direct Embedded Runtime (`mlx-swift` / `libllama`)**: Replace HTTP loopback to Ollama with in-process KV-cache slot reuse (`cache_prompt: true`), cutting per-keystroke Time-to-First-Token to **~10–25 ms**.
2. **Multi-Token Prediction (MTP) / Medusa Heads**: Draft 4–6 sentence-ending tokens per forward pass (2–3× speedup on M-series Silicon).
3. **Lightweight Personal LoRA (`~1–2 MB`)**: Periodic QLoRA fine-tuning over `deltas.wal.jsonl` on a 135M backbone, synced over `tsnet`.

---

## Rationale

| Alternative | Why Rejected |
| :--- | :--- |
| 0.5B–1B instruct LLM without logprob gating | Emits chat/code artifacts and hallucinates when uncertain; slower TTFT. |
| Raw prefix with trailing space in BPE | Tokenizes standalone space, biasing output toward numbers and list indices. |
| Static n-gram / prefix table alone | Cannot generalize novel English sentence endings across apps. |

---

## Consequences
- Every autocomplete release must pass pure unit tests in [`confidence_test.go`](../../apps/exp-autocomplete-mesh/daemon/internal/core/confidence_test.go) verifying abstention on low-confidence tokens and clean BPE word-boundary handling.
- Latency budgets and abstention precision are tracked via [`verify-acceptance.sh`](../../apps/exp-autocomplete-mesh/scripts/verify-acceptance.sh) and [`STE-68`](https://linear.app/stefswork/issue/STE-68/exp-005-sovereign-cross-platform-autocomplete-mesh-macos-mlp).
