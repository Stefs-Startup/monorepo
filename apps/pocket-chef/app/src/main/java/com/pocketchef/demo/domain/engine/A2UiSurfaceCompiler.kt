package com.pocketchef.demo.domain.engine

import com.pocketchef.demo.domain.model.A2UiComponentNode
import com.pocketchef.demo.domain.model.A2UiPrimitiveType
import com.pocketchef.demo.domain.model.A2UiWireEvent
import com.pocketchef.demo.domain.model.CompiledWorkspace
import com.pocketchef.demo.domain.model.ContextWindow
import com.pocketchef.demo.domain.model.EphemeralSurface
import com.pocketchef.demo.domain.model.FoodGraphState
import com.pocketchef.demo.domain.model.IntentState
import com.pocketchef.demo.domain.model.IntentVector
import com.pocketchef.demo.domain.model.MealMode
import com.pocketchef.demo.domain.model.PrimitiveRenderStatus
import com.pocketchef.demo.domain.model.PrimitiveScoreBreakdown
import com.pocketchef.demo.domain.model.TradeoffNudge
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

data class CompilationResult(
    val workspace: CompiledWorkspace,
    val wireEvents: List<A2UiWireEvent>,
)

object A2UiSurfaceCompiler {

    private val prettyJson = Json { prettyPrint = true }

    fun detectCrossDomainNudge(
        graph: FoodGraphState,
        effective: IntentVector,
        contextWindow: ContextWindow,
    ): TradeoffNudge? {
        val budget = graph.budget
        val expiring = graph.inventory
            .filter { it.freshnessScore > 0.05f && it.expiresInDays <= 2 }
            .sortedBy { it.expiresInDays }

        // 1. Dining/Total budget overspend recovery
        if (
            "nudge_cook_recovery" !in graph.dismissedNudgeIds &&
            (budget.utilizationRatio >= 0.78f || budget.diningSpentCents >= (budget.weeklyTargetCents * 0.45f)) &&
            effective.budgetSensitivity >= 0.62f
        ) {
            return TradeoffNudge(
                nudgeId = "nudge_cook_recovery",
                title = "Free up \$45 via 2 quick home bowls",
                body = "Budget is at ${(budget.utilizationRatio * 100).toInt()}% used. Slotting two 15m Mon/Tue home bowls keeps your weekend open.",
                accent = "blue",
                actionLabel = "Rebalance Mon–Tue",
                actionType = "COOK_RECOVERY",
            )
        }

        // 2. Expiring fridge perishable rescue
        if ("nudge_rescue_produce" !in graph.dismissedNudgeIds && expiring.isNotEmpty()) {
            val names = expiring.take(2).joinToString(" & ") { it.name }
            return TradeoffNudge(
                nudgeId = "nudge_rescue_produce",
                title = "Rescue $names tonight (Save \$18)",
                body = "$names expire within ${expiring.first().expiresInDays.coerceAtLeast(1)}d. Swap tonight into a 20m one-pan dish and trim the cart.",
                accent = "green",
                actionLabel = "Rescue Tonight",
                actionType = "RESCUE_PRODUCE",
            )
        }

        // 3. Wednesday rush time-crunch swap
        val heavyCook = graph.mealSlots.firstOrNull { it.mode == MealMode.COOK && it.prepMinutes >= 35 }
        if (
            "nudge_quick_swap" !in graph.dismissedNudgeIds &&
            contextWindow == ContextWindow.WEDNESDAY_RUSH &&
            heavyCook != null
        ) {
            return TradeoffNudge(
                nudgeId = "nudge_quick_swap",
                title = "Weeknight Crunch: 15m Quick Swap",
                body = "${heavyCook.title} takes ${heavyCook.prepMinutes}m. Swap to 15m Sheet-Pan Gnocchi using pantry staples.",
                accent = "amber",
                actionLabel = "Swap to 15m",
                actionType = "QUICK_SWAP",
            )
        }

        return null
    }

