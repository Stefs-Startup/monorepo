package com.example.demo.flags.service;

public class FeatureFlagNotFoundException extends RuntimeException {

    private final String flagKey;

    public FeatureFlagNotFoundException(String flagKey) {
        super("Feature flag not found with key: " + flagKey);
        this.flagKey = flagKey;
    }

    public String getFlagKey() {
        return flagKey;
    }
}
