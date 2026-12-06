package com.example.demo.flags.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;

/**
 * JPA entity storing a feature flag definition, kill-switch state, rollout percentage, and optional JSON targeting AST.
 */
@Entity
@Table(name = "feature_flags")
public class FeatureFlag {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "flag_key", nullable = false, unique = true, length = 120)
    private String flagKey;

    @Column(length = 500)
    private String description;

    @Column(nullable = false)
    private boolean enabled;

    @Column(nullable = false)
    private int rolloutPercentage;

    @Column(columnDefinition = "TEXT")
    private String ruleJson;

    @Column(nullable = false)
    private Instant updatedAt;

    protected FeatureFlag() {
    }

    public FeatureFlag(
            String flagKey,
            String description,
            boolean enabled,
            int rolloutPercentage,
            String ruleJson
    ) {
        String normalizedKey = Objects.requireNonNull(flagKey, "flagKey must not be null").trim();
        if (normalizedKey.isEmpty()) {
            throw new IllegalArgumentException("flagKey must not be blank");
        }
        validateRolloutPercentage(rolloutPercentage);
        this.flagKey = normalizedKey;
        this.description = description;
        this.enabled = enabled;
        this.rolloutPercentage = rolloutPercentage;
        this.ruleJson = ruleJson;
        this.updatedAt = Instant.now();
    }

    public Long getId() {
        return id;
    }

    public String getFlagKey() {
        return flagKey;
    }

    public String getDescription() {
        return description;
    }

    public boolean isEnabled() {
        return enabled;
    }

    public int getRolloutPercentage() {
        return rolloutPercentage;
    }

    public String getRuleJson() {
        return ruleJson;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void update(String description, boolean enabled, int rolloutPercentage, String ruleJson) {
        validateRolloutPercentage(rolloutPercentage);
        this.description = description;
        this.enabled = enabled;
        this.rolloutPercentage = rolloutPercentage;
        this.ruleJson = ruleJson;
        this.updatedAt = Instant.now();
    }

    public void toggle() {
        this.enabled = !this.enabled;
        this.updatedAt = Instant.now();
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
        this.updatedAt = Instant.now();
    }

    private static void validateRolloutPercentage(int rolloutPercentage) {
        if (rolloutPercentage < 0 || rolloutPercentage > 100) {
            throw new IllegalArgumentException("rolloutPercentage must be between 0 and 100");
        }
    }
}