    fun scorePrimitives(
        effective: IntentVector,
        contextWindow: ContextWindow,
        graph: FoodGraphState,
        nudge: TradeoffNudge?,
    ): List<PrimitiveScoreBreakdown> {
        val expiringCount = graph.inventory.count { it.freshnessScore > 0.05f && it.expiresInDays <= 2 }
        val uncheckedGroceries = graph.shoppingList.count { !it.checked }
        val activeVenues = AllergenFirewall.filterSafeVenues(graph.venues, graph.household.hardAllergens)
        val util = graph.budget.utilizationRatio

        return A2UiPrimitiveType.entries.map { primitive ->
            when (primitive) {
                A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER -> {
                    if (nudge == null) {
                        PrimitiveScoreBreakdown(
                            primitive = primitive,
                            intentDot = 0f,
                            contextBoost = 0f,
                            urgencyBoost = 0f,
                            totalScore = 0f,
                            status = PrimitiveRenderStatus.HIDDEN,
                            reason = "No unresolved cross-domain tension right now",
                        )
                    } else {
                        val dot = (effective.budgetSensitivity * 0.32f + effective.wasteUrgency * 0.24f + effective.homeCooking * 0.14f)
                        val urgency = if (util >= 0.90f) 0.36f else 0.24f
                        val total = (dot + 0.04f + urgency).coerceIn(0f, 1.08f)
                        PrimitiveScoreBreakdown(
                            primitive = primitive,
                            intentDot = dot,
                            contextBoost = 0.04f,
                            urgencyBoost = urgency,
                            totalScore = total,
                            status = PrimitiveRenderStatus.HIDDEN,
                            reason = nudge.title,
                        )
                    }
                }

                A2UiPrimitiveType.WEEK_TIMELINE_STRIP -> {
                    val dot = effective.homeCooking * 0.28f + effective.planningHorizon * 0.30f + effective.householdCoordination * 0.18f
                    val ctx = when (contextWindow) {
                        ContextWindow.SUNDAY_PREP -> 0.10f
                        ContextWindow.WEDNESDAY_RUSH -> 0.02f
                        ContextWindow.SATURDAY_RECOVERY -> 0.04f
                        ContextWindow.FRIDAY_NIGHT_OUT -> -0.14f
                    }
                    val urgency = if (graph.household.hasKids) 0.04f else 0f
                    PrimitiveScoreBreakdown(
                        primitive = primitive,
                        intentDot = dot,
                        contextBoost = ctx,
                        urgencyBoost = urgency,
                        totalScore = (dot + ctx + urgency).coerceIn(0f, 1.08f),
                        status = PrimitiveRenderStatus.HIDDEN,
                        reason = "Multi-day planning horizon (${(effective.planningHorizon * 100).toInt()}%) + home cooking drive",
                    )
                }

                A2UiPrimitiveType.SMART_CHECKLIST -> {
                    val dot = effective.homeCooking * 0.30f + effective.householdCoordination * 0.22f + effective.planningHorizon * 0.18f
                    val ctx = if (contextWindow == ContextWindow.SUNDAY_PREP) 0.10f else if (contextWindow == ContextWindow.FRIDAY_NIGHT_OUT) -0.14f else 0f
                    val urgency = if (uncheckedGroceries >= 3) 0.06f else 0f
                    PrimitiveScoreBreakdown(
                        primitive = primitive,
                        intentDot = dot,
                        contextBoost = ctx,
                        urgencyBoost = urgency,
                        totalScore = (dot + ctx + urgency).coerceIn(0f, 1.08f),
                        status = PrimitiveRenderStatus.HIDDEN,
                        reason = "$uncheckedGroceries unchecked aisle items synced with pantry deductions",
                    )
                }

                A2UiPrimitiveType.BUDGET_PULSE_GAUGE -> {
                    val dot = effective.budgetSensitivity * 0.48f + effective.socialDining * 0.16f + effective.homeCooking * 0.06f
                    val ctx = if (contextWindow == ContextWindow.FRIDAY_NIGHT_OUT || contextWindow == ContextWindow.SATURDAY_RECOVERY) 0.10f else 0f
                    val urgency = when {
                        util >= 1.0f -> 0.46f
                        util >= 0.88f -> 0.30f
                        util >= 0.72f -> 0.16f
                        else -> 0.03f
                    }
                    PrimitiveScoreBreakdown(
                        primitive = primitive,
                        intentDot = dot,
                        contextBoost = ctx,
                        urgencyBoost = urgency,
                        totalScore = (dot + ctx + urgency).coerceIn(0f, 1.08f),
                        status = PrimitiveRenderStatus.HIDDEN,
                        reason = "Budget utilization ${(util * 100).toInt()}% (sensitivity ${(effective.budgetSensitivity * 100).toInt()}%)",
                    )
                }

                A2UiPrimitiveType.DECISION_DECK -> {
                    val dot = effective.socialDining * 0.44f + (1f - effective.planningHorizon) * 0.24f + effective.budgetSensitivity * 0.10f
                    val ctx = when (contextWindow) {
                        ContextWindow.FRIDAY_NIGHT_OUT -> 0.14f
                        ContextWindow.WEDNESDAY_RUSH -> 0.04f
                        ContextWindow.SUNDAY_PREP -> -0.10f
                        ContextWindow.SATURDAY_RECOVERY -> 0.02f
                    }
                    val urgency = if (activeVenues.isNotEmpty() && effective.socialDining > 0.55f) 0.06f else 0f
                    PrimitiveScoreBreakdown(
                        primitive = primitive,
                        intentDot = dot,
                        contextBoost = ctx,
                        urgencyBoost = urgency,
                        totalScore = (dot + ctx + urgency).coerceIn(0f, 1.08f),
                        status = PrimitiveRenderStatus.HIDDEN,
                        reason = "Spontaneous decision match (${activeVenues.size} allergen-safe options)",
                    )
                }

                A2UiPrimitiveType.PANTRY_TICKER -> {
                    val dot = effective.wasteUrgency * 0.34f + effective.homeCooking * 0.22f + effective.householdCoordination * 0.08f
                    val ctx = if (contextWindow == ContextWindow.SUNDAY_PREP || contextWindow == ContextWindow.WEDNESDAY_RUSH) 0.06f else -0.06f
                    val urgency = (expiringCount * 0.07f).coerceAtMost(0.16f)
                    PrimitiveScoreBreakdown(
                        primitive = primitive,
                        intentDot = dot,
                        contextBoost = ctx,
                        urgencyBoost = urgency,
                        totalScore = (dot + ctx + urgency).coerceIn(0f, 1.08f),
                        status = PrimitiveRenderStatus.HIDDEN,
                        reason = "$expiringCount perishables expiring soon (waste urgency ${(effective.wasteUrgency * 100).toInt()}%)",
                    )
                }

                A2UiPrimitiveType.SPOT_MAP_CARD -> {
                    val dot = effective.socialDining * 0.50f + (1f - effective.householdCoordination) * 0.12f + (1f - effective.planningHorizon) * 0.10f
                    val ctx = if (contextWindow == ContextWindow.FRIDAY_NIGHT_OUT) 0.14f else -0.10f
                    val urgency = if (activeVenues.count { it.openNow } >= 2 && effective.socialDining > 0.60f) 0.06f else 0f
                    PrimitiveScoreBreakdown(
                        primitive = primitive,
                        intentDot = dot,
                        contextBoost = ctx,
                        urgencyBoost = urgency,
                        totalScore = (dot + ctx + urgency).coerceIn(0f, 1.08f),
                        status = PrimitiveRenderStatus.HIDDEN,
                        reason = "${activeVenues.size} open spots in ${graph.household.neighborhood} matching vibe",
                    )
                }
            }
        }
    }

