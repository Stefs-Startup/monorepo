package com.example.demo.task;

public record BulkCompleteResponse(
        int completedCount,
        long total
) {
}
