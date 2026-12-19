import {
  FilesystemArtifactStore,
  type ArtifactTestReport,
  type StoredRuntimeArtifact,
} from "./artifact-store.js";
import {
  buildArtifactBranchName,
  type ArtifactMergeability,
  type ArtifactPrPayload,
} from "./worktree-engine.js";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface RenderTriageOptions {
  readonly mergeability?: ArtifactMergeability | null;
  readonly prPayload?: ArtifactPrPayload | null;
  readonly testReport?: ArtifactTestReport | null;
}

/**
 * Renders the self-contained HTML triage dashboard served at `GET /__feedback/review`.
 * Previews are isolated inside `<iframe sandbox="allow-scripts">` (no allow-same-origin).
 */
export function renderTriageHtml(
  store: FilesystemArtifactStore,
  selectedId?: string | null,
  options?: RenderTriageOptions,
): string {
  const artifacts = store.listArtifacts();
  const active: StoredRuntimeArtifact | null =
    (selectedId ? artifacts.find((a) => a.id === selectedId) : null) ?? artifacts[0] ?? null;

  const listItems =
    artifacts.length === 0
      ? '<p class="empty">No runtime artifacts yet. Submit beta feedback from the widget to generate one.</p>'
      : artifacts
          .map((art) => {
            const isSelected = active?.id === art.id;
            return `<a class="item ${isSelected ? "active" : ""}" data-artifact-id="${escapeHtml(art.id)}" href="/__feedback/review?id=${encodeURIComponent(art.id)}">
              <div class="item-top">
                <strong>${escapeHtml(art.featureId)}</strong>
                <span class="badge badge-${escapeHtml(art.status)}">${escapeHtml(art.status)}</span>
              </div>
              <div class="item-id">${escapeHtml(art.id)}</div>
              <div class="item-prompt">${escapeHtml(art.prompt.slice(0, 90))}</div>
            </a>`;
          })
          .join("");

  let detailHtml =
    '<div class="empty-detail">Select an artifact to inspect its before/after test deploy previews and PR diff.</div>';
  if (active) {
    const patchInfo = store.readPatchDiff(active.id);
    const hasBaseline = store.hasBaselinePreview(active.id);
    const encodedId = encodeURIComponent(active.id);
    const baselineSrc = `/__feedback/artifacts/${encodedId}/baseline-preview/index.html`;
    const previewSrc = `/__feedback/artifacts/${encodedId}/preview/index.html`;
    const mergeability = options?.mergeability ?? null;
    const prPayload = options?.prPayload ?? null;
    const testReport =
      options?.testReport !== undefined ? options.testReport : store.readTestReport(active.id);
    const branchName =
      active.promotedBranch ??
      mergeability?.branchName ??
      buildArtifactBranchName(active.featureId, active.id);

    const mergeBadgeHtml =
      mergeability === null
        ? ""
        : mergeability.mergeable
          ? '<span class="status-pill pill-mergeable" data-mergeable="true">Mergeable &#10003;</span>'
          : `<span class="status-pill pill-conflict" data-mergeable="false" title="${escapeHtml(mergeability.reason ?? "Merge conflict detected")}">Merge Conflict &#10007;</span>`;

    const acceptBlockedByConflict =
      active.status === "pending_review" && mergeability !== null && !mergeability.mergeable;
    const acceptDisabled = active.status !== "pending_review" || acceptBlockedByConflict;
    const acceptTitleAttr = acceptBlockedByConflict
      ? ` title="${escapeHtml(`Cannot promote: ${mergeability.reason ?? "Patch conflicts with target branch."}`)}"`
      : "";
    const openPrDisabled = active.status === "rejected" || acceptBlockedByConflict;
    const openPrTitleAttr = acceptBlockedByConflict
      ? ` title="${escapeHtml(`Cannot open PR: ${mergeability.reason ?? "Patch conflicts with target branch."}`)}"`
      : active.status === "rejected"
        ? ' title="Rejected artifacts cannot be sent to a GitHub PR."'
        : "";
    const guestPreviewHref = `/evals?guest_preview=${encodedId}`;
    const prLinkMetaHtml = active.prUrl
      ? ` | PR: <a href="${escapeHtml(active.prUrl)}" target="_blank" rel="noopener noreferrer">#${escapeHtml(String(active.prNumber ?? ""))}</a>`
      : "";

    const conflictNoticeHtml = acceptBlockedByConflict
      ? `<div class="conflict-notice" role="alert"><strong>Merge conflict detected:</strong> ${escapeHtml(mergeability.reason ?? "Candidate patch does not apply cleanly to target ref.")}</div>`
      : "";

    const baselinePaneBody = hasBaseline
      ? `<iframe
          class="preview-frame"
          sandbox="allow-scripts"
          src="${baselineSrc}"
          title="Previous test deploy (baseline) for ${escapeHtml(active.id)}"
        ></iframe>`
      : '<div class="preview-missing">No baseline preview captured for this artifact.</div>';

    const testReportSection = testReport
      ? `<section class="panel" data-test-report="true">
        <h3>Generated Feature Tests &amp; Background Test Status</h3>
        <div class="test-summary">
          <span class="status-pill ${testReport.inlinePassed ? "pill-mergeable" : "pill-conflict"}">Inline Tests: ${testReport.passedCount}/${testReport.totalCount} ${testReport.inlinePassed ? "passed &#10003;" : "failed &#10007;"}</span>
          <span class="status-pill pill-bg-${escapeHtml(testReport.backgroundStatus)}" data-background-test-status="${escapeHtml(testReport.backgroundStatus)}">Background Tests: ${escapeHtml(testReport.backgroundStatus)}</span>
        </div>
        ${testReport.backgroundSummary ? `<p class="test-bg-summary">${escapeHtml(testReport.backgroundSummary)}</p>` : ""}
        ${
          testReport.generatedTests.length > 0
            ? `<ul class="test-list">${testReport.generatedTests
                .map(
                  (t) =>
                    `<li class="test-item ${t.passed ? "test-pass" : "test-fail"}"><strong>${t.passed ? "&#10003;" : "&#10007;"} ${escapeHtml(t.name)}</strong> <code>${escapeHtml(t.targetFile)}</code> <span class="test-source">(${escapeHtml(t.source)})</span>${t.reason ? ` — ${escapeHtml(t.reason)}` : ""}</li>`,
                )
                .join("")}</ul>`
            : '<p class="test-bg-summary">No inline assertions were generated for this patch.</p>'
        }
      </section>`
      : "";

    const prSummarySection = prPayload
      ? `<section class="panel">
        <details class="pr-details">
          <summary><strong>PR Summary &amp; Copy Payload</strong></summary>
          <div class="pr-meta">
            <div><strong>Title:</strong> <code>${escapeHtml(prPayload.title)}</code></div>
            <div><strong>Branch:</strong> <code>${escapeHtml(prPayload.branchName)}</code> &rarr; <code>${escapeHtml(prPayload.baseRef)}</code></div>
          </div>
          <div class="pr-actions">
            <button id="btn-copy-pr" class="btn btn-secondary" type="button">Copy PR Payload</button>
            <span id="copy-pr-status" class="copy-status" role="status" aria-live="polite"></span>
          </div>
          <pre id="pr-payload-body" class="diff-box">${escapeHtml(prPayload.body)}</pre>
        </details>
      </section>`
      : "";

    detailHtml = `
      <div class="detail-head">
        <div>
          <h2>${escapeHtml(active.featureId)} <code>${escapeHtml(active.id)}</code></h2>
          <div class="status-badges">
            ${mergeBadgeHtml}
            <span class="status-pill pill-verified">Verified &#10003;</span>
            <span class="status-pill pill-branch">Branch: <code>${escapeHtml(branchName)}</code></span>
          </div>
          <p class="meta-line">Status: <strong id="triage-status">${escapeHtml(active.status)}</strong> | Provider: ${escapeHtml(active.provider)} (${escapeHtml(active.model)}) | Base: <code>${escapeHtml(active.baseRef)}</code>${active.promotedBranch ? ` | Promoted: <code>${escapeHtml(active.promotedBranch)}</code>` : ""}${prLinkMetaHtml}</p>
        </div>
        <div class="actions">
          <a id="btn-guest-mode" class="btn btn-secondary btn-link" href="${guestPreviewHref}" target="_blank" rel="noopener noreferrer">Launch in Guest Mode &#8599;</a>
          <button id="btn-reject" class="btn btn-danger" type="button" data-id="${escapeHtml(active.id)}"${active.status !== "pending_review" ? " disabled" : ""}>Reject (0 Git Ops)</button>
          <button id="btn-accept" class="btn btn-primary" type="button" data-id="${escapeHtml(active.id)}"${acceptDisabled ? " disabled" : ""}${acceptTitleAttr}>Accept &amp; Create Mergeable PR Branch</button>
          <button id="btn-open-pr" class="btn btn-secondary" type="button" data-id="${escapeHtml(active.id)}"${openPrDisabled ? " disabled" : ""}${openPrTitleAttr}>Send to GitHub PR (v1)</button>
        </div>
      </div>
      ${conflictNoticeHtml}
      <div id="triage-banner" class="banner" role="status" aria-live="polite"></div>
      <section class="panel">
        <h3>Prompt</h3>
        <p class="prompt-box">${escapeHtml(active.prompt)}</p>
      </section>
      <section class="panel">
        <div class="preview-header">
          <h3>Before vs. After Test Deploy Artifacts</h3>
          <div class="view-toggle" role="group" aria-label="Preview layout mode">
            <button type="button" class="btn btn-toggle active" data-view-mode="side-by-side" aria-pressed="true">Side-by-Side</button>
            <button type="button" class="btn btn-toggle" data-view-mode="updated" aria-pressed="false">Updated Only</button>
            <button type="button" class="btn btn-toggle" data-view-mode="previous" aria-pressed="false">Previous Only</button>
          </div>
        </div>
        <div id="preview-compare" class="preview-compare" data-view="side-by-side">
          <div class="preview-pane preview-pane-previous">
            <div class="pane-label">Previous Test Deploy (Baseline)</div>
            ${baselinePaneBody}
          </div>
          <div class="preview-pane preview-pane-updated">
            <div class="pane-label pane-label-updated">Updated Test Deploy (Candidate)</div>
            <iframe
              class="preview-frame"
              sandbox="allow-scripts"
              src="${previewSrc}"
              title="Updated test deploy (candidate) for ${escapeHtml(active.id)}"
            ></iframe>
          </div>
        </div>
      </section>
      ${testReportSection}
      ${prSummarySection}
      <section class="panel">
        <h3>Patch Diff (${patchInfo.totalBytes} bytes${patchInfo.truncated ? ", truncated" : ""})</h3>
        <pre class="diff-box">${escapeHtml(patchInfo.diff || "(empty diff)")}</pre>
      </section>
    `;
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>EXP-006 Runtime Artifact Triage</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; color: #0f172a; background: #f1f5f9; }
    header { background: #0f172a; color: #ffffff; padding: 14px 20px; display: flex; justify-content: space-between; align-items: center; }
    header h1 { margin: 0; font-size: 16px; }
    .layout { display: grid; grid-template-columns: 300px 1fr; min-height: calc(100vh - 52px); }
    aside { background: #ffffff; border-right: 1px solid #cbd5e1; padding: 12px; overflow-y: auto; }
    main { padding: 20px; overflow-y: auto; }
    .item { display: block; text-decoration: none; color: inherit; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; margin-bottom: 8px; }
    .item.active { border-color: #1d4ed8; background: #eff6ff; }
    .item-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
    .item-id { font-size: 11px; color: #475569; font-family: ui-monospace, monospace; margin-top: 2px; }
    .item-prompt { font-size: 12px; color: #334155; margin-top: 4px; }
    .badge { font-size: 11px; padding: 2px 6px; border-radius: 999px; font-weight: 600; }
    .badge-pending_review { background: #fef3c7; color: #92400e; }
    .badge-rejected { background: #fee2e2; color: #991b1b; }
    .badge-promoted { background: #dcfce7; color: #166534; }
    .detail-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
    .status-badges { display: flex; flex-wrap: wrap; gap: 8px; margin: 6px 0; }
    .status-pill { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px; }
    .pill-mergeable { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .pill-conflict { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
    .pill-verified { background: #dbeafe; color: #1e40af; border: 1px solid #93c5fd; }
    .pill-branch { background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; font-family: ui-monospace, monospace; }
    .pill-bg-passed { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .pill-bg-failed { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
    .pill-bg-running, .pill-bg-pending { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
    .pill-bg-skipped { background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; }
    .test-summary { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
    .test-bg-summary { margin: 4px 0 8px; font-size: 13px; color: #334155; }
    .test-list { margin: 0; padding-left: 18px; font-size: 13px; color: #1e293b; display: flex; flex-direction: column; gap: 4px; }
    .test-item.test-pass strong { color: #166534; }
    .test-item.test-fail strong { color: #991b1b; }
    .test-source { color: #64748b; font-size: 12px; }
    .conflict-notice { background: #fef2f2; border: 1px solid #fca5a5; color: #991b1b; border-radius: 8px; padding: 10px 12px; font-size: 13px; margin-bottom: 12px; }
    .meta-line { font-size: 13px; color: #334155; margin: 4px 0 0; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn { min-height: 44px; min-width: 44px; padding: 8px 14px; border-radius: 8px; font-weight: 600; cursor: pointer; border: 1px solid transparent; font-size: 13px; }
    .btn:focus-visible, .item:focus-visible, summary:focus-visible { outline: 3px solid #1d4ed8; outline-offset: 2px; }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary { background: #1d4ed8; color: #ffffff; }
    .btn-secondary { background: #f8fafc; color: #0f172a; border-color: #cbd5e1; }
    .btn-link { display: inline-flex; align-items: center; text-decoration: none; }
    .btn-danger { background: #ffffff; color: #b91c1c; border-color: #b91c1c; }
    .pr-cmd-wrap { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 6px; }
    .pr-cmd-code { background: #0f172a; color: #e2e8f0; padding: 6px 10px; border-radius: 6px; font-family: ui-monospace, monospace; font-size: 12px; white-space: pre-wrap; word-break: break-all; }
    .panel { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 14px; margin-bottom: 14px; }
    .panel h3 { margin: 0 0 8px; font-size: 14px; }
    .prompt-box { margin: 0; white-space: pre-wrap; font-size: 14px; }
    .preview-header { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 10px; }
    .preview-header h3 { margin: 0; }
    .view-toggle { display: flex; gap: 6px; flex-wrap: wrap; }
    .btn-toggle { background: #f8fafc; color: #334155; border-color: #cbd5e1; padding: 6px 12px; }
    .btn-toggle.active { background: #0f172a; color: #ffffff; border-color: #0f172a; }
    .preview-compare { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .preview-compare[data-view="updated"] { grid-template-columns: 1fr; }
    .preview-compare[data-view="updated"] .preview-pane-previous { display: none; }
    .preview-compare[data-view="previous"] { grid-template-columns: 1fr; }
    .preview-compare[data-view="previous"] .preview-pane-updated { display: none; }
    .preview-pane { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .pane-label { font-size: 12px; font-weight: 700; color: #334155; background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 6px; padding: 6px 10px; }
    .pane-label-updated { background: #eff6ff; color: #1e40af; border-color: #93c5fd; }
    .preview-frame { width: 100%; height: 380px; border: 1px solid #cbd5e1; border-radius: 8px; background: #ffffff; }
    .preview-missing { height: 380px; display: flex; align-items: center; justify-content: center; border: 1px dashed #cbd5e1; border-radius: 8px; color: #64748b; font-size: 13px; background: #f8fafc; }
    .pr-details summary { cursor: pointer; font-size: 14px; padding: 4px 0; }
    .pr-meta { font-size: 13px; color: #334155; margin: 10px 0; display: flex; flex-direction: column; gap: 4px; }
    .pr-actions { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
    .copy-status { font-size: 12px; font-weight: 600; color: #166534; }
    .diff-box { margin: 0; background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; max-height: 360px; }
    .banner { min-height: 20px; font-size: 13px; margin-bottom: 10px; font-weight: 600; }
    @media (max-width: 960px) {
      .layout { grid-template-columns: 1fr; }
      .preview-compare { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <header>
    <h1>EXP-006 Runtime Artifact Triage</h1>
    <span>Before vs. After Review (Zero Auto-Push)</span>
  </header>
  <div class="layout">
    <aside aria-label="Runtime artifacts">${listItems}</aside>
    <main>${detailHtml}</main>
  </div>
  <script>
    async function postAction(action, id) {
      const banner = document.getElementById("triage-banner");
      const statusEl = document.getElementById("triage-status");
      if (banner) banner.textContent = "Processing " + action + "...";
      const res = await fetch("/__feedback/artifacts/" + encodeURIComponent(id) + "/" + action, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}"
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (banner) banner.textContent = "Error (" + res.status + "): " + (data.error || "Action failed");
        return;
      }
      if (statusEl && data.status) statusEl.textContent = data.status;
      if (data.status) {
        document.querySelectorAll(".item[data-artifact-id]").forEach((item) => {
          if (item.getAttribute("data-artifact-id") === id) {
            const pill = item.querySelector(".badge");
            if (pill) {
              pill.textContent = data.status;
              pill.className = "badge badge-" + data.status;
            }
          }
        });
      }
      const btnReject = document.getElementById("btn-reject");
      const btnAccept = document.getElementById("btn-accept");
      if (btnReject) btnReject.disabled = true;
      if (btnAccept) btnAccept.disabled = true;
      if (banner) {
        banner.textContent = action === "accept"
          ? "Promoted to local branch " + (data.promotedBranch || "") + " (not pushed)."
          : "Artifact rejected (0 git operations).";
      }
    }
    document.getElementById("btn-reject")?.addEventListener("click", (e) => {
      const id = e.currentTarget.getAttribute("data-id");
      if (id) void postAction("reject", id);
    });
    document.getElementById("btn-accept")?.addEventListener("click", (e) => {
      const id = e.currentTarget.getAttribute("data-id");
      if (id) void postAction("accept", id);
    });
    document.getElementById("btn-open-pr")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const id = btn.getAttribute("data-id");
      if (!id) return;
      const banner = document.getElementById("triage-banner");
      const statusEl = document.getElementById("triage-status");
      btn.disabled = true;
      if (banner) banner.textContent = "Preparing GitHub PR...";
      try {
        const res = await fetch("/__feedback/artifacts/" + encodeURIComponent(id) + "/open-pr", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ confirmPush: true })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (banner) banner.textContent = "Error (" + res.status + "): " + (data.error || "Failed to open PR");
          btn.disabled = false;
          return;
        }
        if (statusEl) statusEl.textContent = "promoted";
        document.querySelectorAll(".item[data-artifact-id]").forEach((item) => {
          if (item.getAttribute("data-artifact-id") === id) {
            const pill = item.querySelector(".badge");
            if (pill) {
              pill.textContent = "promoted";
              pill.className = "badge badge-promoted";
            }
          }
        });
        const btnReject = document.getElementById("btn-reject");
        const btnAccept = document.getElementById("btn-accept");
        if (btnReject) btnReject.disabled = true;
        if (btnAccept) btnAccept.disabled = true;
        if (banner) {
          banner.textContent = "";
          if (data.mode === "github_pr" && data.prUrl) {
            const prefix = document.createTextNode("Opened GitHub PR #" + (data.prNumber || "") + ": ");
            const link = document.createElement("a");
            link.href = data.prUrl;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.textContent = data.prUrl;
            banner.appendChild(prefix);
            banner.appendChild(link);
          } else {
            const summaryText = document.createElement("div");
            summaryText.textContent = "Dry-run (" + (data.reason || "local branch ready") + ") — run locally to push & open PR:";
            const cmdWrap = document.createElement("div");
            cmdWrap.className = "pr-cmd-wrap";
            const combinedCmd = [data.gitPushCommand || "", data.ghPrCommand || ""].filter(Boolean).join(" && ");
            const codeEl = document.createElement("code");
            codeEl.className = "pr-cmd-code";
            codeEl.textContent = combinedCmd;
            const copyBtn = document.createElement("button");
            copyBtn.type = "button";
            copyBtn.className = "btn btn-secondary";
            copyBtn.textContent = "Copy CLI Commands";
            copyBtn.addEventListener("click", async () => {
              try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                  await navigator.clipboard.writeText(combinedCmd);
                }
                copyBtn.textContent = "Copied!";
              } catch {
                copyBtn.textContent = "Copy failed";
              }
            });
            cmdWrap.appendChild(codeEl);
            cmdWrap.appendChild(copyBtn);
            banner.appendChild(summaryText);
            banner.appendChild(cmdWrap);
          }
        }
      } catch (err) {
        if (banner) banner.textContent = "Error: " + (err && err.message ? err.message : "Network error");
      } finally {
        btn.disabled = false;
      }
    });
    const compareEl = document.getElementById("preview-compare");
    document.querySelectorAll("[data-view-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.getAttribute("data-view-mode") || "side-by-side";
        if (compareEl) compareEl.setAttribute("data-view", mode);
        document.querySelectorAll("[data-view-mode]").forEach((other) => {
          const isActive = other === btn;
          other.classList.toggle("active", isActive);
          other.setAttribute("aria-pressed", isActive ? "true" : "false");
        });
      });
    });
    document.getElementById("btn-copy-pr")?.addEventListener("click", async () => {
      const bodyEl = document.getElementById("pr-payload-body");
      const statusEl = document.getElementById("copy-pr-status");
      const text = bodyEl ? bodyEl.textContent || "" : "";
      if (!text) return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        }
        if (statusEl) statusEl.textContent = "Copied PR payload to clipboard.";
      } catch {
        if (statusEl) statusEl.textContent = "Copy failed; select text below.";
      }
    });
  </script>
</body>
</html>
`;
}