    fun compile(
        previous: CompiledWorkspace?,
        intentState: IntentState,
        graph: FoodGraphState,
        pinnedTypes: Set<A2UiPrimitiveType>,
        autoMorphEnabled: Boolean,
        ephemeral: EphemeralSurface? = null,
        nextSeqStart: Int = 1,
        timestampLabel: String = intentState.contextWindow.clockLabel,
    ): CompilationResult {
        val effective = BayesianIntentEngine.effectiveIntent(intentState)
        val nudge = detectCrossDomainNudge(graph, effective, intentState.contextWindow)
        val scored = scorePrimitives(effective, intentState.contextWindow, graph, nudge)
        val scoreMap = scored.associateBy { it.primitive }

        val ephemeralSet = when (ephemeral) {
            is EphemeralSurface.DecisionSheet -> setOf(A2UiPrimitiveType.DECISION_DECK)
            is EphemeralSurface.DiffConfirmSheet, null -> emptySet()
        }

        val resolution = WorkspaceStabilityGuard.resolveLayout(
            previousNodes = previous?.nodes.orEmpty(),
            pinnedTypes = pinnedTypes,
            scored = scored,
            autoMorphEnabled = autoMorphEnabled,
            ephemeralPrimitives = ephemeralSet,
        )

        val newNodes = resolution.selectedPrimitives.map { primitive ->
            val score = scoreMap[primitive]?.totalScore ?: 0f
            A2UiComponentNode(
                id = "node_${primitive.wireId.lowercase()}",
                type = primitive.wireId,
                boundPointer = primitive.boundPointer,
                config = buildNodeConfig(primitive, graph, effective),
                pinned = primitive in pinnedTypes,
                score = score,
            )
        }

        val lenses = buildLenses(effective, intentState.contextWindow)
        val workspace = CompiledWorkspace(
            activeLenses = lenses,
            nodes = newNodes,
            attentionUsed = resolution.attentionUsed,
            scoreBreakdowns = resolution.updatedBreakdowns,
            pendingProposal = resolution.pendingProposal,
            activeNudge = nudge,
            ephemeralSurface = ephemeral,
        )

        val wireEvents = mutableListOf<A2UiWireEvent>()
        var seq = nextSeqStart

        if (previous == null) {
            wireEvents += A2UiWireEvent(
                seq = seq++,
                timestampLabel = timestampLabel,
                messageType = "createSurface",
                summary = "Compiled ${newNodes.size} primitives (${resolution.attentionUsed}/100 attention)",
                jsonPayload = formatCreateSurface(workspace),
            )
        } else {
            val prevStructure = previous.nodes.map { Triple(it.id, it.type, it.config) }
            val nextStructure = newNodes.map { Triple(it.id, it.type, it.config) }
            if (prevStructure != nextStructure) {
                wireEvents += A2UiWireEvent(
                    seq = seq++,
                    timestampLabel = timestampLabel,
                    messageType = "updateComponents",
                    summary = "Layout updated -> ${newNodes.joinToString(", ") { it.type }}",
                    jsonPayload = formatUpdateComponents(workspace),
                )
            } else {
                wireEvents += A2UiWireEvent(
                    seq = seq++,
                    timestampLabel = timestampLabel,
                    messageType = "updateDataModel",
                    summary = "0ms JSON Pointer data patch (layout stable)",
                    jsonPayload = formatUpdateDataModel(graph, newNodes),
                )
            }
        }

        if (ephemeral != null && ephemeral != previous?.ephemeralSurface) {
            val sheetTitle = when (ephemeral) {
                is EphemeralSurface.DecisionSheet -> ephemeral.title
                is EphemeralSurface.DiffConfirmSheet -> ephemeral.diff.title
            }
            wireEvents += A2UiWireEvent(
                seq = seq,
                timestampLabel = timestampLabel,
                messageType = "openEphemeralSurface",
                summary = "ModalBottomSheet -> $sheetTitle",
                jsonPayload = formatEphemeralSurface(ephemeral),
            )
        }

        return CompilationResult(workspace = workspace, wireEvents = wireEvents)
    }

