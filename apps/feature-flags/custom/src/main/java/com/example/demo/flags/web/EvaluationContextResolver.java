package com.example.demo.flags.web;

import com.example.demo.flags.model.EvaluationContext;
import jakarta.servlet.http.HttpServletRequest;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Extracts user targeting attributes from standard {@code X-User-*} HTTP headers.
 */
public final class EvaluationContextResolver {

    public static final String HEADER_USER_ID = "X-User-Id";
    public static final String HEADER_USER_TIER = "X-User-Tier";
    public static final String HEADER_USER_EMAIL = "X-User-Email";
    public static final String HEADER_USER_COUNTRY = "X-User-Country";

    private EvaluationContextResolver() {
    }

    public static EvaluationContext fromRequest(HttpServletRequest request) {
        if (request == null) {
            return EvaluationContext.empty();
        }
        String userId = normalizeHeader(request.getHeader(HEADER_USER_ID));
        Map<String, Object> attributes = new LinkedHashMap<>();
        putIfPresent(attributes, "tier", request.getHeader(HEADER_USER_TIER));
        putIfPresent(attributes, "email", request.getHeader(HEADER_USER_EMAIL));
        putIfPresent(attributes, "country", request.getHeader(HEADER_USER_COUNTRY));
        return new EvaluationContext(userId, attributes);
    }

    private static void putIfPresent(Map<String, Object> attributes, String key, String rawValue) {
        String value = normalizeHeader(rawValue);
        if (value != null) {
            attributes.put(key, value);
        }
    }

    private static String normalizeHeader(String rawValue) {
        return (rawValue == null || rawValue.isBlank()) ? null : rawValue.trim();
    }
}
