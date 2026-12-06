package com.example.demo.flags.web;

import com.example.demo.flags.model.EvaluationContext;
import com.example.demo.flags.model.EvaluationResult;
import com.example.demo.flags.service.FeatureFlagService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.net.URI;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import tools.jackson.databind.ObjectMapper;

/**
 * Intercepts {@code /api/**} handler methods annotated with {@link RequireFeatureFlag}
 * and responds with an RFC 7807 {@code 404 Not Found} {@link ProblemDetail} when disabled.
 */
public class FeatureFlagInterceptor implements HandlerInterceptor {

    private final FeatureFlagService featureFlagService;
    private final ObjectMapper objectMapper;

    public FeatureFlagInterceptor(FeatureFlagService featureFlagService, ObjectMapper objectMapper) {
        this.featureFlagService = featureFlagService;
        this.objectMapper = objectMapper;
    }

    @Override
    public boolean preHandle(
            HttpServletRequest request,
            HttpServletResponse response,
            Object handler
    ) throws Exception {
        if (!(handler instanceof HandlerMethod handlerMethod)) {
            return true;
        }

        RequireFeatureFlag annotation = AnnotatedElementUtils.findMergedAnnotation(
                handlerMethod.getMethod(), RequireFeatureFlag.class);
        if (annotation == null) {
            annotation = AnnotatedElementUtils.findMergedAnnotation(
                    handlerMethod.getBeanType(), RequireFeatureFlag.class);
        }
        if (annotation == null) {
            return true;
        }

        String flagKey = annotation.value();
        EvaluationContext context = EvaluationContextResolver.fromRequest(request);
        EvaluationResult result = featureFlagService.evaluate(flagKey, context);
        if (result != null && result.enabled()) {
            return true;
        }

        ProblemDetail problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.NOT_FOUND,
                "Feature flag '" + flagKey + "' is disabled for this request"
        );
        problem.setTitle("Feature Not Available");
        problem.setInstance(URI.create(request.getRequestURI()));
        problem.setProperty("flagKey", flagKey);
        if (result != null && result.reason() != null) {
            problem.setProperty("reason", result.reason());
        }

        response.setStatus(HttpStatus.NOT_FOUND.value());
        response.setCharacterEncoding("UTF-8");
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        objectMapper.writeValue(response.getWriter(), problem);
        return false;
    }
}
