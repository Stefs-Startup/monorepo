package com.pocketchef.demo.ui

import androidx.lifecycle.ViewModel
import com.pocketchef.demo.data.ChefPromptInterpreter
import com.pocketchef.demo.data.DemoScenarios
import com.pocketchef.demo.domain.engine.A2UiSurfaceCompiler
import com.pocketchef.demo.domain.engine.AllergenFirewall
import com.pocketchef.demo.domain.engine.BayesianIntentEngine
import com.pocketchef.demo.domain.model.A2UiPrimitiveType
import com.pocketchef.demo.domain.model.A2UiWireEvent
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.CompiledWorkspace
import com.pocketchef.demo.domain.model.ContextWindow
import com.pocketchef.demo.domain.model.DiffType
import com.pocketchef.demo.domain.model.EphemeralSurface
import com.pocketchef.demo.domain.model.FoodGraphState
import com.pocketchef.demo.domain.model.IntentState
import com.pocketchef.demo.domain.model.MealMode
import com.pocketchef.demo.domain.model.MealSlot
import com.pocketchef.demo.domain.model.ParsedChefIntent
import com.pocketchef.demo.domain.model.ProbabilisticInventoryItem
import com.pocketchef.demo.domain.model.ShoppingListItem
import com.pocketchef.demo.domain.model.SignalEvent
import com.pocketchef.demo.domain.model.VetoReason
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

data class OnboardingDraft(
    val stepIndex: Int = 0,
    val selectedGoals: Set<String> = emptySet(),
    val householdSize: Int = 2,
    val hasKids: Boolean = false,
    val cookToDineRatio: Float = 0.65f,
    val selectedAllergens: Set<Allergen> = emptySet(),
    val weeklyBudgetCents: Int? = 22000,
    val seedFridge: Boolean = false,
    val seedFavoriteSpot: Boolean = false,
)

data class PocketChefUiState(
    val activePresetId: String = "cold_start",
    val onboardingComplete: Boolean = false,
    val onboardingDraft: OnboardingDraft = OnboardingDraft(),
    val intentState: IntentState = IntentState(),
    val graph: FoodGraphState = DemoScenarios.blankColdStart().graph,
    val pinnedPrimitives: Set<A2UiPrimitiveType> = emptySet(),
    val autoMorphEnabled: Boolean = false,
    val workspace: CompiledWorkspace = A2UiSurfaceCompiler.compile(
        previous = null,
        intentState = IntentState(),
        graph = DemoScenarios.blankColdStart().graph,
        pinnedTypes = emptySet(),
        autoMorphEnabled = false,
    ).workspace,
    val wireLog: List<A2UiWireEvent> = emptyList(),
    val lastChefBanner: String? = null,
    val activeLensFilter: String = "All",
    val inspectorOpen: Boolean = false,
)

class PocketChefViewModel : ViewModel() {

    private val _uiState = MutableStateFlow(buildInitialState())
    val uiState: StateFlow<PocketChefUiState> = _uiState.asStateFlow()

    private fun buildInitialState(): PocketChefUiState {
        val seed = DemoScenarios.blankColdStart()
        val compiled = A2UiSurfaceCompiler.compile(
            previous = null,
            intentState = seed.intentState,
            graph = seed.graph,
            pinnedTypes = emptySet(),
            autoMorphEnabled = false,
            nextSeqStart = 1,
        )
        return PocketChefUiState(
            activePresetId = seed.id,
            onboardingComplete = seed.onboardingComplete,
            intentState = seed.intentState,
            graph = seed.graph,
            workspace = compiled.workspace,
            wireLog = compiled.wireEvents.reversed(),
        )
    }

