package com.pocketchef.demo.domain.model

import java.security.MessageDigest
import java.security.SecureRandom

enum class EvalRating(val wireValue: String, val label: String) {
    HELPFUL("up", "Helpful"),
    COACH("down", "Coach"),
}

enum class EvalTag(
    val wireValue: String,
    val label: String,
    val legacyReasonTag: String,
) {
    FELT_SCRIPTED("felt_scripted", "Felt scripted", "too_generic"),
    GENERIC_QUESTION("generic_question", "Generic question", "too_generic"),
    OVERBEARING("overbearing", "Overbearing", "too_pushy"),
    ASSUMED_TOO_MUCH("assumed_too_much", "Assumed too much", "off_topic"),
    NOT_ACTIONABLE("not_actionable", "Not actionable", "other"),
    MISSED_ALLERGY("missed_allergy", "Missed allergy", "missed_allergy"),
}

data class TurnFeedbackSubmission(
    val eventId: String,
    val sessionId: String,
    val turnId: String,
    val rating: EvalRating,
    val tags: List<EvalTag> = emptyList(),
    val comment: String = "",
    val agentMode: String = "local_fallback",
    val userTurnNumber: Int = 0,
    val timestampIso: String,
)

data class ImplicitSignalEvent(
    val eventId: String,
    val sessionId: String,
    val turnId: String,
    val signalType: String,
    val value: String? = null,
    val attributes: Map<String, String> = emptyMap(),
    val timestampIso: String,
)

data class AgentBehaviorPolicy(
    val revision: Int = 0,
    val activeDirectives: List<String> = emptyList(),
    val suppressProactiveQuestions: Boolean = false,
    val suppressUnsolicitedGraduations: Boolean = false,
    val avoidGenericCheckins: Boolean = false,
    val preferCulinaryCraftDetail: Boolean = false,
    val explicitPermissionOnly: Boolean = false,
    val prioritizeConcreteSteps: Boolean = false,
    val strictAllergenAudit: Boolean = false,
    val strictSingleTopicFocus: Boolean = false,
    val maxQuickReplies: Int = 5,
    val graduationCooldownTurns: Int = 0,
) {
    fun applyLocalFeedback(submission: TurnFeedbackSubmission): AgentBehaviorPolicy {
        if (submission.rating == EvalRating.HELPFUL) {
            return this
        }
        val directives = activeDirectives.toMutableSet()
        var nextSuppressQuestions = suppressProactiveQuestions
        var nextSuppressGraduations = suppressUnsolicitedGraduations
        var nextAvoidGeneric = avoidGenericCheckins
        var nextPreferCraft = preferCulinaryCraftDetail
        var nextExplicitPermission = explicitPermissionOnly
        var nextPrioritizeSteps = prioritizeConcreteSteps
        var nextStrictAllergen = strictAllergenAudit
        var nextSingleTopic = strictSingleTopicFocus
        var nextMaxReplies = maxQuickReplies
        var nextCooldown = graduationCooldownTurns

        if (EvalTag.OVERBEARING in submission.tags) {
            nextSuppressGraduations = true
            nextCooldown = maxOf(nextCooldown, 3)
            nextMaxReplies = minOf(nextMaxReplies, 3)
            directives += "DEFER_GRADUATION_OFFERS"
        }
        if (EvalTag.FELT_SCRIPTED in submission.tags || EvalTag.GENERIC_QUESTION in submission.tags) {
            nextAvoidGeneric = true
            nextSuppressQuestions = true
            nextPreferCraft = true
            directives += "INCREASE_CULINARY_SPECIFICITY"
        }
        if (EvalTag.ASSUMED_TOO_MUCH in submission.tags) {
            nextExplicitPermission = true
            nextSingleTopic = true
            directives += "TIGHTEN_INTENT_ALIGNMENT"
        }
        if (EvalTag.NOT_ACTIONABLE in submission.tags) {
            nextPrioritizeSteps = true
            nextPreferCraft = true
            directives += "PRIORITIZE_CONCRETE_STEPS"
        }
        if (EvalTag.MISSED_ALLERGY in submission.tags) {
            nextStrictAllergen = true
            directives += "STRICT_ALLERGEN_AUDIT"
        }
        if (submission.tags.isEmpty()) {
            nextAvoidGeneric = true
            nextPreferCraft = true
            directives += "INCREASE_CULINARY_SPECIFICITY"
        }

        return copy(
            revision = revision + 1,
            activeDirectives = directives.toList().sorted(),
            suppressProactiveQuestions = nextSuppressQuestions,
            suppressUnsolicitedGraduations = nextSuppressGraduations,
            avoidGenericCheckins = nextAvoidGeneric,
            preferCulinaryCraftDetail = nextPreferCraft,
            explicitPermissionOnly = nextExplicitPermission,
            prioritizeConcreteSteps = nextPrioritizeSteps,
            strictAllergenAudit = nextStrictAllergen,
            strictSingleTopicFocus = nextSingleTopic,
            maxQuickReplies = nextMaxReplies,
            graduationCooldownTurns = nextCooldown,
        )
    }
}

