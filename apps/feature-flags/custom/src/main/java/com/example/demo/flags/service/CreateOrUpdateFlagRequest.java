package com.example.demo.flags.service;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Inbound payload for creating or updating a feature flag.
 */
public record CreateOrUpdateFlagRequest(
        @NotBlank(message = "flagKey must not be blank")
        @Size(max = 120, message = "flagKey must be at most 120 characters")
        String flagKey,

        @Size(max = 500, message = "description must be at most 500 characters")
        String description,

        boolean enabled,

        @Min(value = 0, message = "rolloutPercentage must be between 0 and 100")
        @Max(value = 100, message = "rolloutPercentage must be between 0 and 100")
        Integer rolloutPercentage,

        String ruleJson
) {
    public CreateOrUpdateFlagRequest {
        if (rolloutPercentage == null) {
            rolloutPercentage = 100;
        }
    }
}
