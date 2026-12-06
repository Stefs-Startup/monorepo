package com.example.demo.flags.service;

import com.example.demo.flags.model.EvaluationContext;
import java.util.Map;

/**
 * Inbound payload for testing flag evaluation with an explicit user context.
 */
public record EvaluateFlagRequest(
        String userId,
        Map<String, Object> attributes
) {
    public EvaluationContext toContext() {
        return new EvaluationContext(userId, attributes);
    }
}
