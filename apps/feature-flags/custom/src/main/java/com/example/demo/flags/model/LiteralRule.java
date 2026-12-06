package com.example.demo.flags.model;

/**
 * Constant boolean leaf node in a targeting AST.
 */
public record LiteralRule(boolean value) implements RuleNode {
}
