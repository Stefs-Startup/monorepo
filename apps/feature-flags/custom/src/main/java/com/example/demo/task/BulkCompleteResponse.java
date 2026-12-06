package com.example.demo.task;

/**
 * Result of bulk-completing all pending tasks via {@code POST /api/tasks/bulk-complete}.
 */
public record BulkCompleteResponse(
        int updatedCount,
        long total,
        long completed,
        long pending
) {
}
