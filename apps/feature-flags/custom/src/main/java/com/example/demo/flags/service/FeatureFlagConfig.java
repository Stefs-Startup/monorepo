package com.example.demo.flags.service;

import com.example.demo.flags.engine.FeatureFlagEvaluator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.ObjectMapper;

/**
 * Exposes the framework-free {@link FeatureFlagEvaluator} as a Spring bean.
 */
@Configuration
public class FeatureFlagConfig {

    @Bean
    public FeatureFlagEvaluator featureFlagEvaluator(ObjectMapper objectMapper) {
        return new FeatureFlagEvaluator(objectMapper);
    }
}
