package com.example.demo.flags.web;

import com.example.demo.flags.service.FeatureFlagService;
import com.example.demo.flags.service.FlagUserContext;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * Evaluates {@link RequireFeatureFlag} annotations on {@code /api/**} handlers
 * and rejects disabled endpoints with {@link FeatureFlagDisabledException} (404 ProblemDetail).
 */
public class FeatureFlagInterceptor implements HandlerInterceptor {

    private final FeatureFlagService featureFlagService;

    public FeatureFlagInterceptor(FeatureFlagService featureFlagService) {
        this.featureFlagService = featureFlagService;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!(handler instanceof HandlerMethod handlerMethod)) {
            return true;
        }

        RequireFeatureFlag annotation = handlerMethod.getMethodAnnotation(RequireFeatureFlag.class);
        if (annotation == null) {
            annotation = AnnotatedElementUtils.findMergedAnnotation(
                    handlerMethod.getBeanType(),
                    RequireFeatureFlag.class
            );
        }
        if (annotation == null) {
            return true;
        }

        FlagUserContext userContext = FlagUserContextResolver.fromRequest(request);
        if (!featureFlagService.isEnabled(annotation.value(), userContext)) {
            throw new FeatureFlagDisabledException(annotation.value());
        }
        return true;
    }
}
