package com.example.demo.task;

import java.time.Instant;

public record TaskResponse(
        Long id,
        String title,
        String description,
        TaskPriority priority,
        boolean completed,
        Instant createdAt
) {
    public static TaskResponse from(Task task) {
        return new TaskResponse(
                task.getId(),
                task.getTitle(),
                task.getDescription(),
                task.getPriority(),
                task.isCompleted(),
                task.getCreatedAt()
        );
    }
}
