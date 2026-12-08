import fs from 'node:fs';
import path from 'node:path';
import { scrubFeedbackText, type FeedbackJobMetrics } from './feedback-core.js';

export type TelemetryLevel = 'info' | 'warn' | 'error';

export type TelemetryScalar = string | number | boolean | null;

export interface FeedbackTelemetryEvent {
  ts: string;
  jobId: string;
  event: string;
  level: TelemetryLevel;
  data: Record<string, TelemetryScalar>;
}

export interface TelemetrySummary {
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  runningJobs: number;
  avgLlmDurationMs: number;
  avgBuildDurationMs: number;
  lastError: { ts: string; jobId: string; errorCode: string; message: string } | null;
  recentEvents: FeedbackTelemetryEvent[];
}

const MAX_RECENT_EVENTS = 200;
const recentEventsRing: FeedbackTelemetryEvent[] = [];

function scrubDataRecord(data: Record<string, TelemetryScalar>): Record<string, TelemetryScalar> {
  const clean: Record<string, TelemetryScalar> = {};
  for (const [k, v] of Object.entries(data)) {
    clean[k] = typeof v === 'string' ? scrubFeedbackText(v) : v;
  }
  return clean;
}

export function recordFeedbackEvent(
  artifactsRoot: string,
  params: {
    jobId: string;
    event: string;
    level?: TelemetryLevel;
    data?: Record<string, TelemetryScalar>;
  }
): FeedbackTelemetryEvent {
  const entry: FeedbackTelemetryEvent = {
    ts: new Date().toISOString(),
    jobId: scrubFeedbackText(params.jobId),
    event: params.event,
    level: params.level ?? 'info',
    data: scrubDataRecord(params.data ?? {}),
  };

  recentEventsRing.push(entry);
  if (recentEventsRing.length > MAX_RECENT_EVENTS) {
    recentEventsRing.shift();
  }

  console.log(`[exp-006] ${JSON.stringify(entry)}`);

  try {
    fs.mkdirSync(artifactsRoot, { recursive: true });
    fs.appendFileSync(
      path.join(artifactsRoot, 'telemetry.jsonl'),
      `${JSON.stringify(entry)}\n`,
      'utf8'
    );
  } catch {
    // Non-fatal if artifacts directory is unavailable
  }

  return entry;
}

export function readRecentTelemetryFromDisk(artifactsRoot: string, limit = 50): FeedbackTelemetryEvent[] {
  const logPath = path.join(artifactsRoot, 'telemetry.jsonl');
  if (!fs.existsSync(logPath)) {
    return recentEventsRing.slice(-limit).reverse();
  }
  try {
    const lines = fs
      .readFileSync(logPath, 'utf8')
      .trim()
      .split('\n')
      .filter((l) => l.length > 0);
    const parsed: FeedbackTelemetryEvent[] = [];
    for (const line of lines.slice(-limit)) {
      try {
        parsed.push(JSON.parse(line) as FeedbackTelemetryEvent);
      } catch {
        // Ignore malformed line
      }
    }
    return parsed.reverse();
  } catch {
    return recentEventsRing.slice(-limit).reverse();
  }
}

export interface JobSnapshotForTelemetry {
  jobId: string;
  status: 'running' | 'completed' | 'failed';
  error?: string;
  errorCode?: string;
  updatedAt: string;
  metrics?: FeedbackJobMetrics;
}

export function buildTelemetrySummary(
  artifactsRoot: string,
  jobs: JobSnapshotForTelemetry[]
): TelemetrySummary {
  let completedJobs = 0;
  let failedJobs = 0;
  let runningJobs = 0;
  let llmSum = 0;
  let llmCount = 0;
  let buildSum = 0;
  let buildCount = 0;
  let lastError: TelemetrySummary['lastError'] = null;

  for (const job of jobs) {
    if (job.status === 'completed') completedJobs += 1;
    else if (job.status === 'failed') failedJobs += 1;
    else runningJobs += 1;

    if (job.metrics) {
      if (job.metrics.llmDurationMs > 0) {
        llmSum += job.metrics.llmDurationMs;
        llmCount += 1;
      }
      if (job.metrics.buildDurationMs > 0) {
        buildSum += job.metrics.buildDurationMs;
        buildCount += 1;
      }
    }

    if (job.status === 'failed' && job.error) {
      if (!lastError || job.updatedAt > lastError.ts) {
        lastError = {
          ts: job.updatedAt,
          jobId: job.jobId,
          errorCode: job.errorCode || 'unknown_error',
          message: scrubFeedbackText(job.error),
        };
      }
    }
  }

  return {
    totalJobs: jobs.length,
    completedJobs,
    failedJobs,
    runningJobs,
    avgLlmDurationMs: llmCount > 0 ? Math.round(llmSum / llmCount) : 0,
    avgBuildDurationMs: buildCount > 0 ? Math.round(buildSum / buildCount) : 0,
    lastError,
    recentEvents: readRecentTelemetryFromDisk(artifactsRoot, 50),
  };
}