    fun loadPreset(presetId: String) {
        val preset = when (presetId) {
            "maya" -> DemoScenarios.mayaHouseholdMom()
            "devon" -> DemoScenarios.devonUrbanDiner()
            "couple" -> DemoScenarios.hybridCouple()
            else -> DemoScenarios.blankColdStart()
        }
        val compiled = A2UiSurfaceCompiler.compile(
            previous = null,
            intentState = preset.intentState,
            graph = preset.graph,
            pinnedTypes = emptySet(),
            autoMorphEnabled = _uiState.value.autoMorphEnabled,
            nextSeqStart = (_uiState.value.wireLog.firstOrNull()?.seq ?: 0) + 1,
        )
        _uiState.value = PocketChefUiState(
            activePresetId = preset.id,
            onboardingComplete = preset.onboardingComplete,
            onboardingDraft = OnboardingDraft(),
            intentState = preset.intentState,
            graph = preset.graph,
            pinnedPrimitives = emptySet(),
            autoMorphEnabled = _uiState.value.autoMorphEnabled,
            workspace = compiled.workspace,
            wireLog = (compiled.wireEvents.reversed() + _uiState.value.wireLog).take(30),
            lastChefBanner = if (preset.onboardingComplete) "Loaded ${preset.label} via identical 7-primitive compiler" else null,
        )
    }

    fun toggleOnboardingGoal(goalId: String) {
        _uiState.update { state ->
            val current = state.onboardingDraft.selectedGoals
            val nextGoals = if (goalId in current) current - goalId else current + goalId
            val nextDraft = state.onboardingDraft.copy(selectedGoals = nextGoals)
            val previewIntent = BayesianIntentEngine.applySignal(
                state = DemoScenarios.blankColdStart().intentState,
                signal = SignalEvent.OnboardingSituation(nextGoals),
                timestampLabel = "Intake Beat 1",
            )
            state.copy(onboardingDraft = nextDraft, intentState = previewIntent)
        }
    }

    fun updateOnboardingRhythm(
        householdSize: Int? = null,
        hasKids: Boolean? = null,
        cookToDineRatio: Float? = null,
        toggleAllergen: Allergen? = null,
    ) {
        _uiState.update { state ->
            val d = state.onboardingDraft
            val nextAllergens = if (toggleAllergen != null) {
                if (toggleAllergen in d.selectedAllergens) d.selectedAllergens - toggleAllergen else d.selectedAllergens + toggleAllergen
            } else {
                d.selectedAllergens
            }
            val nextDraft = d.copy(
                householdSize = householdSize ?: d.householdSize,
                hasKids = hasKids ?: d.hasKids,
                cookToDineRatio = cookToDineRatio ?: d.cookToDineRatio,
                selectedAllergens = nextAllergens,
            )
            val afterBeat1 = BayesianIntentEngine.applySignal(
                state = DemoScenarios.blankColdStart().intentState,
                signal = SignalEvent.OnboardingSituation(nextDraft.selectedGoals),
                timestampLabel = "Intake Beat 1",
            )
            val afterBeat2 = BayesianIntentEngine.applySignal(
                state = afterBeat1,
                signal = SignalEvent.OnboardingRhythm(
                    householdSize = nextDraft.householdSize,
                    hasKids = nextDraft.hasKids,
                    cookToDineRatio = nextDraft.cookToDineRatio,
                    allergens = nextDraft.selectedAllergens,
                ),
                timestampLabel = "Intake Beat 2",
            )
            state.copy(onboardingDraft = nextDraft, intentState = afterBeat2)
        }
    }

    fun updateOnboardingGuardrail(
        weeklyBudgetCents: Int? = _uiState.value.onboardingDraft.weeklyBudgetCents,
        seedFridge: Boolean? = null,
        seedFavoriteSpot: Boolean? = null,
    ) {
        _uiState.update { state ->
            val d = state.onboardingDraft
            val nextDraft = d.copy(
                weeklyBudgetCents = weeklyBudgetCents,
                seedFridge = seedFridge ?: d.seedFridge,
                seedFavoriteSpot = seedFavoriteSpot ?: d.seedFavoriteSpot,
            )
            val afterBeat1 = BayesianIntentEngine.applySignal(
                DemoScenarios.blankColdStart().intentState,
                SignalEvent.OnboardingSituation(nextDraft.selectedGoals),
                "Intake Beat 1",
            )
            val afterBeat2 = BayesianIntentEngine.applySignal(
                afterBeat1,
                SignalEvent.OnboardingRhythm(
                    nextDraft.householdSize,
                    nextDraft.hasKids,
                    nextDraft.cookToDineRatio,
                    nextDraft.selectedAllergens,
                ),
                "Intake Beat 2",
            )
            val afterBeat3 = BayesianIntentEngine.applySignal(
                afterBeat2,
                SignalEvent.OnboardingGuardrail(
                    weeklyBudgetCents = nextDraft.weeklyBudgetCents,
                    fridgeSeeded = nextDraft.seedFridge,
                    favoriteSpotSeeded = nextDraft.seedFavoriteSpot,
                ),
                "Intake Beat 3",
            )
            state.copy(onboardingDraft = nextDraft, intentState = afterBeat3)
        }
    }

