package com.example.demo.flags.web;

import com.example.demo.flags.service.FeatureFlagService;
import com.example.demo.flags.service.FlagUserContext;
import dev.openfeature.sdk.FlagEvaluationDetails;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Exposes diagnostic endpoints for evaluating OpenFeature flags with {@code X-User-*} headers.
 */
@RestController
@RequestMapping("/api/flags")
public class FeatureFlagEvaluationController {

    private static final String WELCOME_FLAG_KEY = "welcome-message";
    private static final String DEFAULT_WELCOME_MESSAGE = "Welcome to Feature Flags Lab!";

    private final FeatureFlagService featureFlagService;

    public FeatureFlagEvaluationController(FeatureFlagService featureFlagService) {
        this.featureFlagService = featureFlagService;
    }

    @GetMapping("/{key}/evaluate")
    public FlagEvaluationResponse evaluateBooleanFlag(
            @PathVariable String key,
            HttpServletRequest request
    ) {
        FlagUserContext context = FlagUserContextResolver.fromRequest(request);
        FlagEvaluationDetails<Boolean> details = featureFlagService.evaluateBooleanDetails(key, context);
        return new FlagEvaluationResponse(
                details.getFlagKey(),
                Boolean.TRUE.equals(details.getValue()),
                details.getVariant(),
                details.getReason(),
                details.getErrorCode() != null ? details.getErrorCode().name() : null
        );
    }

    @GetMapping("/welcome")
    public WelcomeMessageResponse getWelcomeMessage(HttpServletRequest request) {
        FlagUserContext context = FlagUserContextResolver.fromRequest(request);
        FlagEvaluationDetails<String> details =
                featureFlagService.evaluateStringDetails(WELCOME_FLAG_KEY, DEFAULT_WELCOME_MESSAGE, context);
        return new WelcomeMessageResponse(
                details.getFlagKey(),
                details.getValue(),
                details.getVariant(),
                details.getReason()
        );
    }

    public record FlagEvaluationResponse(
            String flagKey,
            boolean value,
            String variant,
            String reason,
            String errorCode
    ) {
    }

    public record WelcomeMessageResponse(
            String flagKey,
            String message,
            String variant,
            String reason
    ) {
    }
}
