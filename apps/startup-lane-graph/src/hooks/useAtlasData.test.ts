import { describe, expect, it } from 'vitest';
import { isIngestSseEvent, parseSseEventData } from './useAtlasData.js';

describe('useAtlasData SSE parsing helpers', () => {
  it('accepts valid IngestSseEvent payloads across event types', () => {
    const raw = JSON.stringify({
      type: 'source_progress',
      jobId: 'run-42',
      source: 'github',
      completed: 3,
      total: 8,
      status: 'ok',
      message: 'Fetched GitHub repos',
      elapsedMs: 310,
    });

    const parsed = parseSseEventData(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.type).toBe('source_progress');

    expect(
      isIngestSseEvent({
        type: 'heartbeat',
        timestamp: '2026-12-24T12:00:00.000Z',
        ingestionRunning: false,
      })
    ).toBe(true);
  });

  it('rejects malformed JSON and unknown SSE event types safely', () => {
    expect(parseSseEventData('{not-json')).toBeNull();
    expect(parseSseEventData(JSON.stringify({ type: 'unknown_event' }))).toBeNull();
    expect(isIngestSseEvent(null)).toBe(false);
    expect(isIngestSseEvent('heartbeat')).toBe(false);
  });
});