    fun setOnboardingStep(step: Int) {
        _uiState.update { state ->
            state.copy(onboardingDraft = state.onboardingDraft.copy(stepIndex = step.coerceIn(0, 2)))
        }
    }

    fun completeOnboarding() {
        _uiState.update { state ->
            val d = state.onboardingDraft
            val baseGraph = DemoScenarios.blankColdStart().graph
            val seededBudget = baseGraph.budget.copy(
                weeklyTargetCents = d.weeklyBudgetCents ?: 25000,
                diningSpentCents = if (d.cookToDineRatio < 0.45f) 8800 else 2800,
                grocerySpentCents = if (d.cookToDineRatio >= 0.55f) 7600 else 3600,
            )
            val seededGraph = baseGraph.copy(
                household = baseGraph.household.copy(
                    householdSize = d.householdSize,
                    hasKids = d.hasKids,
                    hardAllergens = d.selectedAllergens,
                ),
                budget = seededBudget,
            )
            val afterBeat1 = BayesianIntentEngine.applySignal(
                DemoScenarios.blankColdStart().intentState,
                SignalEvent.OnboardingSituation(d.selectedGoals),
                "Intake Beat 1",
            )
            val afterBeat2 = BayesianIntentEngine.applySignal(
                afterBeat1,
                SignalEvent.OnboardingRhythm(d.householdSize, d.hasKids, d.cookToDineRatio, d.selectedAllergens),
                "Intake Beat 2",
            )
            val finalIntent = BayesianIntentEngine.applySignal(
                afterBeat2,
                SignalEvent.OnboardingGuardrail(d.weeklyBudgetCents, d.seedFridge, d.seedFavoriteSpot),
                "Intake Beat 3",
            ).copy(
                contextWindow = if (d.cookToDineRatio < 0.4f) ContextWindow.FRIDAY_NIGHT_OUT else ContextWindow.SUNDAY_PREP,
            )

            val compiled = A2UiSurfaceCompiler.compile(
                previous = null,
                intentState = finalIntent,
                graph = seededGraph,
                pinnedTypes = emptySet(),
                autoMorphEnabled = state.autoMorphEnabled,
                nextSeqStart = (state.wireLog.firstOrNull()?.seq ?: 0) + 1,
            )

            state.copy(
                activePresetId = "custom_onboarded",
                onboardingComplete = true,
                intentState = finalIntent,
                graph = seededGraph,
                workspace = compiled.workspace,
                wireLog = (compiled.wireEvents.reversed() + state.wireLog).take(30),
                lastChefBanner = "Compiled bespoke ${compiled.workspace.nodes.size}-card workspace (${(finalIntent.confidence * 100).toInt()}% intent confidence)",
            )
        }
    }

    fun setContextWindow(window: ContextWindow) {
        mutateAndRecompile(
            signal = SignalEvent.ContextClockChanged(window),
            banner = "Time context shifted -> ${window.clockLabel} (${window.titleLabel})",
        )
    }

    fun setAutoMorph(enabled: Boolean) {
        _uiState.update { state ->
            val compiled = A2UiSurfaceCompiler.compile(
                previous = state.workspace,
                intentState = state.intentState,
                graph = state.graph,
                pinnedTypes = state.pinnedPrimitives,
                autoMorphEnabled = enabled,
                ephemeral = state.workspace.ephemeralSurface,
                nextSeqStart = (state.wireLog.firstOrNull()?.seq ?: 0) + 1,
            )
            state.copy(
                autoMorphEnabled = enabled,
                workspace = compiled.workspace,
                wireLog = (compiled.wireEvents.reversed() + state.wireLog).take(30),
                lastChefBanner = if (enabled) "Fluid Auto-Morph enabled" else "Calm Ask-First Stability enabled",
            )
        }
    }

