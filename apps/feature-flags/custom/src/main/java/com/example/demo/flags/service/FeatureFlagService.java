package com.example.demo.flags.service;

import com.example.demo.flags.engine.FeatureFlagEvaluator;
import com.example.demo.flags.model.EvaluationContext;
import com.example.demo.flags.model.EvaluationResult;
import com.example.demo.flags.model.FeatureFlag;
import com.example.demo.flags.model.FeatureFlagRepository;
import java.util.List;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class FeatureFlagService {

    private final FeatureFlagRepository featureFlagRepository;
    private final FeatureFlagEvaluator featureFlagEvaluator;

    public FeatureFlagService(
            FeatureFlagRepository featureFlagRepository,
            FeatureFlagEvaluator featureFlagEvaluator
    ) {
        this.featureFlagRepository = featureFlagRepository;
        this.featureFlagEvaluator = featureFlagEvaluator;
    }

    public List<FlagResponse> listFlags() {
        return featureFlagRepository.findAll(Sort.by("flagKey")).stream()
                .map(FlagResponse::from)
                .toList();
    }

    public FlagResponse getFlag(String flagKey) {
        return FlagResponse.from(findFlagOrThrow(flagKey));
    }

    public boolean exists(String flagKey) {
        if (flagKey == null || flagKey.isBlank()) {
            return false;
        }
        return featureFlagRepository.existsByFlagKey(flagKey.trim());
    }

    @Transactional
    public FlagResponse createOrUpdateFlag(CreateOrUpdateFlagRequest request) {
        String normalizedKey = request.flagKey().trim();
        String normalizedDescription = normalizeNullableText(request.description());
        String normalizedRuleJson = normalizeNullableText(request.ruleJson());

        FeatureFlag flag = featureFlagRepository.findByFlagKey(normalizedKey)
                .map(existing -> {
                    existing.update(
                            normalizedDescription,
                            request.enabled(),
                            request.rolloutPercentage(),
                            normalizedRuleJson
                    );
                    return existing;
                })
                .orElseGet(() -> new FeatureFlag(
                        normalizedKey,
                        normalizedDescription,
                        request.enabled(),
                        request.rolloutPercentage(),
                        normalizedRuleJson
                ));

        FeatureFlag saved = featureFlagRepository.save(flag);
        return FlagResponse.from(saved);
    }

    @Transactional
    public FlagResponse toggleFlag(String flagKey) {
        FeatureFlag flag = findFlagOrThrow(flagKey);
        flag.toggle();
        FeatureFlag saved = featureFlagRepository.save(flag);
        return FlagResponse.from(saved);
    }

    @Transactional
    public void deleteFlag(String flagKey) {
        FeatureFlag flag = findFlagOrThrow(flagKey);
        featureFlagRepository.delete(flag);
    }

    public EvaluationResult evaluate(String flagKey, EvaluationContext context) {
        if (flagKey == null || flagKey.isBlank()) {
            return new EvaluationResult(flagKey, false, FeatureFlagEvaluator.REASON_FLAG_NOT_FOUND);
        }
        String normalizedKey = flagKey.trim();
        FeatureFlag flag = featureFlagRepository.findByFlagKey(normalizedKey).orElse(null);
        return featureFlagEvaluator.evaluate(normalizedKey, flag, context);
    }

    public boolean isEnabled(String flagKey, EvaluationContext context) {
        return evaluate(flagKey, context).enabled();
    }

    private FeatureFlag findFlagOrThrow(String flagKey) {
        String normalizedKey = (flagKey == null) ? "" : flagKey.trim();
        return featureFlagRepository.findByFlagKey(normalizedKey)
                .orElseThrow(() -> new FeatureFlagNotFoundException(flagKey));
    }

    private static String normalizeNullableText(String text) {
        return (text == null || text.isBlank()) ? null : text.trim();
    }
}
