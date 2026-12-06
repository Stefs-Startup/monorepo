package com.example.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.example.demo.flags.service.FeatureFlagService;
import com.example.demo.flags.service.FlagUserContext;
import com.example.demo.task.CreateTaskRequest;
import com.example.demo.task.TaskPriority;
import com.example.demo.task.TaskRepository;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@AutoConfigureMockMvc
class OpenFeatureFlagIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private TaskRepository taskRepository;

    @Autowired
    private FeatureFlagService featureFlagService;

    @BeforeEach
    void setUp() {
        taskRepository.deleteAll();
    }

    @Test
    void evaluatesStaticBooleanFlagsInFileMode() throws Exception {
        mockMvc.perform(get("/api/flags/task-summary-banner/evaluate"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.flagKey").value("task-summary-banner"))
                .andExpect(jsonPath("$.value").value(true))
                .andExpect(jsonPath("$.variant").value("on"))
                .andExpect(jsonPath("$.reason").value("STATIC"))
                .andExpect(jsonPath("$.errorCode").doesNotExist());

        mockMvc.perform(get("/api/flags/beta-bulk-complete/evaluate"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.flagKey").value("beta-bulk-complete"))
                .andExpect(jsonPath("$.value").value(false))
                .andExpect(jsonPath("$.variant").value("off"))
                .andExpect(jsonPath("$.reason").value("STATIC"))
                .andExpect(jsonPath("$.errorCode").doesNotExist());
    }

    @Test
    void evaluatesUnknownFlagWithFlagNotFoundDetailsAndSafeDefault() throws Exception {
        mockMvc.perform(get("/api/flags/non-existent-flag/evaluate"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.flagKey").value("non-existent-flag"))
                .andExpect(jsonPath("$.value").value(false))
                .andExpect(jsonPath("$.reason").value("ERROR"))
                .andExpect(jsonPath("$.errorCode").value("FLAG_NOT_FOUND"));
    }

    @Test
    void evaluatesTaskPrioritySortingEnterpriseAndBetaFractionalRules() throws Exception {
        // Default / anonymous user -> false (DEFAULT)
        mockMvc.perform(get("/api/flags/task-priority-sorting/evaluate"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.value").value(false))
                .andExpect(jsonPath("$.variant").value("off"))
                .andExpect(jsonPath("$.reason").value("DEFAULT"));

        // Enterprise tier -> true (TARGETING_MATCH)
        mockMvc.perform(get("/api/flags/task-priority-sorting/evaluate")
                        .header("X-User-Tier", "enterprise"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.value").value(true))
                .andExpect(jsonPath("$.variant").value("on"))
                .andExpect(jsonPath("$.reason").value("TARGETING_MATCH"));

        // Standard non-beta email -> false (DEFAULT)
        mockMvc.perform(get("/api/flags/task-priority-sorting/evaluate")
                        .header("X-User-Id", "user-1")
                        .header("X-User-Tier", "free")
                        .header("X-User-Email", "user@example.com"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.value").value(false))
                .andExpect(jsonPath("$.variant").value("off"))
                .andExpect(jsonPath("$.reason").value("DEFAULT"));

        // @beta.org without userId/targetingKey -> safely falls back to false (DEFAULT)
        mockMvc.perform(get("/api/flags/task-priority-sorting/evaluate")
                        .header("X-User-Email", "anon@beta.org"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.value").value(false))
                .andExpect(jsonPath("$.variant").value("off"))
                .andExpect(jsonPath("$.reason").value("DEFAULT"));

        // @beta.org with userId -> deterministic 50/50 fractional split returning both "on" and "off"
        List<String> enabledUsers = new ArrayList<>();
        List<String> disabledUsers = new ArrayList<>();
        for (int i = 0; i < 40; i++) {
            String userId = "beta-user-" + i;
            MvcResult result = mockMvc.perform(get("/api/flags/task-priority-sorting/evaluate")
                            .header("X-User-Id", userId)
                            .header("X-User-Email", userId + "@beta.org"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.reason").value("TARGETING_MATCH"))
                    .andReturn();
            JsonNode json = objectMapper.readTree(result.getResponse().getContentAsString());
            boolean enabled = json.get("value").asBoolean();
            assertThat(json.get("variant").asString()).isEqualTo(enabled ? "on" : "off");
            if (enabled) {
                enabledUsers.add(userId);
            } else {
                disabledUsers.add(userId);
            }
        }
        assertThat(enabledUsers).isNotEmpty();
        assertThat(disabledUsers).isNotEmpty();

        // Deterministic repeat evaluation for the same userId
        String chosenEnabledUser = enabledUsers.get(0);
        for (int attempt = 0; attempt < 3; attempt++) {
            mockMvc.perform(get("/api/flags/task-priority-sorting/evaluate")
                            .header("X-User-Id", chosenEnabledUser)
                            .header("X-User-Email", chosenEnabledUser + "@beta.org"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.value").value(true))
                    .andExpect(jsonPath("$.variant").value("on"));
        }
    }

    @Test
    void evaluatesMultiVariantWelcomeMessageByUserTier() throws Exception {
        mockMvc.perform(get("/api/flags/welcome"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.flagKey").value("welcome-message"))
                .andExpect(jsonPath("$.message").value("Welcome to Feature Flags Lab!"))
                .andExpect(jsonPath("$.variant").value("default"))
                .andExpect(jsonPath("$.reason").value("DEFAULT"));

        mockMvc.perform(get("/api/flags/welcome")
                        .header("X-User-Tier", "enterprise"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.flagKey").value("welcome-message"))
                .andExpect(jsonPath("$.message", containsString("Enterprise Partner")))
                .andExpect(jsonPath("$.variant").value("enterprise"))
                .andExpect(jsonPath("$.reason").value("TARGETING_MATCH"));

        mockMvc.perform(get("/api/flags/welcome")
                        .header("X-User-Tier", "beta"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.flagKey").value("welcome-message"))
                .andExpect(jsonPath("$.message", containsString("Beta Program")))
                .andExpect(jsonPath("$.variant").value("beta"))
                .andExpect(jsonPath("$.reason").value("TARGETING_MATCH"));

        assertThat(featureFlagService.getStringValue(
                "welcome-message",
                "fallback",
                new FlagUserContext("u1", "enterprise", null, "US")))
                .contains("Enterprise Partner");
    }

    @Test
    void requireFeatureFlagAllowsEnabledSummaryAndRejectsDisabledBulkCompleteWith404ProblemDetail() throws Exception {
        long id1 = createTask("Task 1", TaskPriority.LOW);
        long id2 = createTask("Task 2", TaskPriority.HIGH);
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .patch("/api/tasks/{id}/complete", id1))
                .andExpect(status().isOk());

        // Enabled endpoint -> 200 OK with {total, completed, pending}
        mockMvc.perform(get("/api/tasks/summary"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.completed").value(1))
                .andExpect(jsonPath("$.pending").value(1));

        // Disabled endpoint -> 404 RFC 7807 ProblemDetail
        mockMvc.perform(post("/api/tasks/bulk-complete"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.title").value("Feature Not Available"))
                .andExpect(jsonPath("$.flagKey").value("beta-bulk-complete"));

        // Verify task 2 was NOT mutated
        mockMvc.perform(get("/api/tasks/{id}", id2))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.completed").value(false));
    }

    @Test
    void listTasksSortsByPriorityDescendingThenIdAscendingWhenFlagEnabled() throws Exception {
        long lowId = createTask("Low priority task", TaskPriority.LOW);
        long highFirstId = createTask("High priority task 1", TaskPriority.HIGH);
        long mediumId = createTask("Medium priority task", TaskPriority.MEDIUM);
        long highSecondId = createTask("High priority task 2", TaskPriority.HIGH);

        // Default user (flag disabled): insertion order preserved
        mockMvc.perform(get("/api/tasks"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(4)))
                .andExpect(jsonPath("$[0].id").value(lowId))
                .andExpect(jsonPath("$[1].id").value(highFirstId))
                .andExpect(jsonPath("$[2].id").value(mediumId))
                .andExpect(jsonPath("$[3].id").value(highSecondId));

        // Enterprise user (flag enabled): HIGH > MEDIUM > LOW, then id ascending
        mockMvc.perform(get("/api/tasks")
                        .header("X-User-Tier", "enterprise"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(4)))
                .andExpect(jsonPath("$[0].id").value(highFirstId))
                .andExpect(jsonPath("$[1].id").value(highSecondId))
                .andExpect(jsonPath("$[2].id").value(mediumId))
                .andExpect(jsonPath("$[3].id").value(lowId));
    }

    private long createTask(String title, TaskPriority priority) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/tasks")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(new CreateTaskRequest(title, null, priority))))
                .andExpect(status().isCreated())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString()).get("id").asLong();
    }
}
