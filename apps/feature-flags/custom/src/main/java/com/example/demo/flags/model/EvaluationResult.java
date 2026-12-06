package com.example.demo.flags.model;

/**
 * Result of evaluating a feature flag for a given context, including the decision reason.
 */
public record EvaluationResult(String flagKey, boolean enabled, String reason) {
}
