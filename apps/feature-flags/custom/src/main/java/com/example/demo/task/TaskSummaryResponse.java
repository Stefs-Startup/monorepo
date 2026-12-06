package com.example.demo.task;

/**
 * Aggregated task counts returned by {@code GET /api/tasks/summary}.
 */
public record TaskSummaryResponse(long total, long completed, long pending) {
}
