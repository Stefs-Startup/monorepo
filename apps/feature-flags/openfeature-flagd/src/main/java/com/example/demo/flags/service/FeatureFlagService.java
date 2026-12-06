package com.example.demo.flags.service;

import dev.openfeature.sdk.Client;
import dev.openfeature.sdk.EvaluationContext;
import dev.openfeature.sdk.FlagEvaluationDetails;
import dev.openfeature.sdk.MutableContext;
import org.springframework.stereotype.Service;

/**
 * Vendor-agnostic wrapper around the OpenFeature {@link Client}.
 * Application controllers and services depend only on this service and never on flagd directly.
 */
@Service
public class FeatureFlagService {

    private final Client client;

    public FeatureFlagService(Client client) {
        this.client = client;
    }

    public boolean isEnabled(String key, FlagUserContext ctx) {
        return Boolean.TRUE.equals(client.getBooleanValue(key, false, toEvaluationContext(ctx)));
    }

    public FlagEvaluationDetails<Boolean> evaluateBooleanDetails(String key, FlagUserContext ctx) {
        return client.getBooleanDetails(key, false, toEvaluationContext(ctx));
    }

    public String getStringValue(String key, String defaultValue, FlagUserContext ctx) {
        return client.getStringValue(key, defaultValue, toEvaluationContext(ctx));
    }

    public FlagEvaluationDetails<String> evaluateStringDetails(String key, String defaultValue, FlagUserContext ctx) {
        return client.getStringDetails(key, defaultValue, toEvaluationContext(ctx));
    }

    private static EvaluationContext toEvaluationContext(FlagUserContext ctx) {
        MutableContext context = new MutableContext();
        if (ctx == null) {
            return context;
        }
        if (hasText(ctx.userId())) {
            String userId = ctx.userId().trim();
            context.setTargetingKey(userId);
            context.add("userId", userId);
        }
        if (hasText(ctx.tier())) {
            context.add("tier", ctx.tier().trim());
        }
        if (hasText(ctx.email())) {
            context.add("email", ctx.email().trim());
        }
        if (hasText(ctx.country())) {
            context.add("country", ctx.country().trim());
        }
        return context;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
