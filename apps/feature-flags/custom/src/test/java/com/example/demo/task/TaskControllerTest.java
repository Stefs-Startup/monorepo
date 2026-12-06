package com.example.demo.task;

import static org.hamcrest.Matchers.endsWith;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.example.demo.flags.model.EvaluationContext;
import com.example.demo.flags.model.EvaluationResult;
import com.example.demo.flags.service.FeatureFlagService;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.ObjectMapper;

@WebMvcTest(TaskController.class)
class TaskControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockitoBean
    private TaskService taskService;

    @MockitoBean
    private FeatureFlagService featureFlagService;

    @Test
    void listTasksReturnsTasks() throws Exception {
        TaskResponse task = new TaskResponse(
                1L,
                "Learn Spring Boot 4",
                "Explore slices",
                TaskPriority.HIGH,
                false,
                Instant.parse("2026-01-01T00:00:00Z")
        );
        when(taskService.listTasks(null)).thenReturn(List.of(task));

        mockMvc.perform(get("/api/tasks"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(1))
                .andExpect(jsonPath("$[0].title").value("Learn Spring Boot 4"))
                .andExpect(jsonPath("$[0].priority").value("HIGH"));
    }

    @Test
    void listTasksPassesCompletedFilter() throws Exception {
        when(taskService.listTasks(true)).thenReturn(List.of());

        mockMvc.perform(get("/api/tasks").param("completed", "true"))
                .andExpect(status().isOk())
                .andExpect(content().json("[]"));
    }

    @Test
    void getTaskReturns404ProblemDetailWhenNotFound() throws Exception {
        when(taskService.getTask(42L)).thenThrow(new TaskNotFoundException(42L));

        mockMvc.perform(get("/api/tasks/42"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.title").value("Task Not Found"))
                .andExpect(jsonPath("$.detail").value("Task not found with id: 42"))
                .andExpect(jsonPath("$.taskId").value(42));
    }

    @Test
    void createTaskReturns201WithLocationHeader() throws Exception {
        CreateTaskRequest request = new CreateTaskRequest("Add feature flags", "Phase 1", TaskPriority.MEDIUM);
        TaskResponse created = new TaskResponse(
                1L,
                "Add feature flags",
                "Phase 1",
                TaskPriority.MEDIUM,
                false,
                Instant.parse("2026-01-01T00:00:00Z")
        );
        when(taskService.createTask(any(CreateTaskRequest.class))).thenReturn(created);

        mockMvc.perform(post("/api/tasks")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(request)))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", endsWith("/api/tasks/1")))
                .andExpect(jsonPath("$.id").value(1))
                .andExpect(jsonPath("$.title").value("Add feature flags"));
    }

    @Test
    void createTaskReturns400ProblemDetailOnValidationErrors() throws Exception {
        CreateTaskRequest invalid = new CreateTaskRequest("   ", null, null);

        mockMvc.perform(post("/api/tasks")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(invalid)))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.title").value("Validation Failed"))
                .andExpect(jsonPath("$.errors.title").exists())
                .andExpect(jsonPath("$.errors.priority").exists());
    }

    @Test
    void createTaskReturns400ProblemDetailOnInvalidEnum() throws Exception {
        String invalidJson = """
                {
                  "title": "Valid title",
                  "priority": "URGENT"
                }
                """;

        mockMvc.perform(post("/api/tasks")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(invalidJson))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.title").value("Malformed Request"));
    }

    @Test
    void completeTaskReturnsUpdatedTask() throws Exception {
        TaskResponse completed = new TaskResponse(
                1L,
                "Learn Spring Boot 4",
                null,
                TaskPriority.HIGH,
                true,
                Instant.parse("2026-01-01T00:00:00Z")
        );
        when(taskService.completeTask(1L)).thenReturn(completed);

        mockMvc.perform(patch("/api/tasks/1/complete"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.completed").value(true));
    }

    @Test
    void deleteTaskReturns204() throws Exception {
        doNothing().when(taskService).deleteTask(1L);

        mockMvc.perform(delete("/api/tasks/1"))
                .andExpect(status().isNoContent());
    }

    @Test
    void getSummaryReturns200WhenFlagEnabled() throws Exception {
        when(featureFlagService.evaluate(org.mockito.ArgumentMatchers.eq("task-summary-banner"), any(EvaluationContext.class)))
                .thenReturn(new EvaluationResult("task-summary-banner", true, "ENABLED"));
        when(taskService.getSummary()).thenReturn(new TaskSummaryResponse(5, 2, 3));

        mockMvc.perform(get("/api/tasks/summary"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(5))
                .andExpect(jsonPath("$.completed").value(2))
                .andExpect(jsonPath("$.pending").value(3));
    }

    @Test
    void getSummaryReturns404ProblemDetailWhenFlagDisabled() throws Exception {
        when(featureFlagService.evaluate(org.mockito.ArgumentMatchers.eq("task-summary-banner"), any(EvaluationContext.class)))
                .thenReturn(new EvaluationResult("task-summary-banner", false, "DISABLED_BY_KILL_SWITCH"));

        mockMvc.perform(get("/api/tasks/summary"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.title").value("Feature Not Available"))
                .andExpect(jsonPath("$.flagKey").value("task-summary-banner"))
                .andExpect(jsonPath("$.reason").value("DISABLED_BY_KILL_SWITCH"));
    }

    @Test
    void listTasksUsesPrioritySortedServiceWhenFlagEnabled() throws Exception {
        TaskResponse highTask = new TaskResponse(
                2L,
                "High priority",
                null,
                TaskPriority.HIGH,
                false,
                Instant.parse("2026-01-01T00:00:00Z")
        );
        when(featureFlagService.isEnabled(org.mockito.ArgumentMatchers.eq("task-priority-sorting"), any(EvaluationContext.class)))
                .thenReturn(true);
        when(taskService.listTasksSortedByPriority(null)).thenReturn(List.of(highTask));

        mockMvc.perform(get("/api/tasks").header("X-User-Tier", "enterprise"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(2))
                .andExpect(jsonPath("$[0].priority").value("HIGH"));
    }

    @Test
    void bulkCompleteReturns200WhenFlagEnabledAnd404WhenDisabled() throws Exception {
        when(featureFlagService.evaluate(org.mockito.ArgumentMatchers.eq("beta-bulk-complete"), any(EvaluationContext.class)))
                .thenReturn(new EvaluationResult("beta-bulk-complete", false, "DISABLED_BY_KILL_SWITCH"));

        mockMvc.perform(post("/api/tasks/bulk-complete"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.flagKey").value("beta-bulk-complete"));

        when(featureFlagService.evaluate(org.mockito.ArgumentMatchers.eq("beta-bulk-complete"), any(EvaluationContext.class)))
                .thenReturn(new EvaluationResult("beta-bulk-complete", true, "ENABLED"));
        when(taskService.bulkComplete()).thenReturn(new BulkCompleteResponse(3, 5, 5, 0));

        mockMvc.perform(post("/api/tasks/bulk-complete"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.updatedCount").value(3))
                .andExpect(jsonPath("$.pending").value(0));
    }
}
