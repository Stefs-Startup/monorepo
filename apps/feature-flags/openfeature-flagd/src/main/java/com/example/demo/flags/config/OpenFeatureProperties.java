package com.example.demo.flags.config;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

/**
 * Type-safe configuration properties for CNCF OpenFeature and the flagd provider.
 */
@Validated
@ConfigurationProperties(prefix = "app.feature-flags")
public record OpenFeatureProperties(
        @NotBlank String resolver,
        String offlineFilePath,
        @NotBlank String host,
        @Min(1) @Max(65535) int port
) {
}
