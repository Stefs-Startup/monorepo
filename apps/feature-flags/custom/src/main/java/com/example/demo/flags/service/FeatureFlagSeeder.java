package com.example.demo.flags.service;

import com.example.demo.flags.model.AndRule;
import com.example.demo.flags.model.ComparisonOperator;
import com.example.demo.flags.model.ComparisonRule;
import com.example.demo.flags.model.FeatureFlag;
import com.example.demo.flags.model.FeatureFlagRepository;
import com.example.demo.flags.model.OrRule;
import com.example.demo.flags.model.RolloutRule;
import com.example.demo.flags.model.RuleNode;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * Seeds sample feature flags on application startup if they do not already exist.
 */
@Component
public class FeatureFlagSeeder implements ApplicationRunner {

    private final FeatureFlagRepository featureFlagRepository;
    private final ObjectMapper objectMapper;

    public FeatureFlagSeeder(FeatureFlagRepository featureFlagRepository, ObjectMapper objectMapper) {
        this.featureFlagRepository = featureFlagRepository;
        this.objectMapper = objectMapper;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        seedDefaultFlags();
    }

    @Transactional
    public void seedDefaultFlags() {
        seedIfAbsent(
                "task-summary-banner",
                "Enables GET /api/tasks/summary endpoint",
                true,
                100,
                null
        );

        RuleNode prioritySortingRule = new OrRule(
                new ComparisonRule("tier", ComparisonOperator.EQUALS, "enterprise"),
                new AndRule(
                        new ComparisonRule("email", ComparisonOperator.ENDS_WITH, "@beta.org"),
                        new RolloutRule("userId", 50, "task-priority-sorting")
                )
        );
        seedIfAbsent(
                "task-priority-sorting",
                "Sorts tasks by priority descending for enterprise users and 50% of @beta.org users",
                true,
                100,
                objectMapper.writeValueAsString(prioritySortingRule)
        );

        seedIfAbsent(
                "beta-bulk-complete",
                "Enables POST /api/tasks/bulk-complete beta endpoint",
                false,
                100,
                null
        );
    }

    private void seedIfAbsent(
            String flagKey,
            String description,
            boolean enabled,
            int rolloutPercentage,
            String ruleJson
    ) {
        if (!featureFlagRepository.existsByFlagKey(flagKey)) {
            featureFlagRepository.save(new FeatureFlag(
                    flagKey,
                    description,
                    enabled,
                    rolloutPercentage,
                    ruleJson
            ));
        }
    }
}
