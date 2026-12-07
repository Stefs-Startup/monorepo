package com.pocketchef.demo.domain.model

import kotlinx.serialization.Serializable

enum class A2UiPrimitiveType(
    val wireId: String,
    val displayName: String,
    val attentionWeight: Int,
    val boundPointer: String,
) {
    TRADEOFF_NUDGE_BANNER(
        wireId = "TradeoffNudgeBanner",
        displayName = "Cross-Domain Nudge",
        attentionWeight = 18,
        boundPointer = "/chef/nudges/0",
    ),
    WEEK_TIMELINE_STRIP(
        wireId = "WeekTimelineStrip",
        displayName = "Week Plan Strip",
        attentionWeight = 28,
        boundPointer = "/plan/week",
    ),
    SMART_CHECKLIST(
        wireId = "SmartChecklist",
        displayName = "Smart Grocery List",
        attentionWeight = 30,
        boundPointer = "/shopping/active",
    ),
    BUDGET_PULSE_GAUGE(
        wireId = "BudgetPulseGauge",
        displayName = "Budget Runway",
        attentionWeight = 24,
        boundPointer = "/budget/current",
    ),
    DECISION_DECK(
        wireId = "DecisionDeck",
        displayName = "Tonight Decision Deck",
        attentionWeight = 32,
        boundPointer = "/chef/candidates",
    ),
    PANTRY_TICKER(
        wireId = "PantryTicker",
        displayName = "Fridge Use-Soon",
        attentionWeight = 20,
        boundPointer = "/inventory/expiring",
    ),
    SPOT_MAP_CARD(
        wireId = "SpotMapCard",
        displayName = "Neighborhood Spots",
        attentionWeight = 26,
        boundPointer = "/dining/shortlist",
    ),
}

enum class PrimitiveRenderStatus(val label: String) {
    RENDERED_PINNED("PINNED"),
    RENDERED("ACTIVE"),
    SUGGESTED("PROPOSED"),
    EPHEMERAL("SHEET"),
    HIDDEN("SUPPRESSED"),
}

@Serializable
data class A2UiComponentNode(
    val id: String,
    val type: String,
    val boundPointer: String,
    val config: Map<String, String> = emptyMap(),
    val pinned: Boolean = false,
    val score: Float = 0f,
)

data class PrimitiveScoreBreakdown(
    val primitive: A2UiPrimitiveType,
    val intentDot: Float,
    val contextBoost: Float,
    val urgencyBoost: Float,
    val totalScore: Float,
    val status: PrimitiveRenderStatus,
    val reason: String,
)

data class LayoutProposal(
    val primitive: A2UiPrimitiveType,
    val title: String,
    val rationale: String,
    val replacesPrimitive: A2UiPrimitiveType?,
)

sealed interface EphemeralSurface {
    data class DecisionSheet(
        val title: String,
        val subtitle: String,
        val mode: String, // "DINING" | "RECIPE"
        val recipes: List<RecipeCandidate>,
        val venues: List<DiningVenue>,
    ) : EphemeralSurface

    data class DiffConfirmSheet(
        val diff: PendingDiff,
    ) : EphemeralSurface
}

data class A2UiWireEvent(
    val seq: Int,
    val timestampLabel: String,
    val messageType: String,
    val summary: String,
    val jsonPayload: String,
)

data class CompiledWorkspace(
    val surfaceId: String = "home_workspace",
    val catalogId: String = "pocketchef/food-ui/v1",
    val activeLenses: List<String>,
    val nodes: List<A2UiComponentNode>,
    val attentionUsed: Int,
    val attentionMax: Int = 100,
    val scoreBreakdowns: List<PrimitiveScoreBreakdown>,
    val pendingProposal: LayoutProposal?,
    val activeNudge: TradeoffNudge?,
    val ephemeralSurface: EphemeralSurface?,
)
