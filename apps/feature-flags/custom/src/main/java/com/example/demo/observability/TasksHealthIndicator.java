package com.example.demo.observability;

import com.example.demo.task.TaskRepository;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.stereotype.Component;

@Component
public class TasksHealthIndicator implements HealthIndicator {

    private final TaskRepository taskRepository;

    public TasksHealthIndicator(TaskRepository taskRepository) {
        this.taskRepository = taskRepository;
    }

    @Override
    public Health health() {
        long taskCount = taskRepository.count();
        return Health.up()
                .withDetail("taskCount", taskCount)
                .build();
    }
}
