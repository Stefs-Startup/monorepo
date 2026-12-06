package com.example.demo.flags.web;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * Gates an MVC controller or handler method behind an OpenFeature boolean flag.
 * Returns HTTP 404 Not Found (RFC 7807 ProblemDetail) when the flag evaluates to {@code false}.
 */
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface RequireFeatureFlag {
    String value();
}
