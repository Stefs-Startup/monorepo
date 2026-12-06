package com.example.demo.flags.web;

/**
 * Raised when a request targets an endpoint guarded by {@link RequireFeatureFlag}
 * whose flag evaluates to disabled for the current context.
 */
public class FeatureFlagDisabledException extends RuntimeException {

    private final String flagKey;

    public FeatureFlagDisabledException(String flagKey) {
        super("Feature flag '" + flagKey + "' is disabled for this context");
        this.flagKey = flagKey;
    }

    public String getFlagKey() {
        return flagKey;
    }
}
