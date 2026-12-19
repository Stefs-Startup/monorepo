export type ModelProvider = "ollama" | "openai" | "anthropic" | "gemini";

export type ModelAuthMode = "pool" | "byok";

export interface ModelConfig {
  readonly provider: ModelProvider;
  readonly model: string;
  readonly mode: ModelAuthMode;
  readonly baseUrl?: string;
  /**
   * Ephemeral in-memory key for BYOK mode.
   * Must NEVER be persisted to disk, logs, or HTTP responses.
   */
  readonly apiKey?: string;
  readonly timeoutMs?: number;
}

export type SafeModelConfig = Omit<ModelConfig, "apiKey">;

export interface FeatureManifest {
  readonly featureId: string;
  readonly name?: string;
  readonly allowedGlobs: readonly string[];
  readonly previewCommand?: string;
  readonly previewDir?: string;
}

export interface ConsoleErrorEntry {
  readonly timestamp: string;
  readonly level: "error" | "warn";
  readonly message: string;
}

export interface FeedbackViewport {
  readonly width: number;
  readonly height: number;
}

export interface FeedbackContext {
  readonly featureId: string;
  readonly route: string;
  readonly selector: string;
  readonly domSnippet: string;
  readonly consoleErrors: readonly ConsoleErrorEntry[];
  readonly viewport?: FeedbackViewport;
}

export interface FeedbackChatTurn {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export interface FeedbackSubmission {
  readonly prompt: string;
  readonly context: FeedbackContext;
  readonly modelConfig?: ModelConfig;
  readonly baseArtifactId?: string;
  readonly history?: readonly FeedbackChatTurn[];
}

export type RuntimeArtifactStatus = "pending_review" | "rejected" | "promoted";

export interface RuntimeArtifact {
  readonly id: string;
  readonly featureId: string;
  readonly status: RuntimeArtifactStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly baseRef: string;
  readonly prompt: string;
  readonly context: FeedbackContext;
  readonly provider: ModelProvider;
  readonly model: string;
  readonly mode: ModelAuthMode;
  readonly touchedFiles: readonly string[];
  readonly patchPath: string;
  readonly previewPath: string;
  readonly promotedBranch?: string;
  readonly rejectionReason?: string;
}

export interface PatchFileChange {
  readonly path: string;
  readonly action: "modify" | "create" | "delete" | "replace";
  readonly content?: string;
  readonly search?: string;
  readonly replace?: string;
}

export interface PathFenceResult {
  readonly allowed: boolean;
  readonly rawPath: string;
  readonly normalizedPath?: string;
  readonly reason?: string;
}

export interface BatchPathFenceResult {
  readonly allowed: boolean;
  readonly results: readonly PathFenceResult[];
  readonly violations: readonly PathFenceResult[];
}
