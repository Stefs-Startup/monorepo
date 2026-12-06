package com.example.demo.flags.model;

/**
 * Deterministic percentage rollout leaf node hashed on {@code salt + ":" + attributeValue}.
 */
public record RolloutRule(
        String attribute,
        int percentage,
        String salt
) implements RuleNode {

    public RolloutRule {
        if (attribute == null || attribute.isBlank()) {
            throw new IllegalArgumentException("attribute must not be blank");
        }
        if (percentage < 0 || percentage > 100) {
            throw new IllegalArgumentException("percentage must be between 0 and 100");
        }
        salt = (salt == null) ? "" : salt;
    }
}
