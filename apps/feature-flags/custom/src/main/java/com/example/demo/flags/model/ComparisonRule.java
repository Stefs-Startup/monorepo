package com.example.demo.flags.model;

/**
 * Attribute comparison leaf node in a targeting AST.
 */
public record ComparisonRule(
        String attribute,
        ComparisonOperator operator,
        Object value
) implements RuleNode {

    public ComparisonRule {
        if (attribute == null || attribute.isBlank()) {
            throw new IllegalArgumentException("attribute must not be blank");
        }
        if (operator == null) {
            throw new IllegalArgumentException("operator must not be null");
        }
    }
}
