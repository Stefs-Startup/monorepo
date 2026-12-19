import fs from "node:fs";
import path from "node:path";

import {
  scrubFeedbackContext,
  scrubSecrets,
  type FeedbackChatTurn,
  type RuntimeArtifact,
  type RuntimeArtifactStatus,
} from "@cmp/exp-feedback-core";

const ARTIFACT_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
export const MAX_INLINE_DIFF_BYTES = 64 * 1024;
export const MAX_CONVERSATION_TURNS = 24;
export const MAX_CONVERSATION_TURN_CHARS = 2_000;

export interface ArtifactConversation {
  readonly artifactId: string;
  readonly baseArtifactId?: string;
  readonly turns: readonly FeedbackChatTurn[];
  readonly updatedAt: string;
}

export interface StoredRuntimeArtifact extends RuntimeArtifact {
  readonly changeSummary?: string;
  readonly prUrl?: string;
  readonly prNumber?: number;
}

export interface ArtifactIndexEvent {
  readonly event: "created" | "rejected" | "promoted" | "pr_opened";
  readonly id: string;
  readonly featureId: string;
  readonly status: RuntimeArtifactStatus;
  readonly timestamp: string;
  readonly promotedBranch?: string;
  readonly rejectionReason?: string;
  readonly prUrl?: string;
  readonly prNumber?: number;
}

export type BackgroundTestStatus = "pending" | "running" | "passed" | "failed" | "skipped";

export interface EvaluatedFeatureTest {
  readonly name: string;
  readonly targetFile: string;
  readonly contains?: string;
  readonly notContains?: string;
  readonly passed: boolean;
  readonly source: "model" | "fallback";
  readonly reason?: string;
}

export interface ArtifactTestReport {
  readonly generatedTests: readonly EvaluatedFeatureTest[];
  readonly inlinePassed: boolean;
  readonly passedCount: number;
  readonly totalCount: number;
  readonly backgroundStatus: BackgroundTestStatus;
  readonly backgroundSummary?: string;
  readonly updatedAt: string;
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

  baselinePreviewDir(id: string): string {
    return path.join(this.artifactDir(id), "baseline-preview");
  }

  testReportPath(id: string): string {
    return path.join(this.artifactDir(id), "test-report.json");
  }

  conversationPath(id: string): string {
    return path.join(this.artifactDir(id), "conversation.json");
  }

  saveConversation(id: string, conversation: ArtifactConversation): ArtifactConversation {
    const dir = this.artifactDir(id);
    if (conversation.baseArtifactId !== undefined) {
      assertValidArtifactId(conversation.baseArtifactId);
    }
    fs.mkdirSync(dir, { recursive: true });
    const sanitizedTurns: FeedbackChatTurn[] = [];
    for (const turn of conversation.turns) {
      if (!turn || (turn.role !== "user" && turn.role !== "assistant")) {
        continue;
      }
      if (typeof turn.text !== "string") {
        continue;
      }
      const scrubbed = scrubSecrets(turn.text).trim();
      if (scrubbed.length === 0) {
        continue;
      }
      sanitizedTurns.push({
        role: turn.role,
        text:
          scrubbed.length > MAX_CONVERSATION_TURN_CHARS
            ? scrubbed.slice(0, MAX_CONVERSATION_TURN_CHARS)
            : scrubbed,
      });
    }
    const sanitized: ArtifactConversation = {
      artifactId: id,
      ...(conversation.baseArtifactId ? { baseArtifactId: conversation.baseArtifactId } : {}),
      turns: sanitizedTurns.slice(-MAX_CONVERSATION_TURNS),
      updatedAt: conversation.updatedAt || new Date().toISOString(),
    };
    fs.writeFileSync(
      this.conversationPath(id),
      `${JSON.stringify(sanitized, null, 2)}\n`,
      "utf8",
    );
    return sanitized;
  }

