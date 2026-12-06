package com.example.demo.flags.config;

import dev.openfeature.contrib.providers.flagd.Config;
import dev.openfeature.contrib.providers.flagd.FlagdOptions;
import dev.openfeature.contrib.providers.flagd.FlagdProvider;
import dev.openfeature.sdk.Client;
import dev.openfeature.sdk.OpenFeatureAPI;
import jakarta.annotation.PreDestroy;
import java.nio.file.Paths;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Configures the vendor-neutral OpenFeature {@link Client} backed by the Apache 2.0
 * {@code flagd} provider across {@code file}, {@code in-process}, and {@code rpc} resolver modes.
 */
@Configuration
public class OpenFeatureConfig {

    private final AtomicBoolean providerInitialized = new AtomicBoolean(false);

    @Bean
    public FlagdOptions flagdOptions(OpenFeatureProperties props) {
        String resolver = props.resolver().trim().toLowerCase(Locale.ROOT);
        FlagdOptions.FlagdOptionsBuilder builder = FlagdOptions.builder()
                .host(props.host())
                .port(props.port());

        switch (resolver) {
            case "file" -> {
                if (props.offlineFilePath() == null || props.offlineFilePath().isBlank()) {
                    throw new IllegalArgumentException(
                            "app.feature-flags.offline-file-path must be set when resolver is 'file'");
                }
                String absolutePath = Paths.get(props.offlineFilePath())
                        .toAbsolutePath()
                        .normalize()
                        .toString();
                builder.resolverType(Config.Resolver.FILE)
                        .offlineFlagSourcePath(absolutePath);
            }
            case "in-process" -> builder.resolverType(Config.Resolver.IN_PROCESS);
            case "rpc" -> builder.resolverType(Config.Resolver.RPC);
            default -> throw new IllegalArgumentException(
                    "Unsupported app.feature-flags.resolver '" + props.resolver()
                            + "'. Expected one of: file, in-process, rpc");
        }

        return builder.build();
    }

    @Bean
    public Client openFeatureClient(FlagdOptions options) {
        FlagdProvider provider = new FlagdProvider(options);
        OpenFeatureAPI api = OpenFeatureAPI.getInstance();
        api.setProviderAndWait(provider);
        providerInitialized.set(true);
        return api.getClient();
    }

    @PreDestroy
    public void shutdownOpenFeature() {
        if (providerInitialized.compareAndSet(true, false)) {
            OpenFeatureAPI.getInstance().shutdown();
        }
    }
}