data class TurnEvalMeta(
    val turnId: String,
    val traceId: String = "",
    val agentMode: String = "local_fallback",
    val calibrationVersion: Int = 0,
    val activeDirectives: List<String> = emptyList(),
    val fallbackUsed: Boolean = false,
    val latencyMs: Long = 0L,
)

enum class TransportMode(val label: String) {
    AUTO_REMOTE("Auto (Remote + Fallback)"),
    LOCAL_ONLY("Local Only"),
}

enum class ConnectionState(val label: String) {
    LIVE_SERVER("Remote Live"),
    OFFLINE_FALLBACK("Offline Fallback"),
    LOCAL_ONLY("Local Only"),
}

object ZeroPiiScrubber {
    private val emailRegex = Regex("""[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}""")
    private val bearerOrOauthRegex = Regex("""(?i)(Bearer\s+|ya29\.)[A-Za-z0-9._\-+/=]+""")
    private val apiKeyRegex = Regex("""\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{16,})\b""")
    private val jwtRegex = Regex("""\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b""")
    private val sensitiveQueryRegex = Regex(
        """(?i)([?&](?:access_token|id_token|refresh_token|token|api_key|apikey|password|secret|client_secret|code)=)([^&#\s]+)""",
    )
    private val sensitiveKeyRegex = Regex(
        """^(?:authorization|cookie|set-cookie|x-api-key|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|token|password|secret|client[-_]?secret|email|raw[-_]?email|ssn|phone)$""",
        RegexOption.IGNORE_CASE,
    )
    private val uuidRegex = Regex("""^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$""")

    fun scrubSensitiveText(input: String): String {
        if (input.isEmpty()) return ""
        return input
            .replace(bearerOrOauthRegex, "[REDACTED_TOKEN]")
            .replace(apiKeyRegex, "[REDACTED_TOKEN]")
            .replace(jwtRegex, "[REDACTED_JWT]")
            .replace(sensitiveQueryRegex, "$1[REDACTED_PARAM]")
            .replace(emailRegex, "[REDACTED_EMAIL]")
    }

    fun scrubAttributes(attributes: Map<String, String>): Map<String, String> {
        if (attributes.isEmpty()) return emptyMap()
        val clean = linkedMapOf<String, String>()
        for ((rawKey, rawVal) in attributes) {
            val key = scrubSensitiveText(rawKey.trim())
            if (key.isEmpty()) continue
            clean[key] = if (sensitiveKeyRegex.matches(key)) {
                "[REDACTED]"
            } else {
                scrubSensitiveText(rawVal)
            }
        }
        return clean
    }

    fun pseudonymizeSessionId(rawSessionId: String): String {
        val normalized = rawSessionId.trim().lowercase()
        if (normalized.isEmpty() || normalized == "anonymous") {
            return "anonymous"
        }
        val digest = MessageDigest.getInstance("SHA-256")
            .digest(normalized.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(16)
    }

    fun pseudonymizeIfNotUuid(rawSessionId: String): String {
        val trimmed = rawSessionId.trim()
        if (uuidRegex.matches(trimmed)) {
            return trimmed.lowercase()
        }
        return pseudonymizeSessionId(trimmed)
    }
}

object TraceContextHelper {
    private val random = SecureRandom()

    data class TraceContext(
        val traceId: String,
        val spanId: String,
        val traceparent: String,
    )

    fun createTraceContext(): TraceContext {
        val traceBytes = ByteArray(16)
        val spanBytes = ByteArray(8)
        random.nextBytes(traceBytes)
        random.nextBytes(spanBytes)
        // Ensure non-zero W3C traceId/spanId
        traceBytes[0] = (traceBytes[0].toInt() or 0x01).toByte()
        spanBytes[0] = (spanBytes[0].toInt() or 0x01).toByte()
        val traceId = traceBytes.joinToString("") { "%02x".format(it) }
        val spanId = spanBytes.joinToString("") { "%02x".format(it) }
        return TraceContext(
            traceId = traceId,
            spanId = spanId,
            traceparent = "00-$traceId-$spanId-01",
        )
    }
}
