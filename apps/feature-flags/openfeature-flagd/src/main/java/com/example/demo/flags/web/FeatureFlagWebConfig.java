package com.example.demo.flags.web;

import com.example.demo.flags.service.FeatureFlagService;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Registers {@link FeatureFlagInterceptor} across all {@code /api/**} routes.
 */
@Configuration
public class FeatureFlagWebConfig implements WebMvcConfigurer {

    private final FeatureFlagService featureFlagService;

    public FeatureFlagWebConfig(FeatureFlagService featureFlagService) {
        this.featureFlagService = featureFlagService;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new FeatureFlagInterceptor(featureFlagService))
                .addPathPatterns("/api/**");
    }
}
