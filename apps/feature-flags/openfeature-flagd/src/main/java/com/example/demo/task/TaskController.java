package com.example.demo.task;

import com.example.demo.flags.service.FeatureFlagService;
import com.example.demo.flags.service.FlagUserContext;
import com.example.demo.flags.web.FlagUserContextResolver;
import com.example.demo.flags.web.RequireFeatureFlag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;

@RestController
@RequestMapping("/api/tasks")
public class TaskController {

    private static final String TASK_PRIORITY_SORTING_FLAG = "task-priority-sorting";

    private final TaskService taskService;
    private final FeatureFlagService featureFlagService;

    public TaskController(TaskService taskService, FeatureFlagService featureFlagService) {
        this.taskService = taskService;
        this.featureFlagService = featureFlagService;
    }

    @GetMapping
    public List<TaskResponse> listTasks(
            @RequestParam(required = false) Boolean completed,
            HttpServletRequest request
    ) {
        FlagUserContext userContext = FlagUserContextResolver.fromRequest(request);
        if (featureFlagService.isEnabled(TASK_PRIORITY_SORTING_FLAG, userContext)) {
            return taskService.listTasksSortedByPriority(completed);
        }
        return taskService.listTasks(completed);
    }

    @GetMapping("/summary")
    @RequireFeatureFlag("task-summary-banner")
    public TaskSummaryResponse getSummary() {
        return taskService.getSummary();
    }

    @PostMapping("/bulk-complete")
    @RequireFeatureFlag("beta-bulk-complete")
    public BulkCompleteResponse bulkComplete() {
        return taskService.bulkCompletePendingTasks();
    }

    @GetMapping("/{id}")
    public TaskResponse getTask(@PathVariable Long id) {
        return taskService.getTask(id);
    }

    @PostMapping
    public ResponseEntity<TaskResponse> createTask(@Valid @RequestBody CreateTaskRequest request) {
        TaskResponse created = taskService.createTask(request);
        URI location = ServletUriComponentsBuilder.fromCurrentRequest()
                .path("/{id}")
                .buildAndExpand(created.id())
                .toUri();
        return ResponseEntity.created(location).body(created);
    }

    @PatchMapping("/{id}/complete")
    public TaskResponse completeTask(@PathVariable Long id) {
        return taskService.completeTask(id);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteTask(@PathVariable Long id) {
        taskService.deleteTask(id);
        return ResponseEntity.noContent().build();
    }
}
