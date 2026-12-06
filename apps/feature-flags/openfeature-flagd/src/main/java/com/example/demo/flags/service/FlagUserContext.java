package com.example.demo.flags.service;

/**
 * Request-scoped user targeting attributes passed to feature flag evaluations.
 */
public record FlagUserContext(
        String userId,
        String tier,
        String email,
        String country
) {
    public static final FlagUserContext EMPTY = new FlagUserContext(null, null, null, null);
}