    fun toggleCardPin(primitiveWireId: String) {
        val primitive = A2UiPrimitiveType.entries.firstOrNull { it.wireId == primitiveWireId } ?: return
        _uiState.update { state ->
            val nextPins = if (primitive in state.pinnedPrimitives) {
                state.pinnedPrimitives - primitive
            } else {
                state.pinnedPrimitives + primitive
            }
            val compiled = A2UiSurfaceCompiler.compile(
                previous = state.workspace,
                intentState = state.intentState,
                graph = state.graph,
                pinnedTypes = nextPins,
                autoMorphEnabled = state.autoMorphEnabled,
                ephemeral = state.workspace.ephemeralSurface,
                nextSeqStart = (state.wireLog.firstOrNull()?.seq ?: 0) + 1,
            )
            state.copy(
                pinnedPrimitives = nextPins,
                workspace = compiled.workspace,
                wireLog = (compiled.wireEvents.reversed() + state.wireLog).take(30),
                lastChefBanner = if (primitive in nextPins) "Pinned ${primitive.displayName} (immune to eviction)" else "Unpinned ${primitive.displayName}",
            )
        }
    }

    fun acceptLayoutProposal() {
        _uiState.update { state ->
            val proposal = state.workspace.pendingProposal ?: return@update state
            val compiled = A2UiSurfaceCompiler.compile(
                previous = state.workspace,
                intentState = state.intentState,
                graph = state.graph,
                pinnedTypes = state.pinnedPrimitives + proposal.primitive,
                autoMorphEnabled = true,
                ephemeral = state.workspace.ephemeralSurface,
                nextSeqStart = (state.wireLog.firstOrNull()?.seq ?: 0) + 1,
            )
            state.copy(
                pinnedPrimitives = state.pinnedPrimitives + proposal.primitive,
                workspace = compiled.workspace,
                wireLog = (compiled.wireEvents.reversed() + state.wireLog).take(30),
                lastChefBanner = "Accepted layout proposal: ${proposal.primitive.displayName}",
            )
        }
    }

    fun dismissLayoutProposal() {
        _uiState.update { state ->
            state.copy(workspace = state.workspace.copy(pendingProposal = null))
        }
    }

    fun toggleGroceryItem(itemId: String) {
        val state = _uiState.value
        val item = state.graph.shoppingList.firstOrNull { it.itemId == itemId } ?: return
        val nextChecked = !item.checked
        val nextList = state.graph.shoppingList.map {
            if (it.itemId == itemId) it.copy(checked = nextChecked) else it
        }
        mutateAndRecompile(
            signal = SignalEvent.GroceryChecked(itemId, nextChecked),
            nextGraph = state.graph.copy(shoppingList = nextList),
            banner = null,
        )
    }

    fun markPantryItemUsed(itemId: String) {
        val state = _uiState.value
        val nextInv = state.graph.inventory.map {
            if (it.itemId == itemId) it.copy(freshnessScore = 0f, confidenceTier = "depleted") else it
        }
        mutateAndRecompile(
            signal = SignalEvent.PantryItemUsed(itemId),
            nextGraph = state.graph.copy(inventory = nextInv),
            banner = "Marked pantry item used; Chef recalibrated waste urgency",
        )
    }

    fun adjustWeeklyBudget(newTargetCents: Int) {
        val state = _uiState.value
        val clamped = newTargetCents.coerceIn(12000, 40000)
        mutateAndRecompile(
            signal = SignalEvent.BudgetTargetAdjusted(clamped),
            nextGraph = state.graph.copy(budget = state.graph.budget.copy(weeklyTargetCents = clamped)),
            banner = null,
        )
    }

    fun vetoVenue(venueId: String, reason: VetoReason) {
        val state = _uiState.value
        val nextVenues = state.graph.venues.map {
            if (it.venueId == venueId) it.copy(vetoed = true) else it
        }
        mutateAndRecompile(
            signal = SignalEvent.VenueVetoed(venueId, reason),
            nextGraph = state.graph.copy(venues = nextVenues),
            banner = "Learned veto (${reason.label}); re-ranked remaining spots",
        )
    }

