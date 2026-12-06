package com.example.demo.flags.engine;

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
import java.lang.reflect.Array;
import java.math.BigDecimal;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Collection;
import java.util.Map;
import java.util.Objects;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/**
 * Pure, dependency-free feature flag evaluation engine supporting kill-switches,
 * polymorphic targeting ASTs, and deterministic SHA-256 percentage rollouts.
 */
public class FeatureFlagEvaluator {

    public static final String REASON_FLAG_NOT_FOUND = "FLAG_NOT_FOUND";
    public static final String REASON_DISABLED_BY_KILL_SWITCH = "DISABLED_BY_KILL_SWITCH";
    public static final String REASON_RULE_MATCHED = "RULE_MATCHED";
    public static final String REASON_RULE_NOT_MATCHED = "RULE_NOT_MATCHED";
    public static final String REASON_RULE_PARSE_ERROR = "RULE_PARSE_ERROR";
    public static final String REASON_ROLLOUT_INCLUDED = "ROLLOUT_INCLUDED";
    public static final String REASON_ROLLOUT_EXCLUDED = "ROLLOUT_EXCLUDED";
    public static final String REASON_ENABLED = "ENABLED";

    private final ObjectMapper objectMapper;

    public FeatureFlagEvaluator(ObjectMapper objectMapper) {
        this.objectMapper = Objects.requireNonNull(objectMapper, "objectMapper must not be null");
    }

    public EvaluationResult evaluate(FeatureFlag flag, EvaluationContext context) {
        String flagKey = (flag == null) ? null : flag.getFlagKey();
        return evaluate(flagKey, flag, context);
    }

    public EvaluationResult evaluate(String flagKey, FeatureFlag flag, EvaluationContext context) {
        if (flag == null) {
            return new EvaluationResult(flagKey, false, REASON_FLAG_NOT_FOUND);
        }

        String resolvedKey = flag.getFlagKey();
        EvaluationContext safeContext = (context == null) ? EvaluationContext.empty() : context;

        if (!flag.isEnabled()) {
            return new EvaluationResult(resolvedKey, false, REASON_DISABLED_BY_KILL_SWITCH);
        }

        String ruleJson = flag.getRuleJson();
        if (ruleJson != null && !ruleJson.isBlank()) {
            RuleNode root;
            try {
                root = objectMapper.readValue(ruleJson, RuleNode.class);
            } catch (JacksonException | IllegalArgumentException | NullPointerException ex) {
                return new EvaluationResult(resolvedKey, false, REASON_RULE_PARSE_ERROR);
            }
            if (root == null) {
                return new EvaluationResult(resolvedKey, false, REASON_RULE_PARSE_ERROR);
            }
            boolean matched = evaluateRule(root, safeContext);
            return new EvaluationResult(
                    resolvedKey,
                    matched,
                    matched ? REASON_RULE_MATCHED : REASON_RULE_NOT_MATCHED
            );
        }

        int rolloutPercentage = flag.getRolloutPercentage();
        if (rolloutPercentage < 100) {
            if (rolloutPercentage <= 0
                    || safeContext.userId() == null
                    || safeContext.userId().isBlank()) {
                return new EvaluationResult(resolvedKey, false, REASON_ROLLOUT_EXCLUDED);
            }
            int bucket = sha256Bucket(resolvedKey + ":" + safeContext.userId());
            boolean included = bucket < rolloutPercentage;
            return new EvaluationResult(
                    resolvedKey,
                    included,
                    included ? REASON_ROLLOUT_INCLUDED : REASON_ROLLOUT_EXCLUDED
            );
        }

        return new EvaluationResult(resolvedKey, true, REASON_ENABLED);
    }

