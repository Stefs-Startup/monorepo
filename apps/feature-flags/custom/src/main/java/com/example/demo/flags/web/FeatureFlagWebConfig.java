package com.example.demo.flags.web;

import com.example.demo.flags.service.FeatureFlagService;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import tools.jackson.databind.ObjectMapper;

/**
 * Registers {@link FeatureFlagInterceptor} for all {@code /api/**} endpoints.
 */
@Configuration
public class FeatureFlagWebConfig implements WebMvcConfigurer {

    private final FeatureFlagService featureFlagService;
    private final ObjectMapper objectMapper;

    public FeatureFlagWebConfig(FeatureFlagService featureFlagService, ObjectMapper objectMapper) {
        this.featureFlagService = featureFlagService;
        this.objectMapper = objectMapper;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new FeatureFlagInterceptor(featureFlagService, objectMapper))
                .addPathPatterns("/api/**");
    }
}
