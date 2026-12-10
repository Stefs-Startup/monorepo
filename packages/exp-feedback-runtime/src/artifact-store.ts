import fs from "node:fs";
import path from "node:path";

import {
  scrubFeedbackContext,
  scrubSecrets,
  type RuntimeArtifact,
  type RuntimeArtifactStatus,
} from "@cmp/exp-feedback-core";

const ARTIFACT_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
export const MAX_INLINE_DIFF_BYTES = 64 * 1024;

export interface ArtifactIndexEvent {
  readonly event: "created" | "rejected" | "promoted";
  readonly id: string;
  readonly featureId: string;
  readonly status: RuntimeArtifactStatus;
  readonly timestamp: string;
  readonly promotedBranch?: string;
  readonly rejectionReason?: string;
}

export class InvalidArtifactIdError extends Error {
  readonly statusCode = 400;

  constructor(id: string) {
    super(`Invalid artifact ID "${id}".`);
    this.name = "InvalidArtifactIdError";
  }
}

export function assertValidArtifactId(id: string): void {
  if (!ARTIFACT_ID_RE.test(id)) {
    throw new InvalidArtifactIdError(id);
  }
}

/**
 * Node 20-compatible JSON + JSONL filesystem artifact store under `.feedback-artifacts/<id>/`.
 * Zero SQLite dependencies and zero SCM mutations.
 */
export class FilesystemArtifactStore {
  readonly rootDir: string;
  readonly indexFile: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
    this.indexFile = path.join(this.rootDir, "index.jsonl");
  }

  ensureRoot(): void {
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  artifactDir(id: string): string {
    assertValidArtifactId(id);
    const resolved = path.resolve(this.rootDir, id);
    if (!resolved.startsWith(`${this.rootDir}${path.sep}`)) {
      throw new Error("Artifact directory escapes store root.");
    }
    return resolved;
  }

  metaPath(id: string): string {
    return path.join(this.artifactDir(id), "meta.json");
  }

  patchPath(id: string): string {
    return path.join(this.artifactDir(id), "patch.diff");
  }

  previewDir(id: string): string {
    return path.join(this.artifactDir(id), "preview");
  }

  saveArtifact(artifact: RuntimeArtifact, patchDiff: string): RuntimeArtifact {
    this.ensureRoot();
    const dir = this.artifactDir(artifact.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(this.previewDir(artifact.id), { recursive: true });

    const sanitized: RuntimeArtifact = {
      ...artifact,
      prompt: scrubSecrets(artifact.prompt),
      context: scrubFeedbackContext(artifact.context),
      ...(artifact.rejectionReason
        ? { rejectionReason: scrubSecrets(artifact.rejectionReason) }
        : {}),
    };

    fs.writeFileSync(this.metaPath(artifact.id), `${JSON.stringify(sanitized, null, 2)}\n`, "utf8");
    fs.writeFileSync(this.patchPath(artifact.id), patchDiff, "utf8");

    this.appendIndex({
      event: "created",
      id: sanitized.id,
      featureId: sanitized.featureId,
      status: sanitized.status,
      timestamp: sanitized.createdAt,
    });

    return sanitized;
  }

  getArtifact(id: string): RuntimeArtifact | null {
    assertValidArtifactId(id);
    const file = this.metaPath(id);
    if (!fs.existsSync(file)) {
      return null;
    }
    return JSON.parse(fs.readFileSync(file, "utf8")) as RuntimeArtifact;
  }

  readPatchDiff(id: string, maxBytes = MAX_INLINE_DIFF_BYTES): { diff: string; truncated: boolean; totalBytes: number } {
    assertValidArtifactId(id);
    const file = this.patchPath(id);
    if (!fs.existsSync(file)) {
      return { diff: "", truncated: false, totalBytes: 0 };
    }
    const raw = fs.readFileSync(file, "utf8");
    const totalBytes = Buffer.byteLength(raw, "utf8");
    if (totalBytes <= maxBytes) {
      return { diff: raw, truncated: false, totalBytes };
    }
    return {
      diff: `${raw.slice(0, maxBytes)}\n... [TRUNCATED: ${totalBytes - maxBytes} additional bytes omitted]`,
      truncated: true,
      totalBytes,
    };
  }

  listArtifacts(): RuntimeArtifact[] {
    if (!fs.existsSync(this.rootDir)) {
      return [];
    }
    const entries = fs.readdirSync(this.rootDir, { withFileTypes: true });
    const artifacts: RuntimeArtifact[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !ARTIFACT_ID_RE.test(entry.name)) {
        continue;
      }
      const meta = this.getArtifact(entry.name);
      if (meta) {
        artifacts.push(meta);
      }
    }
    artifacts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return artifacts;
  }

  updateStatus(
    id: string,
    status: RuntimeArtifactStatus,
    details: { promotedBranch?: string; rejectionReason?: string } = {},
  ): RuntimeArtifact {
    const existing = this.getArtifact(id);
    if (!existing) {
      throw new Error(`Artifact "${id}" not found.`);
    }
    const now = new Date().toISOString();
    const updated: RuntimeArtifact = {
      ...existing,
      status,
      updatedAt: now,
      ...(details.promotedBranch ? { promotedBranch: details.promotedBranch } : {}),
      ...(details.rejectionReason
        ? { rejectionReason: scrubSecrets(details.rejectionReason) }
        : {}),
    };
    fs.writeFileSync(this.metaPath(id), `${JSON.stringify(updated, null, 2)}\n`, "utf8");
    this.appendIndex({
      event: status === "promoted" ? "promoted" : "rejected",
      id: updated.id,
      featureId: updated.featureId,
      status: updated.status,
      timestamp: now,
      ...(updated.promotedBranch ? { promotedBranch: updated.promotedBranch } : {}),
      ...(updated.rejectionReason ? { rejectionReason: updated.rejectionReason } : {}),
    });
    return updated;
  }

  readIndex(): ArtifactIndexEvent[] {
    if (!fs.existsSync(this.indexFile)) {
      return [];
    }
    const lines = fs
      .readFileSync(this.indexFile, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    return lines.map((line) => JSON.parse(line) as ArtifactIndexEvent);
  }

  private appendIndex(event: ArtifactIndexEvent): void {
    this.ensureRoot();
    fs.appendFileSync(this.indexFile, `${JSON.stringify(event)}\n`, "utf8");
  }
}
