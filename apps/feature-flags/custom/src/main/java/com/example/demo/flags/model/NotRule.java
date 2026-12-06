package com.example.demo.flags.model;

/**
 * Logical negation node wrapping a child rule.
 */
public record NotRule(RuleNode rule) implements RuleNode {

    public NotRule {
        if (rule == null) {
            throw new IllegalArgumentException("rule must not be null");
        }
    }
}
