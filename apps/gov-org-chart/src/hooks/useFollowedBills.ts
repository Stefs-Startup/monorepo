import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'gov-org-chart:followed-bills';

function readStoredIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string'));
    }
  } catch {
    // Ignore storage access or JSON parse errors
  }
  return new Set();
}

export function useFollowedBills() {
  const [followedIds, setFollowedIds] = useState<Set<string>>(() => readStoredIds());

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...followedIds]));
    } catch {
      // Ignore storage quota errors
    }
  }, [followedIds]);

  const toggleFollow = useCallback((billId: string) => {
    setFollowedIds((prev) => {
      const next = new Set(prev);
      if (next.has(billId)) {
        next.delete(billId);
      } else {
        next.add(billId);
      }
      return next;
    });
  }, []);

  const isFollowed = useCallback(
    (billId: string) => followedIds.has(billId),
    [followedIds]
  );

  return {
    followedIds,
    followedCount: followedIds.size,
    toggleFollow,
    isFollowed,
  };
}
