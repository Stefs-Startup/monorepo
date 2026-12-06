package com.example.demo.flags.web;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Gates a Spring MVC controller or handler method behind a custom feature flag.
 * Requests for disabled flags receive an RFC 7807 {@code 404 Not Found} {@code ProblemDetail}.
 */
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
public @interface RequireFeatureFlag {

    /**
     * Key of the feature flag that must evaluate to {@code true} for the request to proceed.
     */
    String value();
}
