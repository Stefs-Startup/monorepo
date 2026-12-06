package com.example.demo.flags.engine;

import static org.assertj.core.api.Assertions.assertThat;

import com.example.demo.flags.model.AndRule;
import com.example.demo.flags.model.ComparisonOperator;
import com.example.demo.flags.model.ComparisonRule;
import com.example.demo.flags.model.EvaluationContext;
import com.example.demo.flags.model.EvaluationResult;
import com.example.demo.flags.model.FeatureFlag;
import com.example.demo.flags.model.LiteralRule;
import com.example.demo.flags.model.NotRule;
import com.example.demo.flags.model.OrRule;
import com.example.demo.flags.model.RolloutRule;
import com.example.demo.flags.model.RuleNode;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class FeatureFlagEvaluatorTest {

    private ObjectMapper objectMapper;
    private FeatureFlagEvaluator evaluator;

    @BeforeEach
    void setUp() {
        objectMapper = JsonMapper.builder().build();
        evaluator = new FeatureFlagEvaluator(objectMapper);
    }

    @Test
    void returnsFlagNotFoundWhenFlagIsMissing() {
        EvaluationResult result = evaluator.evaluate("missing-flag", null, EvaluationContext.empty());

        assertThat(result.flagKey()).isEqualTo("missing-flag");
        assertThat(result.enabled()).isFalse();
        assertThat(result.reason()).isEqualTo(FeatureFlagEvaluator.REASON_FLAG_NOT_FOUND);
    }

    @Test
    void returnsDisabledByKillSwitchEvenWhenRuleMatchesAndRolloutIs100() {
        String ruleJson = objectMapper.writeValueAsString(new LiteralRule(true));
        FeatureFlag flag = new FeatureFlag("kill-switch-flag", "Disabled flag", false, 100, ruleJson);

        EvaluationResult result = evaluator.evaluate(flag, new EvaluationContext("user-1", Map.of("tier", "enterprise")));

        assertThat(result.enabled()).isFalse();
        assertThat(result.reason()).isEqualTo(FeatureFlagEvaluator.REASON_DISABLED_BY_KILL_SWITCH);
    }

    @Test
    void returnsEnabledWhenFlagIsEnabledWithNoRulesAndFullRollout() {
        FeatureFlag flag = new FeatureFlag("simple-flag", "Always on", true, 100, null);

        EvaluationResult result = evaluator.evaluate(flag, null);

        assertThat(result.enabled()).isTrue();
        assertThat(result.reason()).isEqualTo(FeatureFlagEvaluator.REASON_ENABLED);
    }

    @Test
    void evaluatesLiteralAndComparisonOperators() {
        EvaluationContext context = new EvaluationContext(
                "user-42",
                Map.of(
                        "tier", "enterprise",
                        "email", "alice@beta.org",
                        "country", "DE",
                        "roles", List.of("admin", "tester"),
                        "level", 3
                )
        );

        assertThat(evaluator.evaluateRule(new LiteralRule(true), context)).isTrue();
        assertThat(evaluator.evaluateRule(new LiteralRule(false), context)).isFalse();

        assertThat(evaluator.evaluateRule(
                new ComparisonRule("tier", ComparisonOperator.EQUALS, "enterprise"), context)).isTrue();
        assertThat(evaluator.evaluateRule(
                new ComparisonRule("level", ComparisonOperator.EQUALS, "3"), context)).isTrue();
        assertThat(evaluator.evaluateRule(
                new ComparisonRule("tier", ComparisonOperator.EQUALS, "free"), context)).isFalse();

        assertThat(evaluator.evaluateRule(
                new ComparisonRule("country", ComparisonOperator.NOT_EQUALS, "US"), context)).isTrue();
        assertThat(evaluator.evaluateRule(
                new ComparisonRule("country", ComparisonOperator.NOT_EQUALS, "DE"), context)).isFalse();
        assertThat(evaluator.evaluateRule(
                new ComparisonRule("missing", ComparisonOperator.NOT_EQUALS, "US"), context)).isTrue();

        assertThat(evaluator.evaluateRule(
                new ComparisonRule("country", ComparisonOperator.IN, List.of("US", "DE", "FR")), context)).isTrue();
        assertThat(evaluator.evaluateRule(
                new ComparisonRule("country", ComparisonOperator.IN, List.of("US", "CA")), context)).isFalse();

        assertThat(evaluator.evaluateRule(
                new ComparisonRule("email", ComparisonOperator.CONTAINS, "beta"), context)).isTrue();
        assertThat(evaluator.evaluateRule(
                new ComparisonRule("roles", ComparisonOperator.CONTAINS, "admin"), context)).isTrue();
        assertThat(evaluator.evaluateRule(
                new ComparisonRule("roles", ComparisonOperator.CONTAINS, "guest"), context)).isFalse();

        assertThat(evaluator.evaluateRule(
                new ComparisonRule("email", ComparisonOperator.ENDS_WITH, "@beta.org"), context)).isTrue();
        assertThat(evaluator.evaluateRule(
                new ComparisonRule("email", ComparisonOperator.ENDS_WITH, "@acme.com"), context)).isFalse();
    }

    @Test
    void evaluatesNestedAstWithShortCircuitAndOrNotLogic() {
        RuleNode ast = new OrRule(
                new ComparisonRule("tier", ComparisonOperator.EQUALS, "enterprise"),
                new AndRule(
                        new ComparisonRule("email", ComparisonOperator.ENDS_WITH, "@beta.org"),
                        new NotRule(new ComparisonRule("blocked", ComparisonOperator.EQUALS, true))
                )
        );
        String json = objectMapper.writeValueAsString(ast);
        FeatureFlag flag = new FeatureFlag("nested-rule", "Nested AST", true, 100, json);

        // Short-circuits OR on first branch (enterprise) even without email/blocked attributes
        EvaluationResult enterpriseResult = evaluator.evaluate(
                flag, new EvaluationContext("u1", Map.of("tier", "enterprise")));
        assertThat(enterpriseResult.enabled()).isTrue();
        assertThat(enterpriseResult.reason()).isEqualTo(FeatureFlagEvaluator.REASON_RULE_MATCHED);

        // Short-circuits AND when first branch fails (not @beta.org)
        EvaluationResult nonBetaResult = evaluator.evaluate(
                flag, new EvaluationContext("u2", Map.of("tier", "free", "email", "u2@gmail.com")));
        assertThat(nonBetaResult.enabled()).isFalse();
        assertThat(nonBetaResult.reason()).isEqualTo(FeatureFlagEvaluator.REASON_RULE_NOT_MATCHED);

        // Matches second OR branch when @beta.org and not blocked
        EvaluationResult betaAllowed = evaluator.evaluate(
                flag, new EvaluationContext("u3", Map.of("tier", "free", "email", "u3@beta.org")));
        assertThat(betaAllowed.enabled()).isTrue();
        assertThat(betaAllowed.reason()).isEqualTo(FeatureFlagEvaluator.REASON_RULE_MATCHED);

        // Fails when NotRule negates blocked=true
        EvaluationResult betaBlocked = evaluator.evaluate(
                flag, new EvaluationContext("u4", Map.of("tier", "free", "email", "u4@beta.org", "blocked", true)));
        assertThat(betaBlocked.enabled()).isFalse();
        assertThat(betaBlocked.reason()).isEqualTo(FeatureFlagEvaluator.REASON_RULE_NOT_MATCHED);
    }

    @Test
    void flagLevelRolloutIsDeterministicAndFailsClosedWithoutUserId() {
        FeatureFlag rollout50 = new FeatureFlag("gradual-flag", "50% rollout", true, 50, null);

        // Missing or blank userId must fail closed
        assertThat(evaluator.evaluate(rollout50, EvaluationContext.empty()))
                .isEqualTo(new EvaluationResult("gradual-flag", false, FeatureFlagEvaluator.REASON_ROLLOUT_EXCLUDED));
        assertThat(evaluator.evaluate(rollout50, new EvaluationContext("   ", Map.of())))
                .isEqualTo(new EvaluationResult("gradual-flag", false, FeatureFlagEvaluator.REASON_ROLLOUT_EXCLUDED));

        // 0% rollout always excludes even with valid userId
        FeatureFlag rollout0 = new FeatureFlag("zero-flag", "0% rollout", true, 0, null);
        assertThat(evaluator.evaluate(rollout0, new EvaluationContext("user-1", Map.of())).enabled()).isFalse();

        // Consistency check: repeated evaluation yields identical result
        EvaluationContext ctx = new EvaluationContext("consistent-user-99", Map.of());
        EvaluationResult first = evaluator.evaluate(rollout50, ctx);
        for (int i = 0; i < 50; i++) {
            assertThat(evaluator.evaluate(rollout50, ctx)).isEqualTo(first);
        }

        // Distribution check across 1,000 synthetic users
        int includedCount = 0;
        for (int i = 0; i < 1000; i++) {
            EvaluationResult res = evaluator.evaluate(rollout50, new EvaluationContext("user-" + i, Map.of()));
            if (res.enabled()) {
                assertThat(res.reason()).isEqualTo(FeatureFlagEvaluator.REASON_ROLLOUT_INCLUDED);
                includedCount++;
            } else {
                assertThat(res.reason()).isEqualTo(FeatureFlagEvaluator.REASON_ROLLOUT_EXCLUDED);
            }
        }
        assertThat(includedCount).isBetween(420, 580);
    }

    @Test
    void astRolloutRuleIsDeterministicUsingSaltAndAttribute() {
        RuleNode rule = new RolloutRule("userId", 50, "task-priority-sorting");
        String json = objectMapper.writeValueAsString(rule);
        FeatureFlag flag = new FeatureFlag("task-priority-sorting", "AST rollout", true, 100, json);

        // Missing userId fails closed
        assertThat(evaluator.evaluate(flag, EvaluationContext.empty()).enabled()).isFalse();

        String includedUser = findBetaUserInBucket("task-priority-sorting", 50, true);
        String excludedUser = findBetaUserInBucket("task-priority-sorting", 50, false);

        for (int i = 0; i < 20; i++) {
            assertThat(evaluator.evaluate(flag, new EvaluationContext(includedUser, Map.of())).enabled()).isTrue();
            assertThat(evaluator.evaluate(flag, new EvaluationContext(excludedUser, Map.of())).enabled()).isFalse();
        }
    }

    @Test
    void failsClosedWithRuleParseErrorOnInvalidJsonOrMalformedAst() {
        List<String> invalidRules = List.of(
                "{not-json",
                "null",
                "{\"type\":\"unknown\"}",
                "{\"type\":\"and\",\"rules\":[]}",
                "{\"type\":\"comparison\",\"operator\":\"EQUALS\",\"value\":\"x\"}",
                "{\"type\":\"rollout\",\"attribute\":\"userId\",\"percentage\":150,\"salt\":\"s\"}"
        );

        for (String badJson : invalidRules) {
            FeatureFlag flag = new FeatureFlag("bad-rule-flag", "Invalid rule", true, 100, badJson);
            EvaluationResult result = evaluator.evaluate(flag, new EvaluationContext("user-1", Map.of()));

            assertThat(result.enabled()).isFalse();
            assertThat(result.reason()).isEqualTo(FeatureFlagEvaluator.REASON_RULE_PARSE_ERROR);
        }
    }

    private static String findBetaUserInBucket(String salt, int percentage, boolean shouldInclude) {
        for (int i = 0; i < 500; i++) {
            String candidate = "beta-user-" + i;
            boolean inBucket = FeatureFlagEvaluator.sha256Bucket(salt + ":" + candidate) < percentage;
            if (inBucket == shouldInclude) {
                return candidate;
            }
        }
        throw new IllegalStateException("Could not find matching rollout bucket candidate");
    }
}
