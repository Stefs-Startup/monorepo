package com.example.demo.flags.web;

import com.example.demo.flags.model.EvaluationContext;
import com.example.demo.flags.model.EvaluationResult;
import com.example.demo.flags.service.CreateOrUpdateFlagRequest;
import com.example.demo.flags.service.EvaluateFlagRequest;
import com.example.demo.flags.service.FeatureFlagService;
import com.example.demo.flags.service.FlagResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;

@RestController
@RequestMapping("/api/flags")
public class FeatureFlagController {

    private final FeatureFlagService featureFlagService;

    public FeatureFlagController(FeatureFlagService featureFlagService) {
        this.featureFlagService = featureFlagService;
    }

    @GetMapping
    public List<FlagResponse> listFlags() {
        return featureFlagService.listFlags();
    }

    @GetMapping("/{key}")
    public FlagResponse getFlag(@PathVariable String key) {
        return featureFlagService.getFlag(key);
    }

    @PostMapping
    public ResponseEntity<FlagResponse> createOrUpdateFlag(@Valid @RequestBody CreateOrUpdateFlagRequest request) {
        boolean existed = featureFlagService.exists(request.flagKey());
        FlagResponse saved = featureFlagService.createOrUpdateFlag(request);
        if (!existed) {
            URI location = ServletUriComponentsBuilder.fromCurrentRequest()
                    .path("/{key}")
                    .buildAndExpand(saved.flagKey())
                    .toUri();
            return ResponseEntity.created(location).body(saved);
        }
        return ResponseEntity.ok(saved);
    }

    @PatchMapping("/{key}/toggle")
    public FlagResponse toggleFlag(@PathVariable String key) {
        return featureFlagService.toggleFlag(key);
    }

    @DeleteMapping("/{key}")
    public ResponseEntity<Void> deleteFlag(@PathVariable String key) {
        featureFlagService.deleteFlag(key);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{key}/evaluate")
    public EvaluationResult evaluateFlag(
            @PathVariable String key,
            @RequestBody(required = false) EvaluateFlagRequest request,
            HttpServletRequest httpRequest
    ) {
        EvaluationContext context = (request != null)
                ? request.toContext()
                : EvaluationContextResolver.fromRequest(httpRequest);
        return featureFlagService.evaluate(key, context);
    }
}
