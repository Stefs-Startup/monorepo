package com.example.demo.flags.web;

import com.example.demo.flags.service.FlagUserContext;
import jakarta.servlet.http.HttpServletRequest;

/**
 * Extracts {@link FlagUserContext} targeting attributes from {@code X-User-*} request headers.
 */
public final class FlagUserContextResolver {

    public static final String HEADER_USER_ID = "X-User-Id";
    public static final String HEADER_USER_TIER = "X-User-Tier";
    public static final String HEADER_USER_EMAIL = "X-User-Email";
    public static final String HEADER_USER_COUNTRY = "X-User-Country";

    private FlagUserContextResolver() {
    }

    public static FlagUserContext fromRequest(HttpServletRequest request) {
        if (request == null) {
            return FlagUserContext.EMPTY;
        }
        return new FlagUserContext(
                request.getHeader(HEADER_USER_ID),
                request.getHeader(HEADER_USER_TIER),
                request.getHeader(HEADER_USER_EMAIL),
                request.getHeader(HEADER_USER_COUNTRY)
        );
    }
}
