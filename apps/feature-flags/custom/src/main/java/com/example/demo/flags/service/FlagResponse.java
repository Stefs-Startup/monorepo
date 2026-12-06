package com.example.demo.flags.service;

import com.example.demo.flags.model.FeatureFlag;
import java.time.Instant;

/**
 * Outbound representation of a persisted feature flag.
 */
public record FlagResponse(
        Long id,
        String flagKey,
        String description,
        boolean enabled,
        int rolloutPercentage,
        String ruleJson,
        Instant updatedAt
) {
    public static FlagResponse from(FeatureFlag flag) {
        return new FlagResponse(
                flag.getId(),
                flag.getFlagKey(),
                flag.getDescription(),
                flag.isEnabled(),
                flag.getRolloutPercentage(),
                flag.getRuleJson(),
                flag.getUpdatedAt()
        );
    }
}
