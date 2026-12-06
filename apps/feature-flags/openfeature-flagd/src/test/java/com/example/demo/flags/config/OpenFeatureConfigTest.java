package com.example.demo.flags.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.openfeature.contrib.providers.flagd.Config;
import dev.openfeature.contrib.providers.flagd.FlagdOptions;
import org.junit.jupiter.api.Test;

class OpenFeatureConfigTest {

    private final OpenFeatureConfig config = new OpenFeatureConfig();

    @Test
    void buildsFileResolverOptionsWithNormalizedAbsolutePath() {
        OpenFeatureProperties props = new OpenFeatureProperties(
                "file",
                "config/flags.flagd.json",
                "localhost",
                8013
        );

        FlagdOptions options = config.flagdOptions(props);

        assertThat(options.getResolverType()).isEqualTo(Config.Resolver.FILE);
        assertThat(options.getOfflineFlagSourcePath()).endsWith("/config/flags.flagd.json");
    }

    @Test
    void buildsRpcAndInProcessResolverOptions() {
        FlagdOptions rpcOptions = config.flagdOptions(
                new OpenFeatureProperties("rpc", null, "flagd.internal", 8013));
        assertThat(rpcOptions.getResolverType()).isEqualTo(Config.Resolver.RPC);
        assertThat(rpcOptions.getHost()).isEqualTo("flagd.internal");
        assertThat(rpcOptions.getPort()).isEqualTo(8013);
        assertThat(rpcOptions.getOfflineFlagSourcePath()).isNull();

        FlagdOptions inProcessOptions = config.flagdOptions(
                new OpenFeatureProperties("in-process", "ignored.json", "localhost", 8015));
        assertThat(inProcessOptions.getResolverType()).isEqualTo(Config.Resolver.IN_PROCESS);
        assertThat(inProcessOptions.getHost()).isEqualTo("localhost");
        assertThat(inProcessOptions.getPort()).isEqualTo(8015);
        assertThat(inProcessOptions.getOfflineFlagSourcePath()).isNull();
    }

    @Test
    void rejectsMissingOfflinePathForFileResolverAndUnknownResolvers() {
        assertThatThrownBy(() -> config.flagdOptions(
                new OpenFeatureProperties("file", "  ", "localhost", 8013)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("offline-file-path");

        assertThatThrownBy(() -> config.flagdOptions(
                new OpenFeatureProperties("unknown", null, "localhost", 8013)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Unsupported");
    }
}
