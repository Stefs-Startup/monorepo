package com.example.demo.flags.model;

import java.util.List;

/**
 * Logical conjunction node evaluating child rules with short-circuit semantics.
 */
public record AndRule(List<RuleNode> rules) implements RuleNode {

    public AndRule {
        if (rules == null || rules.isEmpty()) {
            throw new IllegalArgumentException("rules must not be null or empty");
        }
        rules = List.copyOf(rules);
    }

    public AndRule(RuleNode... rules) {
        this(rules == null ? List.of() : List.of(rules));
    }
}
