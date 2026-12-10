import type { RuntimeArtifact } from "@cmp/exp-feedback-core";
import { FilesystemArtifactStore } from "./artifact-store.js";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Renders the self-contained HTML triage dashboard served at `GET /__feedback/review`.
 * Preview is isolated inside `<iframe sandbox="allow-scripts">` (no allow-same-origin).
 */
export function renderTriageHtml(
  store: FilesystemArtifactStore,
  selectedId?: string | null,
): string {
  const artifacts = store.listArtifacts();
  const active: RuntimeArtifact | null =
    (selectedId ? artifacts.find((a) => a.id === selectedId) : null) ?? artifacts[0] ?? null;

  const listItems =
    artifacts.length === 0
      ? '<p class="empty">No runtime artifacts yet. Submit beta feedback from the widget to generate one.</p>'
      : artifacts
          .map((art) => {
            const isSelected = active?.id === art.id;
            return `<a class="item ${isSelected ? "active" : ""}" href="/__feedback/review?id=${encodeURIComponent(art.id)}">
              <div class="item-top">
                <strong>${escapeHtml(art.featureId)}</strong>
                <span class="badge badge-${escapeHtml(art.status)}">${escapeHtml(art.status)}</span>
              </div>
              <div class="item-id">${escapeHtml(art.id)}</div>
              <div class="item-prompt">${escapeHtml(art.prompt.slice(0, 90))}</div>
            </a>`;
          })
          .join("");

  let detailHtml = '<div class="empty-detail">Select an artifact to inspect its sandboxed preview and diff.</div>';
  if (active) {
    const patchInfo = store.readPatchDiff(active.id);
    const previewSrc = `/__feedback/artifacts/${encodeURIComponent(active.id)}/preview/index.html`;
    detailHtml = `
      <div class="detail-head">
        <div>
          <h2>${escapeHtml(active.featureId)} <code>${escapeHtml(active.id)}</code></h2>
          <p class="meta-line">Status: <strong id="triage-status">${escapeHtml(active.status)}</strong> | Provider: ${escapeHtml(active.provider)} (${escapeHtml(active.model)}) | Base: <code>${escapeHtml(active.baseRef)}</code>${active.promotedBranch ? ` | Branch: <code>${escapeHtml(active.promotedBranch)}</code>` : ""}</p>
        </div>
        <div class="actions">
          <button id="btn-reject" class="btn btn-danger" type="button" data-id="${escapeHtml(active.id)}"${active.status !== "pending_review" ? " disabled" : ""}>Reject (No Git Op)</button>
          <button id="btn-accept" class="btn btn-primary" type="button" data-id="${escapeHtml(active.id)}"${active.status !== "pending_review" ? " disabled" : ""}>Accept &amp; Promote</button>
        </div>
      </div>
      <div id="triage-banner" class="banner" role="status" aria-live="polite"></div>
      <section class="panel">
        <h3>Prompt</h3>
        <p class="prompt-box">${escapeHtml(active.prompt)}</p>
      </section>
      <section class="panel">
        <h3>Sandboxed Live Preview</h3>
        <iframe
          class="preview-frame"
          sandbox="allow-scripts"
          src="${previewSrc}"
          title="Sandboxed live preview for ${escapeHtml(active.id)}"
        ></iframe>
      </section>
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
    .meta-line { font-size: 13px; color: #334155; margin: 4px 0 0; }
    .actions { display: flex; gap: 8px; }
    .btn { min-height: 44px; min-width: 44px; padding: 8px 14px; border-radius: 8px; font-weight: 600; cursor: pointer; border: 1px solid transparent; }
    .btn:focus-visible, .item:focus-visible { outline: 3px solid #1d4ed8; outline-offset: 2px; }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary { background: #1d4ed8; color: #ffffff; }
    .btn-danger { background: #ffffff; color: #b91c1c; border-color: #b91c1c; }
    .panel { background: #ffffff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 14px; margin-bottom: 14px; }
    .panel h3 { margin: 0 0 8px; font-size: 14px; }
    .prompt-box { margin: 0; white-space: pre-wrap; font-size: 14px; }
    .preview-frame { width: 100%; height: 340px; border: 1px solid #cbd5e1; border-radius: 8px; background: #ffffff; }
    .diff-box { margin: 0; background: #0f172a; color: #e2e8f0; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; max-height: 360px; }
    .banner { min-height: 20px; font-size: 13px; margin-bottom: 10px; font-weight: 600; }
  </style>
</head>
<body>
  <header>
    <h1>EXP-006 Runtime Artifact Triage</h1>
    <span>Out-of-SCM Review (Zero Auto-Push)</span>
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
  </script>
</body>
</html>
`;
}
