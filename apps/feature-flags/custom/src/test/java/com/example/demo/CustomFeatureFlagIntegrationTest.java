package com.example.demo;

import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.endsWith;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.example.demo.flags.model.ComparisonOperator;
import com.example.demo.flags.model.ComparisonRule;
import com.example.demo.flags.model.FeatureFlagRepository;
import com.example.demo.flags.service.CreateOrUpdateFlagRequest;
import com.example.demo.flags.service.EvaluateFlagRequest;
import com.example.demo.flags.service.FeatureFlagSeeder;
import com.example.demo.task.Task;
import com.example.demo.task.TaskPriority;
import com.example.demo.task.TaskRepository;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@AutoConfigureMockMvc
class CustomFeatureFlagIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private TaskRepository taskRepository;

    @Autowired
    private FeatureFlagRepository featureFlagRepository;

    @Autowired
    private FeatureFlagSeeder featureFlagSeeder;

    @BeforeEach
    void setUp() {
        taskRepository.deleteAll();
        featureFlagRepository.deleteAll();
        featureFlagSeeder.seedDefaultFlags();
    }

    @Test
    void seededSampleFlagsAreExposedViaFlagsApi() throws Exception {
        mockMvc.perform(get("/api/flags"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(3)))
                .andExpect(jsonPath("$[*].flagKey", containsInAnyOrder(
                        "beta-bulk-complete",
                        "task-priority-sorting",
                        "task-summary-banner"
                )));
    }

    @Test
    void runtimeToggleImmediatelyEnablesAndDisablesSummaryEndpoint() throws Exception {
        Task completedTask = new Task("Done task", null, TaskPriority.LOW);
        completedTask.markCompleted();
        taskRepository.save(completedTask);
        taskRepository.save(new Task("Pending task 1", null, TaskPriority.MEDIUM));
        taskRepository.save(new Task("Pending task 2", null, TaskPriority.HIGH));

        // Seeded task-summary-banner is enabled initially
        mockMvc.perform(get("/api/tasks/summary"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(3))
                .andExpect(jsonPath("$.completed").value(1))
                .andExpect(jsonPath("$.pending").value(2));

        // Toggle off at runtime -> immediately returns 404 RFC 7807 ProblemDetail
        mockMvc.perform(patch("/api/flags/task-summary-banner/toggle"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false));

        mockMvc.perform(get("/api/tasks/summary"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.status").value(404))
                .andExpect(jsonPath("$.title").value("Feature Not Available"))
                .andExpect(jsonPath("$.flagKey").value("task-summary-banner"))
                .andExpect(jsonPath("$.reason").value("DISABLED_BY_KILL_SWITCH"));

        // Toggle back on at runtime -> immediately enabled again
        mockMvc.perform(patch("/api/flags/task-summary-banner/toggle"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(true));

        mockMvc.perform(get("/api/tasks/summary"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(3));
    }

    @Test
    void runtimeToggleEnablesBetaBulkCompleteEndpoint() throws Exception {
        Task completedTask = new Task("Already done", null, TaskPriority.LOW);
        completedTask.markCompleted();
        taskRepository.save(completedTask);
        taskRepository.save(new Task("Pending A", null, TaskPriority.MEDIUM));
        taskRepository.save(new Task("Pending B", null, TaskPriority.HIGH));

        // Seeded beta-bulk-complete is disabled initially -> 404 ProblemDetail
        mockMvc.perform(post("/api/tasks/bulk-complete"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.flagKey").value("beta-bulk-complete"))
                .andExpect(jsonPath("$.reason").value("DISABLED_BY_KILL_SWITCH"));

        // Enable at runtime
        mockMvc.perform(patch("/api/flags/beta-bulk-complete/toggle"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(true));

        // Bulk complete now succeeds and marks all pending tasks complete
        mockMvc.perform(post("/api/tasks/bulk-complete"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.updatedCount").value(2))
                .andExpect(jsonPath("$.total").value(3))
                .andExpect(jsonPath("$.completed").value(3))
                .andExpect(jsonPath("$.pending").value(0));

        mockMvc.perform(get("/api/tasks").param("completed", "false"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(0)));
    }

    @Test
    void tasksListSortsByPriorityOnlyWhenTargetingHeadersMatchRule() throws Exception {
        Task lowFirst = taskRepository.save(new Task("Low priority", null, TaskPriority.LOW));
        Task highSecond = taskRepository.save(new Task("High priority first", null, TaskPriority.HIGH));
        Task mediumThird = taskRepository.save(new Task("Medium priority", null, TaskPriority.MEDIUM));
        Task highFourth = taskRepository.save(new Task("High priority second", null, TaskPriority.HIGH));

        // Without targeting headers -> rule does not match -> default insertion order
        mockMvc.perform(get("/api/tasks"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(lowFirst.getId()))
                .andExpect(jsonPath("$[1].id").value(highSecond.getId()))
                .andExpect(jsonPath("$[2].id").value(mediumThird.getId()))
                .andExpect(jsonPath("$[3].id").value(highFourth.getId()));

        // Enterprise tier header -> rule matches -> sorted HIGH > MEDIUM > LOW, then id asc
        mockMvc.perform(get("/api/tasks")
                        .header("X-User-Id", "exec-1")
                        .header("X-User-Tier", "enterprise"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(highSecond.getId()))
                .andExpect(jsonPath("$[1].id").value(highFourth.getId()))
                .andExpect(jsonPath("$[2].id").value(mediumThird.getId()))
                .andExpect(jsonPath("$[3].id").value(lowFirst.getId()));

        // Non-beta email & non-enterprise tier -> default order
        mockMvc.perform(get("/api/tasks")
                        .header("X-User-Id", "standard-1")
                        .header("X-User-Tier", "free")
                        .header("X-User-Email", "user@example.com"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(lowFirst.getId()));

        // @beta.org user inside 50% bucket -> sorted order
        String includedBetaUser = findUserIdForBucket("task-priority-sorting", 50, true);
        mockMvc.perform(get("/api/tasks")
                        .header("X-User-Id", includedBetaUser)
                        .header("X-User-Email", includedBetaUser + "@beta.org"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(highSecond.getId()))
                .andExpect(jsonPath("$[3].id").value(lowFirst.getId()));

        // @beta.org user outside 50% bucket -> default order
        String excludedBetaUser = findUserIdForBucket("task-priority-sorting", 50, false);
        mockMvc.perform(get("/api/tasks")
                        .header("X-User-Id", excludedBetaUser)
                        .header("X-User-Email", excludedBetaUser + "@beta.org"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value(lowFirst.getId()));
    }

    @Test
    void flagCrudAndEvaluateEndpointsWorkEndToEnd() throws Exception {
        String countryRuleJson = objectMapper.writeValueAsString(
                new ComparisonRule("country", ComparisonOperator.EQUALS, "DE"));

        CreateOrUpdateFlagRequest createRequest = new CreateOrUpdateFlagRequest(
                "eu-checkout",
                "Enable EU checkout flow",
                true,
                100,
                countryRuleJson
        );

        // Create returns 201 Created
        mockMvc.perform(post("/api/flags")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(createRequest)))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", endsWith("/api/flags/eu-checkout")))
                .andExpect(jsonPath("$.flagKey").value("eu-checkout"))
                .andExpect(jsonPath("$.enabled").value(true));

        // Fetch single flag by key
        mockMvc.perform(get("/api/flags/eu-checkout"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.flagKey").value("eu-checkout"))
                .andExpect(jsonPath("$.description").value("Enable EU checkout flow"));

        // Invalid rolloutPercentage returns 400 Bad Request ProblemDetail
        CreateOrUpdateFlagRequest invalidRequest = new CreateOrUpdateFlagRequest(
                " ",
                "Invalid",
                true,
                150,
                null
        );
        mockMvc.perform(post("/api/flags")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(invalidRequest)))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.title").value("Validation Failed"))
                .andExpect(jsonPath("$.errors.flagKey").exists())
                .andExpect(jsonPath("$.errors.rolloutPercentage").exists());

        // Evaluate matching context
        mockMvc.perform(post("/api/flags/eu-checkout/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(
                                new EvaluateFlagRequest("u-de", Map.of("country", "DE")))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.flagKey").value("eu-checkout"))
                .andExpect(jsonPath("$.enabled").value(true))
                .andExpect(jsonPath("$.reason").value("RULE_MATCHED"));

        // Evaluate non-matching context
        mockMvc.perform(post("/api/flags/eu-checkout/evaluate")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(
                                new EvaluateFlagRequest("u-us", Map.of("country", "US")))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.reason").value("RULE_NOT_MATCHED"));

        // Upsert existing flag returns 200 OK
        CreateOrUpdateFlagRequest updateRequest = new CreateOrUpdateFlagRequest(
                "eu-checkout",
                "Updated description",
                true,
                100,
                null
        );
        mockMvc.perform(post("/api/flags")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(updateRequest)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.description").value("Updated description"));

        // Delete returns 204 No Content and subsequent toggle returns 404 ProblemDetail
        mockMvc.perform(delete("/api/flags/eu-checkout"))
                .andExpect(status().isNoContent());

        mockMvc.perform(patch("/api/flags/eu-checkout/toggle"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.title").value("Feature Flag Not Found"))
                .andExpect(jsonPath("$.flagKey").value("eu-checkout"));

        // Evaluate missing flag returns fail-closed FLAG_NOT_FOUND
        mockMvc.perform(post("/api/flags/eu-checkout/evaluate"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.reason").value("FLAG_NOT_FOUND"));
    }

    private static String findUserIdForBucket(String flagOrSalt, int percentage, boolean included) throws Exception {
        java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
        for (int i = 0; i < 500; i++) {
            String candidate = "beta-" + i;
            byte[] hash = digest.digest((flagOrSalt + ":" + candidate).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            long unsigned = java.nio.ByteBuffer.wrap(hash).getLong();
            int bucket = (int) Long.remainderUnsigned(unsigned, 100L);
            if ((bucket < percentage) == included) {
                return candidate;
            }
        }
        throw new IllegalStateException("No candidate found");
    }
}