    private fun buildNodeConfig(
        primitive: A2UiPrimitiveType,
        graph: FoodGraphState,
        effective: IntentVector,
    ): Map<String, String> = when (primitive) {
        A2UiPrimitiveType.SMART_CHECKLIST -> mapOf(
            "groupBy" to if (effective.householdCoordination > 0.5f) "aisle" else "priority",
            "showPantryDedupes" to "true",
            "cartPartner" to "instacart",
        )
        A2UiPrimitiveType.BUDGET_PULSE_GAUGE -> mapOf(
            "highlightBucket" to if (effective.socialDining > effective.homeCooking) "dining_out" else "groceries",
            "weeklyTargetCents" to graph.budget.weeklyTargetCents.toString(),
        )
        A2UiPrimitiveType.DECISION_DECK -> mapOf(
            "mode" to if (effective.socialDining >= effective.homeCooking) "dining" else "recipes",
            "allergenFirewall" to graph.household.hardAllergens.joinToString(",") { it.name },
        )
        A2UiPrimitiveType.SPOT_MAP_CARD -> mapOf(
            "neighborhood" to graph.household.neighborhood,
        )
        A2UiPrimitiveType.WEEK_TIMELINE_STRIP -> mapOf(
            "showEstimatedCost" to (effective.budgetSensitivity > 0.55f).toString(),
        )
        A2UiPrimitiveType.PANTRY_TICKER -> mapOf(
            "urgencyThresholdDays" to "2",
        )
        A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER -> mapOf(
            "surface" to "inline_banner",
        )
    }