  readConversation(id: string): ArtifactConversation | null {
    assertValidArtifactId(id);
    const file = this.conversationPath(id);
    if (!fs.existsSync(file)) {
      return null;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<ArtifactConversation>;
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.turns)) {
        return null;
      }
      const turns: FeedbackChatTurn[] = [];
      for (const turn of parsed.turns) {
        if (!turn || (turn.role !== "user" && turn.role !== "assistant")) {
          continue;
        }
        if (typeof turn.text !== "string") {
          continue;
        }
        const scrubbed = scrubSecrets(turn.text).trim();
        if (scrubbed.length === 0) {
          continue;
        }
        turns.push({
          role: turn.role,
          text:
            scrubbed.length > MAX_CONVERSATION_TURN_CHARS
              ? scrubbed.slice(0, MAX_CONVERSATION_TURN_CHARS)
              : scrubbed,
        });
      }
      const baseArtifactId =
        typeof parsed.baseArtifactId === "string" && ARTIFACT_ID_RE.test(parsed.baseArtifactId)
          ? parsed.baseArtifactId
          : undefined;
      return {
        artifactId: typeof parsed.artifactId === "string" ? parsed.artifactId : id,
        ...(baseArtifactId ? { baseArtifactId } : {}),
        turns: turns.slice(-MAX_CONVERSATION_TURNS),
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      };
    } catch {
      return null;
    }
  }

  hasBaselinePreview(id: string): boolean {
    return fs.existsSync(path.join(this.baselinePreviewDir(id), "index.html"));
  }

  saveTestReport(id: string, report: ArtifactTestReport): ArtifactTestReport {
    const dir = this.artifactDir(id);
    fs.mkdirSync(dir, { recursive: true });
    const sanitized: ArtifactTestReport = {
      ...report,
      generatedTests: report.generatedTests.map((t) => ({
        ...t,
        name: scrubSecrets(t.name),
        ...(t.reason ? { reason: scrubSecrets(t.reason) } : {}),
      })),
      ...(report.backgroundSummary
        ? { backgroundSummary: scrubSecrets(report.backgroundSummary) }
        : {}),
    };
    fs.writeFileSync(
      this.testReportPath(id),
      `${JSON.stringify(sanitized, null, 2)}\n`,
      "utf8",
    );
    return sanitized;
  }

  readTestReport(id: string): ArtifactTestReport | null {
    assertValidArtifactId(id);
    const file = this.testReportPath(id);
    if (!fs.existsSync(file)) {
      return null;
    }
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")) as ArtifactTestReport;
    } catch {
      return null;
    }
  }

  updateTestReportBackground(
    id: string,
    backgroundStatus: BackgroundTestStatus,
    backgroundSummary?: string,
  ): ArtifactTestReport | null {
    try {
      assertValidArtifactId(id);
      if (!fs.existsSync(this.metaPath(id))) {
        return null;
      }
      const existing = this.readTestReport(id);
      if (!existing) {
        return null;
      }
      const updated: ArtifactTestReport = {
        ...existing,
        backgroundStatus,
        ...(backgroundSummary !== undefined
          ? { backgroundSummary: scrubSecrets(backgroundSummary) }
          : existing.backgroundSummary !== undefined
            ? { backgroundSummary: existing.backgroundSummary }
            : {}),
        updatedAt: new Date().toISOString(),
      };
      if (!fs.existsSync(this.artifactDir(id))) {
        return null;
      }
      fs.writeFileSync(
        this.testReportPath(id),
        `${JSON.stringify(updated, null, 2)}\n`,
        "utf8",
      );
      return updated;
    } catch {
      return null;
    }
  }

  saveArtifact(artifact: StoredRuntimeArtifact, patchDiff: string): StoredRuntimeArtifact {
    this.ensureRoot();
    const dir = this.artifactDir(artifact.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(this.previewDir(artifact.id), { recursive: true });

    const sanitized: StoredRuntimeArtifact = {
      ...artifact,
      touchedFiles: Array.from(new Set(artifact.touchedFiles)),
      prompt: scrubSecrets(artifact.prompt),
      context: scrubFeedbackContext(artifact.context),
      ...(artifact.changeSummary
        ? { changeSummary: scrubSecrets(artifact.changeSummary) }
        : {}),
      ...(artifact.rejectionReason
        ? { rejectionReason: scrubSecrets(artifact.rejectionReason) }
        : {}),
      ...(artifact.prUrl ? { prUrl: scrubSecrets(artifact.prUrl) } : {}),
      ...(typeof artifact.prNumber === "number" ? { prNumber: artifact.prNumber } : {}),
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

  getArtifact(id: string): StoredRuntimeArtifact | null {
    assertValidArtifactId(id);
    const file = this.metaPath(id);
    if (!fs.existsSync(file)) {
      return null;
    }
    return JSON.parse(fs.readFileSync(file, "utf8")) as StoredRuntimeArtifact;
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

  listArtifacts(): StoredRuntimeArtifact[] {
    if (!fs.existsSync(this.rootDir)) {
      return [];
    }
    const entries = fs.readdirSync(this.rootDir, { withFileTypes: true });
    const artifacts: StoredRuntimeArtifact[] = [];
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
    details: {
      promotedBranch?: string;
      rejectionReason?: string;
      prUrl?: string;
      prNumber?: number;
    } = {},
  ): StoredRuntimeArtifact {
    const existing = this.getArtifact(id);
    if (!existing) {
      throw new Error(`Artifact "${id}" not found.`);
    }
    const now = new Date().toISOString();
    const updated: StoredRuntimeArtifact = {
      ...existing,
      status,
      updatedAt: now,
      ...(details.promotedBranch ? { promotedBranch: details.promotedBranch } : {}),
      ...(details.rejectionReason
        ? { rejectionReason: scrubSecrets(details.rejectionReason) }
        : {}),
      ...(details.prUrl ? { prUrl: scrubSecrets(details.prUrl) } : {}),
      ...(typeof details.prNumber === "number" ? { prNumber: details.prNumber } : {}),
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
      ...(updated.prUrl ? { prUrl: updated.prUrl } : {}),
      ...(typeof updated.prNumber === "number" ? { prNumber: updated.prNumber } : {}),
    });
    return updated;
  }

  recordPullRequest(
    id: string,
    details: { readonly prUrl: string; readonly prNumber: number },
  ): StoredRuntimeArtifact {
    const existing = this.getArtifact(id);
    if (!existing) {
      throw new Error(`Artifact "${id}" not found.`);
    }
    const now = new Date().toISOString();
    const safePrUrl = scrubSecrets(details.prUrl);
    const updated: StoredRuntimeArtifact = {
      ...existing,
      updatedAt: now,
      prUrl: safePrUrl,
      prNumber: details.prNumber,
    };
    fs.writeFileSync(this.metaPath(id), `${JSON.stringify(updated, null, 2)}\n`, "utf8");
    this.appendIndex({
      event: "pr_opened",
      id: updated.id,
      featureId: updated.featureId,
      status: updated.status,
      timestamp: now,
      ...(updated.promotedBranch ? { promotedBranch: updated.promotedBranch } : {}),
      prUrl: safePrUrl,
      prNumber: details.prNumber,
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