    public boolean evaluateRule(RuleNode node, EvaluationContext context) {
        if (node == null) {
            return false;
        }
        EvaluationContext safeContext = (context == null) ? EvaluationContext.empty() : context;

        if (node instanceof LiteralRule literal) {
            return literal.value();
        }
        if (node instanceof ComparisonRule comparison) {
            return evaluateComparison(comparison, safeContext);
        }
        if (node instanceof RolloutRule rollout) {
            return evaluateRollout(rollout, safeContext);
        }
        if (node instanceof AndRule and) {
            for (RuleNode child : and.rules()) {
                if (!evaluateRule(child, safeContext)) {
                    return false;
                }
            }
            return true;
        }
        if (node instanceof OrRule or) {
            for (RuleNode child : or.rules()) {
                if (evaluateRule(child, safeContext)) {
                    return true;
                }
            }
            return false;
        }
        if (node instanceof NotRule not) {
            return !evaluateRule(not.rule(), safeContext);
        }
        return false;
    }

    private static boolean evaluateRollout(RolloutRule rollout, EvaluationContext context) {
        if (rollout.percentage() <= 0) {
            return false;
        }
        Object attributeValue = context.getAttribute(rollout.attribute());
        if (attributeValue == null) {
            return false;
        }
        String valueAsString = String.valueOf(attributeValue);
        if (valueAsString.isBlank()) {
            return false;
        }
        int bucket = sha256Bucket(rollout.salt() + ":" + valueAsString);
        return bucket < rollout.percentage();
    }

    private static boolean evaluateComparison(ComparisonRule comparison, EvaluationContext context) {
        Object actual = context.getAttribute(comparison.attribute());
        Object expected = comparison.value();
        ComparisonOperator operator = comparison.operator();

        return switch (operator) {
            case EQUALS -> valuesEqual(actual, expected);
            case NOT_EQUALS -> !valuesEqual(actual, expected);
            case IN -> evaluateIn(actual, expected);
            case CONTAINS -> evaluateContains(actual, expected);
            case ENDS_WITH -> evaluateEndsWith(actual, expected);
        };
    }

    private static boolean evaluateIn(Object actual, Object expected) {
        if (actual == null || expected == null) {
            return false;
        }
        if (expected instanceof Collection<?> candidates) {
            for (Object candidate : candidates) {
                if (valuesEqual(actual, candidate)) {
                    return true;
                }
            }
            return false;
        }
        if (expected.getClass().isArray()) {
            int length = Array.getLength(expected);
            for (int i = 0; i < length; i++) {
                if (valuesEqual(actual, Array.get(expected, i))) {
                    return true;
                }
            }
            return false;
        }
        return false;
    }

    private static boolean evaluateContains(Object actual, Object expected) {
        if (actual == null || expected == null) {
            return false;
        }
        if (actual instanceof Collection<?> items) {
            for (Object item : items) {
                if (valuesEqual(item, expected)) {
                    return true;
                }
            }
            return false;
        }
        if (actual instanceof Map<?, ?>) {
            return false;
        }
        return String.valueOf(actual).contains(String.valueOf(expected));
    }

    private static boolean evaluateEndsWith(Object actual, Object expected) {
        if (actual == null || expected == null) {
            return false;
        }
        if (actual instanceof Collection<?> || actual instanceof Map<?, ?>) {
            return false;
        }
        return String.valueOf(actual).endsWith(String.valueOf(expected));
    }

    private static boolean valuesEqual(Object actual, Object expected) {
        if (actual == null || expected == null) {
            return actual == expected;
        }
        if (Objects.equals(actual, expected)) {
            return true;
        }
        if (actual instanceof Number aNum && expected instanceof Number eNum) {
            return numbersEqual(aNum, eNum);
        }
        if (isScalar(actual) && isScalar(expected)) {
            return String.valueOf(actual).equals(String.valueOf(expected));
        }
        return false;
    }

    private static boolean isScalar(Object value) {
        return value instanceof String
                || value instanceof Number
                || value instanceof Boolean
                || value instanceof Enum<?>;
    }

    private static boolean numbersEqual(Number a, Number b) {
        try {
            return new BigDecimal(a.toString()).compareTo(new BigDecimal(b.toString())) == 0;
        } catch (NumberFormatException ex) {
            return Double.compare(a.doubleValue(), b.doubleValue()) == 0;
        }
    }

    static int sha256Bucket(String input) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(input.getBytes(StandardCharsets.UTF_8));
            long unsigned = ByteBuffer.wrap(hash).getLong();
            return (int) Long.remainderUnsigned(unsigned, 100L);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 algorithm not available", ex);
        }
    }
}
