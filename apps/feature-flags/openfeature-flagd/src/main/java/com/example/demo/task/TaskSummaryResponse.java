package com.example.demo.task;

public record TaskSummaryResponse(
        long total,
        long completed,
        long pending
) {
}