    fun cycleMealSlotMode(slotId: String) {
        val state = _uiState.value
        val slot = state.graph.mealSlots.firstOrNull { it.slotId == slotId } ?: return
        val nextSlot = when (slot.mode) {
            MealMode.COOK -> slot.copy(title = "15m Quick Skillet", mode = MealMode.ASSEMBLY, prepMinutes = 15, estimatedCostCents = 1100)
            MealMode.ASSEMBLY, MealMode.LEFTOVERS -> slot.copy(title = "Neighborhood Spot", mode = MealMode.DINE_OUT, prepMinutes = 0, estimatedCostCents = 2800)
            MealMode.DINE_OUT, MealMode.DELIVERY -> slot.copy(title = "Home Rescue Bowl", mode = MealMode.COOK, prepMinutes = 20, estimatedCostCents = 900)
        }
        val nextSlots = state.graph.mealSlots.map { if (it.slotId == slotId) nextSlot else it }
        mutateAndRecompile(
            signal = SignalEvent.MealSwapped(slotId, nextSlot.title, nextSlot.mode, nextSlot.estimatedCostCents),
            nextGraph = state.graph.copy(mealSlots = nextSlots),
            banner = "Swapped ${slot.dayLabel} -> ${nextSlot.title}",
        )
    }

    fun acceptTradeoffNudge() {
        val state = _uiState.value
        val nudge = state.workspace.activeNudge ?: return
        val nextSlots = when (nudge.actionType) {
            "COOK_RECOVERY" -> listOf(
                MealSlot("mon_recovery", "Mon", "15m Garlic Rice Bowl", MealMode.COOK, 15, 650, pinned = true),
                MealSlot("tue_recovery", "Tue", "15m Crispy Gnocchi", MealMode.COOK, 15, 700, pinned = true),
            ) + state.graph.mealSlots.drop(2)
            "RESCUE_PRODUCE" -> listOf(
                MealSlot("tonight_rescue", "Tonight", "20m Tuscan Spinach Skillet", MealMode.COOK, 20, 950, pinned = true),
            ) + state.graph.mealSlots.drop(1)
            else -> state.graph.mealSlots.mapIndexed { i, s ->
                if (i == 0) s.copy(title = "15m Sheet-Pan Gnocchi", prepMinutes = 15, mode = MealMode.ASSEMBLY) else s
            }
        }
        val trimmedCart = if (nudge.actionType == "RESCUE_PRODUCE") {
            state.graph.shoppingList.map { if ("Spinach" in it.name) it.copy(checked = true, pantryDeduped = true) else it }
        } else {
            state.graph.shoppingList
        }
        val updatedGraph = state.graph.copy(
            mealSlots = nextSlots,
            shoppingList = trimmedCart,
            budget = state.graph.budget.copy(
                plannedCommittedCents = (state.graph.budget.plannedCommittedCents - 1800).coerceAtLeast(1500),
            ),
            dismissedNudgeIds = state.graph.dismissedNudgeIds + nudge.nudgeId,
        )
        mutateAndRecompile(
            signal = SignalEvent.MealSwapped("nudge_apply", nudge.title, MealMode.COOK, 700),
            nextGraph = updatedGraph,
            banner = "Applied Chef trade-off: ${nudge.title}",
        )
    }

    fun dismissTradeoffNudge() {
        val state = _uiState.value
        val nudge = state.workspace.activeNudge ?: return
        val updatedGraph = state.graph.copy(dismissedNudgeIds = state.graph.dismissedNudgeIds + nudge.nudgeId)
        val compiled = A2UiSurfaceCompiler.compile(
            previous = state.workspace,
            intentState = state.intentState,
            graph = updatedGraph,
            pinnedTypes = state.pinnedPrimitives,
            autoMorphEnabled = state.autoMorphEnabled,
            nextSeqStart = (state.wireLog.firstOrNull()?.seq ?: 0) + 1,
        )
        _uiState.value = state.copy(
            graph = updatedGraph,
            workspace = compiled.workspace,
            wireLog = (compiled.wireEvents.reversed() + state.wireLog).take(30),
        )
    }

