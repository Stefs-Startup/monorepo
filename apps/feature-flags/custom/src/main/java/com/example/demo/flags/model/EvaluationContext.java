package com.example.demo.flags.model;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Immutable evaluation context passed into the feature flag engine.
 */
public record EvaluationContext(String userId, Map<String, Object> attributes) {

    public EvaluationContext {
        attributes = (attributes == null || attributes.isEmpty())
                ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(attributes));
    }

    public static EvaluationContext empty() {
        return new EvaluationContext(null, Map.of());
    }

    /**
     * Resolves an attribute by name, falling back to {@code userId} when {@code "userId"} is requested.
     */
    public Object getAttribute(String key) {
        if (key == null) {
            return null;
        }
        Object value = attributes.get(key);
        if (value != null) {
            return value;
        }
        if ("userId".equals(key)) {
            return userId;
        }
        return null;
    }
}
