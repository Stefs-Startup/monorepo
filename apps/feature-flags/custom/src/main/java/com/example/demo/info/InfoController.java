package com.example.demo.info;

import com.example.demo.config.AppProperties;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/info")
public class InfoController {

    private final AppProperties appProperties;

    public InfoController(AppProperties appProperties) {
        this.appProperties = appProperties;
    }

    @GetMapping
    public InfoResponse info() {
        return new InfoResponse(
                appProperties.name(),
                appProperties.environment(),
                appProperties.greeting()
        );
    }

    public record InfoResponse(String name, String environment, String greeting) {
    }
}
