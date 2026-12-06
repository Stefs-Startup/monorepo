import { useCallback, useEffect, useState } from 'react';
import type { TopicId } from '../shared/topics.js';
import type { LegalPosition } from '../utils/civicFeed.js';

const STORAGE_KEY = 'gov-org-chart:legal-radar:v1';

interface StoredRadarState {
  watchedTopics: TopicId[];
  positions: Record<string, LegalPosition>;
  reviewedIds: string[];
}

function readStoredRadarState(): StoredRadarState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { watchedTopics: [], positions: {}, reviewedIds: [] };
    const parsed = JSON.parse(raw) as Partial<StoredRadarState>;
    return {
      watchedTopics: Array.isArray(parsed.watchedTopics)
        ? (parsed.watchedTopics.filter((x): x is TopicId => typeof x === 'string') as TopicId[])
        : [],
      positions:
        parsed.positions && typeof parsed.positions === 'object' ? parsed.positions : {},
      reviewedIds: Array.isArray(parsed.reviewedIds)
        ? parsed.reviewedIds.filter((x): x is string => typeof x === 'string')
        : [],
    };
  } catch {
    return { watchedTopics: [], positions: {}, reviewedIds: [] };
  }
}

export function useCivicProgress() {
  const [watchedTopics, setWatchedTopics] = useState<Set<TopicId>>(
    () => new Set(readStoredRadarState().watchedTopics)
  );
  const [positions, setPositions] = useState<Record<string, LegalPosition>>(
    () => readStoredRadarState().positions
  );
  const [reviewedIds, setReviewedIds] = useState<Set<string>>(
    () => new Set(readStoredRadarState().reviewedIds)
  );

  useEffect(() => {
    try {
      const payload: StoredRadarState = {
        watchedTopics: [...watchedTopics],
        positions,
        reviewedIds: [...reviewedIds],
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [watchedTopics, positions, reviewedIds]);

  const toggleWatchTopic = useCallback((topicId: TopicId) => {
    setWatchedTopics((prev) => {
      const next = new Set(prev);
      if (next.has(topicId)) next.delete(topicId);
      else next.add(topicId);
      return next;
    });
  }, []);

  const setPosition = useCallback((billId: string, pos: LegalPosition) => {
    setPositions((prev) => {
      const next = { ...prev };
      if (next[billId] === pos) {
        delete next[billId];
      } else {
        next[billId] = pos;
      }
      return next;
    });
  }, []);

  const toggleReviewed = useCallback((billId: string) => {
    setReviewedIds((prev) => {
      const next = new Set(prev);
      if (next.has(billId)) next.delete(billId);
      else next.add(billId);
      return next;
    });
  }, []);

  const clearReviewed = useCallback(() => {
    setReviewedIds(new Set());
  }, []);

  return {
    watchedTopics,
    positions,
    reviewedIds,
    toggleWatchTopic,
    setPosition,
    toggleReviewed,
    clearReviewed,
  };
}