    fun submitChefPrompt(rawPrompt: String) {
        val trimmed = rawPrompt.trim()
        if (trimmed.isEmpty()) return
        val state = _uiState.value
        val parsed = ChefPromptInterpreter.interpret(trimmed)
        var nextGraph = state.graph
        var ephemeral: EphemeralSurface? = null
        var banner = "Chef updated intent & evaluated workspace"

        when (parsed) {
            ParsedChefIntent.OPEN_FRIDGE_DIFF -> {
                ephemeral = EphemeralSurface.DiffConfirmSheet(DemoScenarios.sampleFridgeDiff())
                banner = "Staged fridge vision scan in DiffConfirmSheet"
            }

            ParsedChefIntent.OPEN_RECEIPT_DIFF -> {
                ephemeral = EphemeralSurface.DiffConfirmSheet(DemoScenarios.sampleReceiptDiff())
                banner = "Staged Trader Joe's receipt OCR in DiffConfirmSheet"
            }

            ParsedChefIntent.OVERSPENT_DINING -> {
                nextGraph = nextGraph.copy(
                    budget = nextGraph.budget.copy(diningSpentCents = nextGraph.budget.diningSpentCents + 11800),
                )
                banner = "Logged \$118 dining spend — Chef surfaced recovery options"
            }

            ParsedChefIntent.KIDS_REFUSED_QUICK_PIVOT -> {
                val safeRecipes = AllergenFirewall.filterSafeRecipes(nextGraph.recipes, nextGraph.household.hardAllergens)
                    .sortedBy { it.prepMinutes }
                ephemeral = EphemeralSurface.DecisionSheet(
                    title = "15-Min Kid-Safe Rescue (Ephemeral)",
                    subtitle = "Home layout kept intact • Hard allergen firewall active",
                    mode = "RECIPE",
                    recipes = safeRecipes,
                    venues = emptyList(),
                )
                banner = "Session pivot staged in Ephemeral DecisionSheet"
            }

            ParsedChefIntent.TACOS_WITH_FRIENDS -> {
                val safeVenues = AllergenFirewall.filterSafeVenues(nextGraph.venues, nextGraph.household.hardAllergens)
                    .sortedBy { it.avgPerPersonCents }
                ephemeral = EphemeralSurface.DecisionSheet(
                    title = "Tonight w/ Friends (<\$35/pp)",
                    subtitle = "Session overlay active — baseline home routine preserved",
                    mode = "DINING",
                    recipes = emptyList(),
                    venues = safeVenues,
                )
                banner = "Opened Ephemeral Dining Sheet (Session Overlay +72%)"
            }

            ParsedChefIntent.HEALTHY_FRIDGE_RESCUE -> {
                val safeRecipes = AllergenFirewall.filterSafeRecipes(nextGraph.recipes, nextGraph.household.hardAllergens)
                    .sortedByDescending { it.usesExpiringItems.size }
                ephemeral = EphemeralSurface.DecisionSheet(
                    title = "Fridge-First Healthy Picks",
                    subtitle = "Prioritizing items expiring within 48 hours",
                    mode = "RECIPE",
                    recipes = safeRecipes,
                    venues = emptyList(),
                )
                banner = "Compiled fridge-rescue shortlist"
            }

            ParsedChefIntent.BUDGET_TIGHTEN, ParsedChefIntent.GENERAL_REBALANCE -> {
                nextGraph = nextGraph.copy(
                    budget = nextGraph.budget.copy(weeklyTargetCents = (nextGraph.budget.weeklyTargetCents - 3000).coerceAtLeast(15000)),
                )
                banner = "Tightened weekly guardrail to \$${nextGraph.budget.weeklyTargetCents / 100}"
            }
        }

        mutateAndRecompile(
            signal = SignalEvent.ChefPromptSubmitted(trimmed, parsed),
            nextGraph = nextGraph,
            ephemeral = ephemeral,
            banner = banner,
        )
    }