    private fun buildLenses(effective: IntentVector, window: ContextWindow): List<String> {
        val out = mutableListOf(window.titleLabel)
        if (effective.householdCoordination >= 0.65f) out += "Family Mode"
        if (effective.socialDining >= 0.65f) out += "Going Out"
        if (effective.budgetSensitivity >= 0.70f) out += "Budget Guard"
        if (effective.wasteUrgency >= 0.70f) out += "Zero Waste"
        return out
    }

    private fun formatCreateSurface(workspace: CompiledWorkspace): String {
        val obj = buildJsonObject {
            put("createSurface", buildJsonObject {
                put("surfaceId", workspace.surfaceId)
                put("catalogId", workspace.catalogId)
                put("attentionBudget", "${workspace.attentionUsed}/${workspace.attentionMax}")
                put("components", buildComponentArray(workspace.nodes))
            })
        }
        return prettyJson.encodeToString(JsonObject.serializer(), obj)
    }

    private fun formatUpdateComponents(workspace: CompiledWorkspace): String {
        val obj = buildJsonObject {
            put("updateComponents", buildJsonObject {
                put("surfaceId", workspace.surfaceId)
                put("attentionBudget", "${workspace.attentionUsed}/${workspace.attentionMax}")
                put("components", buildComponentArray(workspace.nodes))
            })
        }
        return prettyJson.encodeToString(JsonObject.serializer(), obj)
    }

    private fun formatUpdateDataModel(graph: FoodGraphState, nodes: List<A2UiComponentNode>): String {
        val pointers = buildJsonArray {
            nodes.forEach { add(JsonPrimitive(it.boundPointer)) }
        }
        val obj = buildJsonObject {
            put("updateDataModel", buildJsonObject {
                put("surfaceId", "home_workspace")
                put("paths", pointers)
                put("snapshot", buildJsonObject {
                    put("remainingRunwayCents", graph.budget.remainingRunwayCents)
                    put("uncheckedGroceries", graph.shoppingList.count { !it.checked })
                    put("expiringPantryCount", graph.inventory.count { it.freshnessScore > 0.05f && it.expiresInDays <= 2 })
                })
            })
        }
        return prettyJson.encodeToString(JsonObject.serializer(), obj)
    }

    private fun formatEphemeralSurface(ephemeral: EphemeralSurface): String {
        val obj = buildJsonObject {
            put("openEphemeralSurface", buildJsonObject {
                put("surfaceId", "chef_ephemeral_sheet")
                when (ephemeral) {
                    is EphemeralSurface.DecisionSheet -> {
                        put("type", "DecisionSheet")
                        put("title", ephemeral.title)
                        put("mode", ephemeral.mode)
                        put("candidateCount", if (ephemeral.mode == "DINING") ephemeral.venues.size else ephemeral.recipes.size)
                    }
                    is EphemeralSurface.DiffConfirmSheet -> {
                        put("type", "DiffConfirmSheet")
                        put("diffType", ephemeral.diff.type.name)
                        put("itemCount", ephemeral.diff.items.size)
                    }
                }
            })
        }
        return prettyJson.encodeToString(JsonObject.serializer(), obj)
    }

    private fun buildComponentArray(nodes: List<A2UiComponentNode>): JsonArray = buildJsonArray {
        nodes.forEach { node ->
            add(buildJsonObject {
                put("id", node.id)
                put("type", node.type)
                put("bind", node.boundPointer)
                put("pinned", node.pinned)
                put("config", buildJsonObject {
                    node.config.forEach { (k, v) -> put(k, v) }
                })
            })
        }
    }
}
