package com.example.demo.flags.model;

import java.util.List;

/**
 * Logical disjunction node evaluating child rules with short-circuit semantics.
 */
public record OrRule(List<RuleNode> rules) implements RuleNode {

    public OrRule {
        if (rules == null || rules.isEmpty()) {
            throw new IllegalArgumentException("rules must not be null or empty");
        }
        rules = List.copyOf(rules);
    }

    public OrRule(RuleNode... rules) {
        this(rules == null ? List.of() : List.of(rules));
    }
}