    fun commitDiff(diffType: DiffType, selectedIds: Set<String>) {
        val state = _uiState.value
        var nextGraph = state.graph
        if (diffType == DiffType.FRIDGE_SCAN) {
            val added = buildList {
                if ("fr_avocado" in selectedIds) add(ProbabilisticInventoryItem("inv_avo", "Hass Avocados", "Produce", 0.60f, 2, "certain"))
                if ("fr_cilantro" in selectedIds) add(ProbabilisticInventoryItem("inv_cilantro", "Fresh Cilantro", "Produce", 0.50f, 2, "certain"))
                if ("fr_feta" in selectedIds) add(ProbabilisticInventoryItem("inv_feta", "Greek Feta", "Dairy", 0.82f, 9, "certain", setOf(Allergen.DAIRY)))
            }
            nextGraph = nextGraph.copy(inventory = (added + nextGraph.inventory).distinctBy { it.itemId })
        } else if (diffType == DiffType.RECEIPT_OCR) {
            val spendDelta = if ("rc_spend" in selectedIds) 8420 else 0
            val updatedList = nextGraph.shoppingList.map { item ->
                if (("rc_gnocchi" in selectedIds && "Gnocchi" in item.name) || ("rc_berries" in selectedIds && "Strawberries" in item.name)) {
                    item.copy(checked = true)
                } else {
                    item
                }
            }
            val salmon = if ("rc_salmon" in selectedIds) {
                listOf(ProbabilisticInventoryItem("inv_salmon", "Wild Salmon Fillets", "Meat", 0.78f, 3, "certain"))
            } else {
                emptyList()
            }
            nextGraph = nextGraph.copy(
                budget = nextGraph.budget.copy(grocerySpentCents = nextGraph.budget.grocerySpentCents + spendDelta),
                shoppingList = updatedList,
                inventory = (salmon + nextGraph.inventory).distinctBy { it.itemId },
            )
        }

        mutateAndRecompile(
            signal = SignalEvent.DiffCommitted(diffType, selectedIds),
            nextGraph = nextGraph,
            ephemeral = null,
            banner = "Applied ${selectedIds.size} verified changes to Food Graph",
        )
    }

    fun selectDecisionCandidate(title: String, mode: MealMode, costCents: Int, prepMinutes: Int) {
        val state = _uiState.value
        val newSlot = MealSlot(
            slotId = "tonight_selected",
            dayLabel = "Tonight",
            title = title,
            mode = mode,
            prepMinutes = prepMinutes,
            estimatedCostCents = costCents,
            pinned = true,
        )
        val nextSlots = listOf(newSlot) + state.graph.mealSlots.filterNot { it.slotId == "tonight_selected" }
        mutateAndRecompile(
            signal = SignalEvent.MealSwapped("tonight_selected", title, mode, costCents),
            nextGraph = state.graph.copy(mealSlots = nextSlots),
            ephemeral = null,
            banner = "Locked Tonight -> $title (\$${costCents / 100})",
        )
    }

    fun dismissEphemeral() {
        _uiState.update { state ->
            state.copy(workspace = state.workspace.copy(ephemeralSurface = null))
        }
    }

    fun undoIntentLearning(entryId: String) {
        _uiState.update { state ->
            val reverted = BayesianIntentEngine.undoProvenance(state.intentState, entryId)
            val compiled = A2UiSurfaceCompiler.compile(
                previous = state.workspace,
                intentState = reverted,
                graph = state.graph,
                pinnedTypes = state.pinnedPrimitives,
                autoMorphEnabled = state.autoMorphEnabled,
                nextSeqStart = (state.wireLog.firstOrNull()?.seq ?: 0) + 1,
            )
            state.copy(
                intentState = reverted,
                workspace = compiled.workspace,
                wireLog = (compiled.wireEvents.reversed() + state.wireLog).take(30),
                lastChefBanner = "Undid learned intent update",
            )
        }
    }

    fun setActiveLensFilter(lens: String) {
        _uiState.update { it.copy(activeLensFilter = lens) }
    }

    fun setInspectorOpen(open: Boolean) {
        _uiState.update { it.copy(inspectorOpen = open) }
    }

    private fun mutateAndRecompile(
        signal: SignalEvent,
        nextGraph: FoodGraphState = _uiState.value.graph,
        ephemeral: EphemeralSurface? = null,
        banner: String?,
    ) {
        _uiState.update { state ->
            val nextIntent = BayesianIntentEngine.applySignal(
                state = state.intentState,
                signal = signal,
                timestampLabel = state.intentState.contextWindow.clockLabel,
            )
            val compiled = A2UiSurfaceCompiler.compile(
                previous = state.workspace,
                intentState = nextIntent,
                graph = nextGraph,
                pinnedTypes = state.pinnedPrimitives,
                autoMorphEnabled = state.autoMorphEnabled,
                ephemeral = ephemeral,
                nextSeqStart = (state.wireLog.firstOrNull()?.seq ?: 0) + 1,
            )
            state.copy(
                intentState = nextIntent,
                graph = nextGraph,
                workspace = compiled.workspace,
                wireLog = (compiled.wireEvents.reversed() + state.wireLog).take(30),
                lastChefBanner = banner,
            )
        }
    }
}
