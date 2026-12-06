package com.example.demo.flags.model;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;

/**
 * Polymorphic AST node representing a targeting rule serialized as JSON.
 */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, include = JsonTypeInfo.As.PROPERTY, property = "type")
@JsonSubTypes({
        @JsonSubTypes.Type(value = LiteralRule.class, name = "literal"),
        @JsonSubTypes.Type(value = ComparisonRule.class, name = "comparison"),
        @JsonSubTypes.Type(value = RolloutRule.class, name = "rollout"),
        @JsonSubTypes.Type(value = AndRule.class, name = "and"),
        @JsonSubTypes.Type(value = OrRule.class, name = "or"),
        @JsonSubTypes.Type(value = NotRule.class, name = "not")
})
public sealed interface RuleNode
        permits LiteralRule, ComparisonRule, RolloutRule, AndRule, OrRule, NotRule {
}
