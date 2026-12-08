package com.pocketchef.demo.domain.engine

import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiComponentDef
import com.pocketchef.demo.domain.a2ui.A2UiServerEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiWireCodec
import com.pocketchef.demo.domain.a2ui.LATEST_TURN_SURFACE
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
import com.pocketchef.demo.domain.a2ui.POCKET_CHEF_CATALOG_ID
import com.pocketchef.demo.domain.data.CulinaryCatalog
import com.pocketchef.demo.domain.model.ActiveCookPlan
import com.pocketchef.demo.domain.model.AgentBehaviorPolicy
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.ChefNote
import com.pocketchef.demo.domain.model.CookStep
import com.pocketchef.demo.domain.model.DiningVenue
import com.pocketchef.demo.domain.model.KitchenGroceryItem
import com.pocketchef.demo.domain.model.KitchenModuleType
import com.pocketchef.demo.domain.model.KitchenPantryItem
import com.pocketchef.demo.domain.model.LearnedFact
import com.pocketchef.demo.domain.model.RecipeCandidate
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.SavedSpot
import com.pocketchef.demo.domain.model.SpendEntry
import com.pocketchef.demo.domain.model.VetoReason
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

data class ChefEngineState(
    val memory: RelationshipMemory = RelationshipMemory.empty(),
    val policy: AgentBehaviorPolicy = AgentBehaviorPolicy(),
    val nextTurnNumber: Int = 1,
    val createdTurnSurfaces: List<String> = emptyList(),
    val turnComponents: Map<String, List<A2UiComponentDef>> = emptyMap(),
    val latestPlanTurnSurfaceId: String? = null,
    val latestGroceryTurnSurfaceId: String? = null,
    val latestPantryTurnSurfaceId: String? = null,
    val lastGraduationOfferTurn: Int = -10,
)

data class ChefEngineStepResult(
    val nextState: ChefEngineState,
    val frames: List<String>,
)

object LocalChefAgentEngine {

    private val defaultDayOneReplies = listOf(
        QuickReplySpec("Help with dinner tonight", "chat.reply", "Help with dinner tonight"),
        QuickReplySpec("Use what's in my fridge", "chat.reply", "What can I make with what's in my fridge?"),
        QuickReplySpec("Learn a cooking technique", "chat.reply", "How do I get a silky pasta emulsion without clumping?"),
        QuickReplySpec("Build a quick grocery run", "chat.reply", "Build a quick grocery run"),
        QuickReplySpec("Pick a spot to eat out", "chat.reply", "Pick a spot to eat out"),
    )

    fun startSession(policy: AgentBehaviorPolicy = AgentBehaviorPolicy()): ChefEngineStepResult {
        val state = ChefEngineState(policy = policy)
        val frames = mutableListOf<String>()

        frames += encodeCreateMyKitchen(state.memory)

        val turnId = "turn_1"
        val greeting = if (policy.suppressProactiveQuestions || policy.avoidGenericCheckins) {
            "Hey — I'm your Pocket Chef. I don't know anything about your kitchen yet, so tap an area below or tell me what you're cooking or craving."
        } else {
            "Hey — I'm your Pocket Chef. I don't know anything about your kitchen yet, so I won't guess or dump a preset dashboard on you. What would help most right now?"
        }
        val bubble = A2UiComponentDef(
            id = "bubble",
            component = "ChefBubble",
            props = buildJsonObject { put("text", greeting) },
        )
        val replies = quickRepliesComponent(
            id = "replies",
            options = defaultDayOneReplies,
            maxReplies = policy.maxQuickReplies,
        )
        val root = A2UiComponentDef(
            id = "root",
            component = "ColumnShell",
            children = listOf("bubble"),
        )
        val updatedRoot = root.copy(children = listOf("bubble", "replies"))

        frames += encodeCreateTurnSurface(
            surfaceId = turnId,
            components = listOf(root, bubble),
            dataModel = JsonObject(emptyMap()),
        )
        frames += encodeUpdateComponents(turnId, listOf(updatedRoot, replies))

        val nextState = state.copy(
            nextTurnNumber = 2,
            createdTurnSurfaces = listOf(turnId),
            turnComponents = mapOf(turnId to listOf(updatedRoot, bubble, replies)),
        )
        return ChefEngineStepResult(nextState = nextState, frames = frames)
    }

    fun restoreSession(
        memory: RelationshipMemory,
        policy: AgentBehaviorPolicy = AgentBehaviorPolicy(),
    ): ChefEngineStepResult {
        if (memory.learnedFacts.isEmpty() && memory.culinaryNotes.isEmpty() && memory.graduatedModules.isEmpty() && memory.userTurnCount == 0) {
            return startSession(policy)
        }
        val baseState = ChefEngineState(memory = memory, policy = policy)
        val frames = mutableListOf<String>()
        frames += encodeCreateMyKitchen(memory)

        val turnId = "turn_1"
        val summaryBits = buildList {
            if (memory.learnedFacts.isNotEmpty()) add("${memory.learnedFacts.size} saved preference${if (memory.learnedFacts.size == 1) "" else "s"}")
            if (memory.culinaryNotes.isNotEmpty()) add("${memory.culinaryNotes.size} Chef's Note${if (memory.culinaryNotes.size == 1) "" else "s"}")
            if (memory.graduatedModules.isNotEmpty()) add("${memory.graduatedModules.size} My Kitchen card${if (memory.graduatedModules.size == 1) "" else "s"}")
        }.joinToString(", ")

        val safetyNote = if (memory.hardAllergens.isNotEmpty()) {
            " (${memory.hardAllergens.joinToString(", ") { "${it.label.lowercase()}-free" }} active)"
        } else {
            ""
        }
        val text = finalizeBubbleText(
            raw = "Welcome back — restored $summaryBits$safetyNote. Pick up anytime with dinner, technique notes, or dining picks.",
            policy = policy,
            hardAllergens = memory.hardAllergens,
        )
        val bubble = A2UiComponentDef(
            id = "bubble",
            component = "ChefBubble",
            props = buildJsonObject { put("text", text) },
        )
        val replies = quickRepliesComponent(
            id = "replies",
            options = defaultDayOneReplies.take(4),
            maxReplies = policy.maxQuickReplies,
        )
        val root = A2UiComponentDef(id = "root", component = "ColumnShell", children = listOf("bubble", "replies"))
        frames += encodeCreateTurnSurface(
            surfaceId = turnId,
            components = listOf(root, bubble, replies),
            dataModel = JsonObject(emptyMap()),
        )

        val nextState = baseState.copy(
            nextTurnNumber = 2,
            createdTurnSurfaces = listOf(turnId),
            turnComponents = mapOf(turnId to listOf(root, bubble, replies)),
        )
        return ChefEngineStepResult(nextState = nextState, frames = frames)
    }

    fun resetToDayOne(state: ChefEngineState): ChefEngineStepResult {
        val deleteFrames = buildList {
            state.createdTurnSurfaces.forEach { turnId ->
                add(A2UiWireCodec.encodeServerEnvelope(A2UiServerEnvelope.DeleteSurface(turnId)))
            }
            add(A2UiWireCodec.encodeServerEnvelope(A2UiServerEnvelope.DeleteSurface(MY_KITCHEN_SURFACE_ID)))
        }
        val fresh = startSession(state.policy)
        return ChefEngineStepResult(
            nextState = fresh.nextState,
            frames = deleteFrames + fresh.frames,
        )
    }

    fun handleUserMessage(state: ChefEngineState, rawText: String): ChefEngineStepResult {
        val parsed = ChefNaturalLanguageParser.parse(rawText)
        val incrementedMemory = state.memory.copy(userTurnCount = state.memory.userTurnCount + 1)
        val (afterFacts, newlyLearned) = absorbExplicitFacts(incrementedMemory, parsed)
        val caption = if (newlyLearned.isNotEmpty()) {
            "Remembered: ${newlyLearned.joinToString(" • ") { it.summary }}"
        } else {
            ""
        }

        val result = respondToConversation(state, afterFacts, parsed, caption)
        return guardWireSafety(state, result)
    }

    fun handleAction(state: ChefEngineState, envelope: A2UiClientActionEnvelope): ChefEngineStepResult {
        val action = envelope.action
        val targetSurfaceId = if (action.surfaceId == LATEST_TURN_SURFACE) {
            state.createdTurnSurfaces.lastOrNull() ?: action.surfaceId
        } else {
            action.surfaceId
        }
        val context = action.context
        val result = when (action.name) {
            "chat.reply" -> {
                val text = context["text"]?.jsonPrimitive?.contentOrNull.orEmpty()
                if (text.isBlank()) ChefEngineStepResult(state, emptyList())
                else handleUserMessage(state, text)
            }

            "plan.toggleStep" -> {
                val stepId = context["stepId"]?.jsonPrimitive?.contentOrNull
                    ?: return ChefEngineStepResult(state, emptyList())
                val plan = state.memory.activeCookPlan ?: return ChefEngineStepResult(state, emptyList())
                val nextSteps = plan.steps.map { step ->
                    if (step.id == stepId) step.copy(done = !step.done) else step
                }
                val nextPlan = plan.copy(steps = nextSteps)
                val nextMemory = state.memory.copy(activeCookPlan = nextPlan)
                val nextState = state.copy(memory = nextMemory)

                val targets = linkedSetOf(targetSurfaceId)
                if (KitchenModuleType.TONIGHT_PLAN in nextMemory.graduatedModules) {
                    targets += MY_KITCHEN_SURFACE_ID
                    state.latestPlanTurnSurfaceId?.let { targets += it }
                }
                val frames = targets.map { sid ->
                    A2UiWireCodec.encodeServerEnvelope(
                        A2UiServerEnvelope.UpdateDataModel(
                            surfaceId = sid,
                            path = "/plan/steps",
                            value = cookStepsToJson(nextSteps),
                        ),
                    )
                }
                ChefEngineStepResult(nextState = nextState, frames = frames)
            }

            "groceries.toggle" -> {
                val itemId = context["itemId"]?.jsonPrimitive?.contentOrNull
                    ?: return ChefEngineStepResult(state, emptyList())
                val nextList = state.memory.groceryList.map { item ->
                    if (item.id == itemId) item.copy(checked = !item.checked) else item
                }
                val nextMemory = state.memory.copy(groceryList = nextList)
                val nextState = state.copy(memory = nextMemory)

                val targets = linkedSetOf(targetSurfaceId)
                if (KitchenModuleType.GROCERIES in nextMemory.graduatedModules) {
                    targets += MY_KITCHEN_SURFACE_ID
                    state.latestGroceryTurnSurfaceId?.let { targets += it }
                }
                val frames = targets.map { sid ->
                    A2UiWireCodec.encodeServerEnvelope(
                        A2UiServerEnvelope.UpdateDataModel(
                            surfaceId = sid,
                            path = "/groceries/items",
                            value = groceriesToJson(nextList),
                        ),
                    )
                }
                ChefEngineStepResult(nextState = nextState, frames = frames)
            }

            "groceries.clearChecked" -> {
                val nextList = state.memory.groceryList.filterNot { it.checked }
                val nextMemory = state.memory.copy(groceryList = nextList)
                val nextState = state.copy(memory = nextMemory)

                val targets = linkedSetOf(targetSurfaceId)
                if (KitchenModuleType.GROCERIES in nextMemory.graduatedModules) {
                    targets += MY_KITCHEN_SURFACE_ID
                    state.latestGroceryTurnSurfaceId?.let { targets += it }
                }
                val frames = targets.map { sid ->
                    A2UiWireCodec.encodeServerEnvelope(
                        A2UiServerEnvelope.UpdateDataModel(
                            surfaceId = sid,
                            path = "/groceries/items",
                            value = groceriesToJson(nextList),
                        ),
                    )
                }
                ChefEngineStepResult(nextState = nextState, frames = frames)
            }

            "pantry.toggleUsed" -> {
                val itemId = context["itemId"]?.jsonPrimitive?.contentOrNull
                    ?: return ChefEngineStepResult(state, emptyList())
                val nextPantry = state.memory.knownIngredients.map { item ->
                    if (item.id == itemId) item.copy(used = !item.used) else item
                }
                val nextMemory = state.memory.copy(knownIngredients = nextPantry)
                val nextState = state.copy(memory = nextMemory)

                val targets = linkedSetOf(targetSurfaceId)
                if (KitchenModuleType.PANTRY in nextMemory.graduatedModules) {
                    targets += MY_KITCHEN_SURFACE_ID
                    state.latestPantryTurnSurfaceId?.let { targets += it }
                }
                val frames = targets.map { sid ->
                    A2UiWireCodec.encodeServerEnvelope(
                        A2UiServerEnvelope.UpdateDataModel(
                            surfaceId = sid,
                            path = "/pantry/items",
                            value = pantryToJson(nextPantry),
                        ),
                    )
                }
                ChefEngineStepResult(nextState = nextState, frames = frames)
            }

            "recipe.start", "recipe.pick" -> {
                val recipeId = context["recipeId"]?.jsonPrimitive?.contentOrNull
                val recipe = CulinaryCatalog.recipes.firstOrNull { it.recipeId == recipeId }
                    ?.takeIf { r -> r.allergens.none { it in state.memory.hardAllergens } }
                    ?: AllergenFirewall.filterSafeRecipes(CulinaryCatalog.recipes, state.memory.hardAllergens).firstOrNull()
                    ?: return ChefEngineStepResult(state, emptyList())
                startCookPlanTurn(state, state.memory, recipe, caption = "")
            }

            "groceries.addMissing" -> {
                val missing = state.memory.activeCookPlan?.missingItems.orEmpty()
                val ownedKeys = state.memory.knownIngredients.filterNot { it.used }.map { it.name.lowercase() }
                val toAdd = missing.filter { staple ->
                    ownedKeys.none { owned -> owned in staple.lowercase() || staple.lowercase() in owned }
                }
                val merged = mergeGroceryItems(
                    existing = state.memory.groceryList,
                    newItems = toAdd.ifEmpty { missing },
                    note = "For ${state.memory.activeCookPlan?.title ?: "tonight"}",
                )
                val clearedPlan = state.memory.activeCookPlan?.copy(missingItems = emptyList())
                val nextMemory = state.memory.copy(groceryList = merged, activeCookPlan = clearedPlan)

                val turnId = "turn_${state.nextTurnNumber}"
                val bubbleText = finalizeBubbleText(
                    raw = if (merged.isEmpty()) "You already have everything you need for this dish."
                    else "Added ${toAdd.size.coerceAtLeast(1)} missing staples to your list so shopping stays quick.",
                    policy = state.policy,
                    hardAllergens = nextMemory.hardAllergens,
                )
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject { put("text", bubbleText) },
                )
                val groceryCard = groceryListComponent(id = "groceries_card", canRemove = false)
                val components = mutableListOf(bubble, groceryCard)
                var nextOfferTurn = state.lastGraduationOfferTurn
                if (canOfferGraduation(state, nextMemory, KitchenModuleType.GROCERIES)) {
                    components += graduationOfferComponent(
                        id = "grad_groceries",
                        module = KitchenModuleType.GROCERIES,
                        title = "Keep Grocery List on My Kitchen?",
                        reason = "Check things off in the aisle anytime without scrolling back through chat.",
                    )
                    nextOfferTurn = nextMemory.userTurnCount
                }

                val extraFrames = mutableListOf<String>()
                if (KitchenModuleType.GROCERIES in nextMemory.graduatedModules) {
                    extraFrames += encodeUpdateMyKitchenData(nextMemory)
                }
                if (KitchenModuleType.TONIGHT_PLAN in nextMemory.graduatedModules && clearedPlan != null) {
                    extraFrames += A2UiWireCodec.encodeServerEnvelope(
                        A2UiServerEnvelope.UpdateDataModel(
                            surfaceId = MY_KITCHEN_SURFACE_ID,
                            path = "/plan",
                            value = activeCookPlanToJson(clearedPlan),
                        ),
                    )
                }

                val dataModel = buildDataModelForMemory(nextMemory)
                val turnRes = buildTurnResult(
                    state = state.copy(
                        memory = nextMemory,
                        latestGroceryTurnSurfaceId = turnId,
                        lastGraduationOfferTurn = nextOfferTurn,
                    ),
                    turnId = turnId,
                    progressiveParts = components,
                    dataModel = dataModel,
                )
                turnRes.copy(frames = extraFrames + turnRes.frames)
            }

            "cook.moreIdeas", "cook.withPantry" -> {
                val safe = rankRecipes(state.memory)
                val turnId = "turn_${state.nextTurnNumber}"
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put(
                            "text",
                            finalizeBubbleText(
                                "Here are a few quick, allergen-safe options you can actually pull off tonight.",
                                state.policy,
                                state.memory.hardAllergens,
                            ),
                        )
                    },
                )
                val deck = choiceDeckComponent(
                    id = "choice_deck",
                    title = "Pick Tonight's Action",
                    subtitle = safeFilterSubtitle(state.memory.hardAllergens, "Tap one to get cooking steps"),
                    mode = "RECIPE",
                    vetoEnabled = false,
                )
                val dataModel = buildJsonObject {
                    put("choices", buildJsonObject {
                        put("items", recipesToChoiceJson(safe.take(3)))
                    })
                }
                buildTurnResult(
                    state = state,
                    turnId = turnId,
                    progressiveParts = listOf(bubble, deck),
                    dataModel = dataModel,
                )
            }

            "cook.quickBudgetMeal" -> {
                val safeCheap = rankRecipes(state.memory).sortedBy { it.costPerServingDollars }.firstOrNull()
                    ?: return ChefEngineStepResult(state, emptyList())
                startCookPlanTurn(
                    state = state,
                    memory = state.memory,
                    recipe = safeCheap,
                    caption = "Picked your lowest-cost quick meal (~\$${safeCheap.costPerServingDollars}/serv) to protect your weekly runway.",
                )
            }

            "spot.pick" -> {
                val venueId = context["venueId"]?.jsonPrimitive?.contentOrNull
                val venue = CulinaryCatalog.venues.firstOrNull { it.venueId == venueId }
                    ?.takeIf { v -> v.allergens.none { it in state.memory.hardAllergens } }
                    ?: return ChefEngineStepResult(state, emptyList())
                val spot = SavedSpot(
                    venueId = venue.venueId,
                    name = venue.name,
                    detail = "${venue.neighborhood} • ${venue.vibeLabel}",
                    perPersonDollars = venue.avgPerPersonDollars,
                )
                val nextSpots = (listOf(spot) + state.memory.savedSpots.filterNot { it.venueId == spot.venueId }).take(6)
                val fact = LearnedFact(
                    id = "fact_spot_${venue.venueId}",
                    category = "Taste",
                    summary = "Likes ${venue.name} (~\$${venue.avgPerPersonDollars}/pp)",
                )
                val nextMemory = state.memory.copy(
                    savedSpots = nextSpots,
                    learnedFacts = upsertFact(state.memory.learnedFacts, fact),
                )

                val turnId = "turn_${state.nextTurnNumber}"
                val rawBubble = if (state.policy.suppressProactiveQuestions) {
                    "Great call — ${venue.name} (~\$${venue.avgPerPersonDollars}/person, ${venue.vibeLabel}). Tap below to log spend or browse another pick."
                } else {
                    "Great call — ${venue.name} (~\$${venue.avgPerPersonDollars}/person, ${venue.vibeLabel}). Want me to log it toward your week?"
                }
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put("text", finalizeBubbleText(rawBubble, state.policy, nextMemory.hardAllergens))
                    },
                )
                val replies = quickRepliesComponent(
                    id = "replies",
                    options = listOf(
                        QuickReplySpec("Log \$${venue.avgPerPersonDollars} spend", "chat.reply", "Spent \$${venue.avgPerPersonDollars} at ${venue.name}"),
                        QuickReplySpec("Show other options", "chat.reply", "Pick another spot to eat out"),
                    ),
                    maxReplies = state.policy.maxQuickReplies,
                )
                val parts = mutableListOf(bubble, replies)
                var nextOfferTurn = state.lastGraduationOfferTurn
                if (canOfferGraduation(state, nextMemory, KitchenModuleType.DINING_SPOTS)) {
                    parts += graduationOfferComponent(
                        id = "grad_spots",
                        module = KitchenModuleType.DINING_SPOTS,
                        title = "Keep Saved Spots on My Kitchen?",
                        reason = "Hold onto neighborhood favorites you've actually vetted together.",
                    )
                    nextOfferTurn = nextMemory.userTurnCount
                }

                val extra = if (KitchenModuleType.DINING_SPOTS in nextMemory.graduatedModules) {
                    listOf(encodeUpdateMyKitchenData(nextMemory))
                } else emptyList()

                val turnRes = buildTurnResult(
                    state = state.copy(memory = nextMemory, lastGraduationOfferTurn = nextOfferTurn),
                    turnId = turnId,
                    progressiveParts = parts,
                    dataModel = buildDataModelForMemory(nextMemory),
                )
                turnRes.copy(frames = extra + turnRes.frames)
            }

            "spot.veto" -> {
                val venueId = context["venueId"]?.jsonPrimitive?.contentOrNull
                    ?: return ChefEngineStepResult(state, emptyList())
                val reasonRaw = context["reason"]?.jsonPrimitive?.contentOrNull ?: "NOT_IN_MOOD"
                val reason = runCatching { VetoReason.valueOf(reasonRaw) }.getOrDefault(VetoReason.NOT_IN_MOOD)
                val vetoedVenue = CulinaryCatalog.venues.firstOrNull { it.venueId == venueId }

                val (preferQuiet, newCap, factText) = when (reason) {
                    VetoReason.TOO_NOISY -> Triple(true, state.memory.diningPriceCapDollars, "Prefers calmer, quieter dining spots")
                    VetoReason.TOO_PRICEY -> {
                        val nextCap = ((vetoedVenue?.avgPerPersonDollars ?: 30) - 4).coerceAtLeast(18)
                        Triple(state.memory.preferQuietSpots, nextCap, "Keeps casual spots under \$$nextCap/pp")
                    }
                    VetoReason.NOT_IN_MOOD -> Triple(state.memory.preferQuietSpots, state.memory.diningPriceCapDollars, "Passed on ${vetoedVenue?.cuisine ?: "that spot"} tonight")
                }

                val nextMemory = state.memory.copy(
                    vetoedVenueIds = state.memory.vetoedVenueIds + venueId,
                    preferQuietSpots = preferQuiet,
                    diningPriceCapDollars = newCap,
                    learnedFacts = upsertFact(
                        state.memory.learnedFacts,
                        LearnedFact("fact_veto_${reason.name}", "Preference", factText),
                    ),
                )
                val updatedSpots = rankVenues(nextMemory)
                val turnId = "turn_${state.nextTurnNumber}"
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put(
                            "text",
                            finalizeBubbleText(
                                "Noted (${reason.label.lowercase()}). I'll skip ${vetoedVenue?.name ?: "that spot"} and recalibrated your picks.",
                                state.policy,
                                nextMemory.hardAllergens,
                            ),
                        )
                        put("learnedCaption", "Remembered: $factText")
                    },
                )
                val deck = choiceDeckComponent(
                    id = "choice_deck",
                    title = "Updated Spots for You",
                    subtitle = if (updatedSpots.isEmpty()) "No spots matched that exact filter — widen price or try cooking?" else "Adjusted from your feedback",
                    mode = "DINING",
                    vetoEnabled = true,
                )
                val dataModel = buildJsonObject {
                    put("choices", buildJsonObject {
                        put("items", venuesToChoiceJson(updatedSpots.take(3)))
                    })
                }
                buildTurnResult(
                    state = state.copy(memory = nextMemory),
                    turnId = turnId,
                    progressiveParts = listOf(bubble, deck),
                    dataModel = dataModel,
                )
            }

            "spot.logSpend" -> {
                val dollars = context["dollars"]?.jsonPrimitive?.intOrNull ?: return ChefEngineStepResult(state, emptyList())
                val name = context["name"]?.jsonPrimitive?.contentOrNull ?: "Dining out"
                handleUserMessage(state, "Spent \$$dollars at $name")
            }

            "notes.save" -> {
                val noteId = context["noteId"]?.jsonPrimitive?.contentOrNull
                    ?: context["id"]?.jsonPrimitive?.contentOrNull
                    ?: return ChefEngineStepResult(state, emptyList())
                val title = context["title"]?.jsonPrimitive?.contentOrNull ?: "Chef's Note"
                val category = context["category"]?.jsonPrimitive?.contentOrNull ?: "Technique"
                val summary = context["summary"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val bullets = runCatching {
                    context["bullets"]?.jsonArray?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
                }.getOrDefault(emptyList())

                val newNote = ChefNote(
                    id = noteId,
                    title = title,
                    category = category,
                    summary = summary,
                    bullets = bullets.take(5),
                )
                val nextNotes = (listOf(newNote) + state.memory.culinaryNotes.filterNot { it.id == noteId }).take(25)
                val nextMemory = state.memory.copy(culinaryNotes = nextNotes)

                val frames = mutableListOf<String>()
                if (targetSurfaceId in state.createdTurnSurfaces || targetSurfaceId == MY_KITCHEN_SURFACE_ID) {
                    frames += A2UiWireCodec.encodeServerEnvelope(
                        A2UiServerEnvelope.UpdateDataModel(
                            surfaceId = targetSurfaceId,
                            path = "/note/saved",
                            value = JsonPrimitive(true),
                        ),
                    )
                    frames += A2UiWireCodec.encodeServerEnvelope(
                        A2UiServerEnvelope.UpdateDataModel(
                            surfaceId = targetSurfaceId,
                            path = "/notes/savedById/$noteId",
                            value = JsonPrimitive(true),
                        ),
                    )
                }

                if (KitchenModuleType.CHEF_NOTES in nextMemory.graduatedModules) {
                    frames += encodeUpdateMyKitchenData(nextMemory)
                    ChefEngineStepResult(nextState = state.copy(memory = nextMemory), frames = frames)
                } else if (canOfferGraduation(state, nextMemory, KitchenModuleType.CHEF_NOTES)) {
                    val turnId = "turn_${state.nextTurnNumber}"
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", finalizeBubbleText("Saved \"$title\" to your notes.", state.policy, nextMemory.hardAllergens))
                        },
                    )
                    val offer = graduationOfferComponent(
                        id = "grad_chef_notes",
                        module = KitchenModuleType.CHEF_NOTES,
                        title = "Keep Chef's Notes on My Kitchen?",
                        reason = "Pin your saved technique and flavor notes for fast kitchen reference.",
                    )
                    val turnRes = buildTurnResult(
                        state = state.copy(memory = nextMemory, lastGraduationOfferTurn = nextMemory.userTurnCount),
                        turnId = turnId,
                        progressiveParts = listOf(bubble, offer),
                        dataModel = buildDataModelForMemory(nextMemory),
                    )
                    turnRes.copy(frames = frames + turnRes.frames)
                } else {
                    ChefEngineStepResult(nextState = state.copy(memory = nextMemory), frames = frames)
                }
            }

            "notes.remove" -> {
                val noteId = context["noteId"]?.jsonPrimitive?.contentOrNull
                    ?: context["id"]?.jsonPrimitive?.contentOrNull
                    ?: return ChefEngineStepResult(state, emptyList())
                val nextNotes = state.memory.culinaryNotes.filterNot { it.id == noteId }
                val nextMemory = state.memory.copy(culinaryNotes = nextNotes)
                val frames = mutableListOf<String>()
                if (KitchenModuleType.CHEF_NOTES in nextMemory.graduatedModules) {
                    frames += encodeUpdateMyKitchenData(nextMemory)
                }
                state.createdTurnSurfaces.forEach { sid ->
                    frames += A2UiWireCodec.encodeServerEnvelope(
                        A2UiServerEnvelope.UpdateDataModel(
                            surfaceId = sid,
                            path = "/notes/savedById/$noteId",
                            value = JsonPrimitive(false),
                        ),
                    )
                }
                ChefEngineStepResult(nextState = state.copy(memory = nextMemory), frames = frames)
            }

            "surface.graduate" -> {
                val modId = context["moduleId"]?.jsonPrimitive?.contentOrNull
                val module = KitchenModuleType.entries.firstOrNull { it.id == modId }
                    ?: return ChefEngineStepResult(state, emptyList())
                val nextGraduated = if (module in state.memory.graduatedModules) {
                    state.memory.graduatedModules
                } else {
                    state.memory.graduatedModules + module
                }
                val nextMemory = state.memory.copy(
                    graduatedModules = nextGraduated,
                    declinedOffers = state.memory.declinedOffers - module,
                )
                val frames = mutableListOf<String>()
                if (targetSurfaceId in state.createdTurnSurfaces) {
                    frames += A2UiWireCodec.encodeServerEnvelope(
                        A2UiServerEnvelope.UpdateDataModel(
                            surfaceId = targetSurfaceId,
                            path = "/graduate/${module.id}/accepted",
                            value = JsonPrimitive(true),
                        ),
                    )
                }
                frames += encodeUpdateMyKitchenFrames(nextMemory)
                ChefEngineStepResult(nextState = state.copy(memory = nextMemory), frames = frames)
            }

            "surface.declineGraduate" -> {
                val modId = context["moduleId"]?.jsonPrimitive?.contentOrNull
                val module = KitchenModuleType.entries.firstOrNull { it.id == modId }
                    ?: return ChefEngineStepResult(state, emptyList())
                val nextMemory = state.memory.copy(declinedOffers = state.memory.declinedOffers + module)
                val existingComps = state.turnComponents[targetSurfaceId].orEmpty()
                val remaining = existingComps.filterNot {
                    it.component == "GraduationOfferCard" && it.props["moduleId"]?.jsonPrimitive?.contentOrNull == modId
                }
                val newRoot = remaining.firstOrNull { it.id == "root" }?.copy(
                    children = remaining.filter { it.id != "root" }.map { it.id },
                ) ?: return ChefEngineStepResult(state.copy(memory = nextMemory), emptyList())

                val frames = listOf(
                    encodeUpdateComponents(targetSurfaceId, listOf(newRoot) + remaining.filter { it.id != "root" }),
                )
                ChefEngineStepResult(
                    nextState = state.copy(
                        memory = nextMemory,
                        turnComponents = state.turnComponents + (targetSurfaceId to (listOf(newRoot) + remaining.filter { it.id != "root" })),
                    ),
                    frames = frames,
                )
            }

            "kitchen.removeModule" -> {
                val modId = context["moduleId"]?.jsonPrimitive?.contentOrNull
                val module = KitchenModuleType.entries.firstOrNull { it.id == modId }
                    ?: return ChefEngineStepResult(state, emptyList())
                val nextMemory = state.memory.copy(
                    graduatedModules = state.memory.graduatedModules.filterNot { it == module },
                )
                val frames = encodeUpdateMyKitchenFrames(nextMemory)
                ChefEngineStepResult(nextState = state.copy(memory = nextMemory), frames = frames)
            }

            else -> ChefEngineStepResult(state, emptyList())
        }
        return guardWireSafety(state, result)
    }

    fun forgetFact(state: ChefEngineState, factId: String): ChefEngineStepResult {
        val fact = state.memory.learnedFacts.firstOrNull { it.id == factId }
            ?: return ChefEngineStepResult(state, emptyList())

        var nextMemory = state.memory.copy(
            learnedFacts = state.memory.learnedFacts.filterNot { it.id == factId },
        )
        if (fact.allergen != null) {
            nextMemory = nextMemory.copy(
                hardAllergens = nextMemory.hardAllergens - fact.allergen,
                askedTopics = nextMemory.askedTopics - "allergens",
            )
        }
        if (fact.ingredientKey != null) {
            nextMemory = nextMemory.copy(
                knownIngredients = nextMemory.knownIngredients.filterNot { it.id == "ing_${fact.ingredientKey}" },
            )
        }
        if (fact.clearsBudget) {
            nextMemory = nextMemory.copy(
                weeklyBudgetDollars = null,
                askedTopics = nextMemory.askedTopics - "budget",
            )
        }
        if (fact.clearsHousehold) {
            nextMemory = nextMemory.copy(
                householdNote = null,
                askedTopics = nextMemory.askedTopics - "household",
            )
        }
        if (fact.clearsFocus) {
            nextMemory = nextMemory.copy(focusStyle = null)
        }

        val frames = if (nextMemory.graduatedModules.isNotEmpty()) {
            encodeUpdateMyKitchenFrames(nextMemory)
        } else {
            emptyList()
        }
        return ChefEngineStepResult(nextState = state.copy(memory = nextMemory), frames = frames)
    }

    private fun respondToConversation(
        state: ChefEngineState,
        memory: RelationshipMemory,
        parsed: ParsedUserUtterance,
        caption: String,
    ): ChefEngineStepResult {
        val turnId = "turn_${state.nextTurnNumber}"
        val policy = state.policy

        if (parsed.wantsSimpleLowPressure && parsed.ingredients.isEmpty() && parsed.craftTopic == null) {
            val bubble = A2UiComponentDef(
                id = "bubble",
                component = "ChefBubble",
                props = buildJsonObject {
                    put("text", finalizeBubbleText("Keeping it calm and direct — no extra prompts. Tap one concrete option below anytime you want.", policy, memory.hardAllergens))
                    if (caption.isNotEmpty()) put("learnedCaption", caption)
                },
            )
            val replies = quickRepliesComponent(
                id = "replies",
                options = listOf(
                    QuickReplySpec("Show 15m dinner ideas", "chat.reply", "Show 2 quick 15-min ideas"),
                    QuickReplySpec("Pick a spot out", "chat.reply", "Pick a spot to eat out"),
                ),
                maxReplies = policy.maxQuickReplies,
            )
            return buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
        }

        return when (parsed.intent) {
            ParsedIntentKind.CULINARY_CRAFT -> buildCulinaryCraftTurn(state, memory, parsed, caption)

            ParsedIntentKind.ADD_GROCERIES, ParsedIntentKind.SHOW_GROCERIES -> {
                if (memory.groceryList.isEmpty()) {
                    val rawText = if (policy.suppressProactiveQuestions) {
                        "Your grocery list is empty right now. Type items like \"add milk and sourdough\" or tap a starter below."
                    } else {
                        "Sure — nothing's on your list yet. What do you need to grab?"
                    }
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", finalizeBubbleText(rawText, policy, memory.hardAllergens))
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val replies = quickRepliesComponent(
                        id = "replies",
                        options = buildList {
                            if (Allergen.DAIRY !in memory.hardAllergens && Allergen.EGG !in memory.hardAllergens && Allergen.GLUTEN !in memory.hardAllergens) {
                                add(QuickReplySpec("Milk, eggs & sourdough", "chat.reply", "Milk, eggs & sourdough"))
                            } else {
                                add(QuickReplySpec("Garlic, spinach & rice", "chat.reply", "Add garlic, baby spinach, and rice"))
                            }
                            add(QuickReplySpec("Help with dinner first", "chat.reply", "Help with dinner tonight"))
                        },
                        maxReplies = policy.maxQuickReplies,
                    )
                    buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
                } else {
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", finalizeBubbleText("Here's your live grocery list — tap items as you grab them.", policy, memory.hardAllergens))
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val listCard = groceryListComponent(id = "groceries_card", canRemove = false)
                    val parts = mutableListOf(bubble, listCard)
                    var nextOfferTurn = state.lastGraduationOfferTurn
                    if (canOfferGraduation(state, memory, KitchenModuleType.GROCERIES)) {
                        parts += graduationOfferComponent(
                            id = "grad_groceries",
                            module = KitchenModuleType.GROCERIES,
                            title = "Keep Grocery List on My Kitchen?",
                            reason = "Pull it up with one tap in the store instead of hunting back through chat.",
                        )
                        nextOfferTurn = memory.userTurnCount
                    }
                    val extra = if (KitchenModuleType.GROCERIES in memory.graduatedModules) {
                        listOf(encodeUpdateMyKitchenData(memory))
                    } else emptyList()

                    val turnRes = buildTurnResult(
                        state = state.copy(
                            memory = memory,
                            latestGroceryTurnSurfaceId = turnId,
                            lastGraduationOfferTurn = nextOfferTurn,
                        ),
                        turnId = turnId,
                        progressiveParts = parts,
                        dataModel = buildDataModelForMemory(memory),
                    )
                    turnRes.copy(frames = extra + turnRes.frames)
                }
            }

            ParsedIntentKind.BUDGET_OR_SPEND -> {
                if (memory.weeklyBudgetDollars == null && memory.spendEntries.isEmpty()) {
                    val alreadyAskedBudget = "budget" in memory.askedTopics
                    val updatedTopics = memory.askedTopics + "budget"
                    val rawText = if (policy.suppressProactiveQuestions || alreadyAskedBudget) {
                        "I can track weekly food spend whenever you're ready. Tap a target below or mention any expense anytime."
                    } else {
                        "Happy to keep an eye on food spend together. What weekly food ballpark feels realistic?"
                    }
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", finalizeBubbleText(rawText, policy, memory.hardAllergens))
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val replies = quickRepliesComponent(
                        id = "replies",
                        options = listOf(
                            QuickReplySpec("Set \$180/wk target", "chat.reply", "Set \$180/wk budget"),
                            QuickReplySpec("Set \$220/wk target", "chat.reply", "Set \$220/wk budget"),
                            QuickReplySpec("Spent \$42 groceries", "chat.reply", "Spent \$42 on groceries"),
                        ),
                        maxReplies = policy.maxQuickReplies,
                    )
                    buildTurnResult(
                        state.copy(memory = memory.copy(askedTopics = updatedTopics)),
                        turnId,
                        listOf(bubble, replies),
                        JsonObject(emptyMap()),
                    )
                } else {
                    val safeSpots = rankVenues(memory).take(2)
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", finalizeBubbleText(buildSpendGuidance(memory), policy, memory.hardAllergens))
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val spendCard = spendPulseComponent(id = "spend_card", canRemove = false)
                    val parts = mutableListOf(bubble, spendCard)
                    if (safeSpots.isNotEmpty() && parsed.rawText.lowercase().let { "out" in it || "diner" in it || "spent" in it }) {
                        parts += choiceDeckComponent(
                            id = "choice_deck",
                            title = "Spots That Fit Your Runway",
                            subtitle = safeFilterSubtitle(memory.hardAllergens, "Tap one to save or veto what doesn't fit"),
                            mode = "DINING",
                            vetoEnabled = true,
                        )
                    }
                    var nextOfferTurn = state.lastGraduationOfferTurn
                    if (canOfferGraduation(state, memory, KitchenModuleType.SPEND_PULSE)) {
                        parts += graduationOfferComponent(
                            id = "grad_spend",
                            module = KitchenModuleType.SPEND_PULSE,
                            title = "Keep Weekly Spend on My Kitchen?",
                            reason = "See what's left for the weekend at a glance before heading out.",
                        )
                        nextOfferTurn = memory.userTurnCount
                    }
                    val extra = if (KitchenModuleType.SPEND_PULSE in memory.graduatedModules) {
                        listOf(encodeUpdateMyKitchenData(memory))
                    } else emptyList()

                    val dataModel = buildJsonObject {
                        val full = buildDataModelForMemory(memory)
                        full.forEach { (k, v) -> put(k, v) }
                        put("choices", buildJsonObject {
                            put("items", venuesToChoiceJson(safeSpots))
                        })
                    }
                    val turnRes = buildTurnResult(
                        state.copy(memory = memory, lastGraduationOfferTurn = nextOfferTurn),
                        turnId,
                        parts,
                        dataModel,
                    )
                    turnRes.copy(frames = extra + turnRes.frames)
                }
            }

            ParsedIntentKind.EAT_OUT -> {
                val safeVenues = rankVenues(memory)
                if (parsed.diningPerPersonCap == null && parsed.rawText.equals("Pick a spot to eat out", ignoreCase = true) && "dining_vibe" !in memory.askedTopics) {
                    val updatedTopics = memory.askedTopics + "dining_vibe"
                    val rawText = if (policy.suppressProactiveQuestions) {
                        "Pick a rough budget or vibe below and I'll narrow down allergen-safe neighborhood spots."
                    } else {
                        "What kind of night are you aiming for?"
                    }
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", finalizeBubbleText(rawText, policy, memory.hardAllergens))
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val replies = quickRepliesComponent(
                        id = "replies",
                        options = listOf(
                            QuickReplySpec("Casual tacos <\$25/pp", "chat.reply", "Casual spots under \$25/pp"),
                            QuickReplySpec("Lively w/ friends <\$35/pp", "chat.reply", "Lively spots with friends under \$35/pp"),
                            QuickReplySpec("Cozy date night", "chat.reply", "Cozy date night spot"),
                        ),
                        maxReplies = policy.maxQuickReplies,
                    )
                    buildTurnResult(
                        state.copy(memory = memory.copy(askedTopics = updatedTopics)),
                        turnId,
                        listOf(bubble, replies),
                        JsonObject(emptyMap()),
                    )
                } else {
                    val updatedTopics = memory.askedTopics + "dining_vibe"
                    val rawText = if (safeVenues.isEmpty()) {
                        "Everything on hand hit a filter — loosen the price cap or switch to a quick meal at home."
                    } else {
                        "Here are ${safeVenues.take(3).size} spots that fit right now. Tap a reason below any card if it's the wrong vibe so I learn your taste."
                    }
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", finalizeBubbleText(rawText, policy, memory.hardAllergens))
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val deck = choiceDeckComponent(
                        id = "choice_deck",
                        title = "Places Worth Going",
                        subtitle = safeFilterSubtitle(
                            memory.hardAllergens,
                            if (memory.diningPriceCapDollars != null) "Filtered under \$${memory.diningPriceCapDollars}/pp" else "Matched to your feedback",
                        ),
                        mode = "DINING",
                        vetoEnabled = true,
                    )
                    val dataModel = buildJsonObject {
                        put("choices", buildJsonObject {
                            put("items", venuesToChoiceJson(safeVenues.take(3)))
                        })
                    }
                    buildTurnResult(state.copy(memory = memory.copy(askedTopics = updatedTopics)), turnId, listOf(bubble, deck), dataModel)
                }
            }

            ParsedIntentKind.PANTRY_SHARE -> {
                val safe = rankRecipes(memory)
                val updatedTopics = memory.askedTopics + "pantry"
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put("text", finalizeBubbleText("Got it — I noted what you have on hand and matched meals around those ingredients first.", policy, memory.hardAllergens))
                        if (caption.isNotEmpty()) put("learnedCaption", caption)
                    },
                )
                val pantryCard = pantryNoteComponent(id = "pantry_card", canRemove = false)
                val deck = choiceDeckComponent(
                    id = "choice_deck",
                    title = "Best Matches Using Those",
                    subtitle = safeFilterSubtitle(memory.hardAllergens, "Tap one for 3-step cook directions"),
                    mode = "RECIPE",
                    vetoEnabled = false,
                )
                val parts = mutableListOf(bubble, pantryCard, deck)
                var nextOfferTurn = state.lastGraduationOfferTurn
                if (canOfferGraduation(state, memory, KitchenModuleType.PANTRY)) {
                    parts += graduationOfferComponent(
                        id = "grad_pantry",
                        module = KitchenModuleType.PANTRY,
                        title = "Keep On-Hand Ingredients in My Kitchen?",
                        reason = "Track what you want to finish before your next store run.",
                    )
                    nextOfferTurn = memory.userTurnCount
                }
                val dataModel = buildJsonObject {
                    val full = buildDataModelForMemory(memory)
                    full.forEach { (k, v) -> put(k, v) }
                    put("choices", buildJsonObject {
                        put("items", recipesToChoiceJson(safe.take(2)))
                    })
                }
                buildTurnResult(
                    state = state.copy(
                        memory = memory.copy(askedTopics = updatedTopics),
                        latestPantryTurnSurfaceId = turnId,
                        lastGraduationOfferTurn = nextOfferTurn,
                    ),
                    turnId = turnId,
                    progressiveParts = parts,
                    dataModel = dataModel,
                )
            }

            ParsedIntentKind.COOK_TONIGHT -> {
                if (memory.knownIngredients.isEmpty() && !parsed.wantsQuickIdeasNow && "pantry" !in memory.askedTopics) {
                    val updatedTopics = memory.askedTopics + "pantry"
                    val rawText = if (policy.suppressProactiveQuestions) {
                        "Tell me 1 or 2 things in your fridge or tap a starter below for fast 3-step directions."
                    } else {
                        "Let's figure out dinner without a long recipe search. What 1 or 2 ingredients are in your fridge right now?"
                    }
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", finalizeBubbleText(rawText, policy, memory.hardAllergens))
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val replies = quickRepliesComponent(
                        id = "replies",
                        options = buildList {
                            add(QuickReplySpec("Chicken & spinach", "chat.reply", "We have chicken thighs and baby spinach"))
                            if (Allergen.EGG !in memory.hardAllergens) {
                                add(QuickReplySpec("Eggs & rice", "chat.reply", "We have eggs and rice"))
                            } else {
                                add(QuickReplySpec("Chickpeas & rice", "chat.reply", "We have chickpeas and rice"))
                            }
                            add(QuickReplySpec("Show 2 quick 15m ideas", "chat.reply", "Show 2 quick 15-min ideas"))
                        },
                        maxReplies = policy.maxQuickReplies,
                    )
                    buildTurnResult(state.copy(memory = memory.copy(askedTopics = updatedTopics)), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
                } else if (parsed.ingredients.isNotEmpty() && !parsed.wantsQuickIdeasNow) {
                    val top = rankRecipes(memory).first()
                    startCookPlanTurn(
                        state = state,
                        memory = memory,
                        recipe = top,
                        caption = caption,
                        introPrefix = "With what you have on hand, this gets dinner on the table cleanly: ",
                    )
                } else {
                    val safe = rankRecipes(memory)
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", finalizeBubbleText("Here are fast, low-fuss options. Tap any one for exact steps and what you'd still need to buy.", policy, memory.hardAllergens))
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val deck = choiceDeckComponent(
                        id = "choice_deck",
                        title = "Fast Tonight Ideas",
                        subtitle = safeFilterSubtitle(memory.hardAllergens, "Tap one for exact cooking steps"),
                        mode = "RECIPE",
                        vetoEnabled = false,
                    )
                    val dataModel = buildJsonObject {
                        put("choices", buildJsonObject {
                            put("items", recipesToChoiceJson(safe.take(3)))
                        })
                    }
                    buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, deck), dataModel)
                }
            }

            ParsedIntentKind.GENERAL_CHAT -> {
                val bubbleText = when {
                    memory.hardAllergens.isNotEmpty() && parsed.allergens.isNotEmpty() -> {
                        val safetyPrefix = "Hard safety lock on ${memory.hardAllergens.joinToString(" and ") { it.label.lowercase() }} — I won't suggest anything containing it."
                        if (policy.suppressProactiveQuestions || policy.avoidGenericCheckins) {
                            "$safetyPrefix Tell me what you'd like to cook, learn, or grab tonight."
                        } else {
                            "$safetyPrefix What are you in the mood to cook or eat tonight?"
                        }
                    }
                    policy.avoidGenericCheckins || policy.suppressProactiveQuestions -> {
                        val reflect = if (caption.isNotEmpty()) "Noted. " else ""
                        "${reflect}Jump in anytime with ingredients, a cooking technique question, or a dining vibe."
                    }
                    else -> {
                        val reflect = if (caption.isNotEmpty()) "Noted! " else ""
                        "${reflect}What sounds best right now — dinner from scratch, a technique tip, groceries, or a spot to eat out?"
                    }
                }
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put("text", finalizeBubbleText(bubbleText, policy, memory.hardAllergens))
                        if (caption.isNotEmpty()) put("learnedCaption", caption)
                    },
                )
                val replies = quickRepliesComponent(
                    id = "replies",
                    options = listOf(
                        QuickReplySpec("Help with dinner", "chat.reply", "Help with dinner tonight"),
                        QuickReplySpec("Learn pasta emulsion", "chat.reply", "How do I get a silky pasta emulsion without clumping?"),
                        QuickReplySpec("Grocery list", "chat.reply", "Build a quick grocery run"),
                        QuickReplySpec("Pick a spot out", "chat.reply", "Pick a spot to eat out"),
                    ),
                    maxReplies = policy.maxQuickReplies,
                )
                buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
            }
        }
    }

    private fun buildCulinaryCraftTurn(
        state: ChefEngineState,
        memory: RelationshipMemory,
        parsed: ParsedUserUtterance,
        caption: String,
    ): ChefEngineStepResult {
        val turnId = "turn_${state.nextTurnNumber}"
        val topic = parsed.craftTopic ?: "seasoning"
        val note = selectSafeCraftNote(topic, memory.hardAllergens)
        val alreadySaved = memory.culinaryNotes.any { it.id == note.id }

        val craftBubbleRaw = buildString {
            append(note.summary)
            if (state.policy.preferCulinaryCraftDetail || state.policy.prioritizeConcreteSteps) {
                append(" Key moves: ${note.bullets.take(2).joinToString(" · ")}.")
            }
            if (!state.policy.suppressProactiveQuestions && "skill_level" !in memory.askedTopics && memory.userTurnCount <= 2) {
                append(" Want to save this card or test it on dinner tonight?")
            }
        }
        val nextTopics = if (!state.policy.suppressProactiveQuestions && "skill_level" !in memory.askedTopics) {
            memory.askedTopics + "skill_level"
        } else {
            memory.askedTopics
        }

        val bubble = A2UiComponentDef(
            id = "bubble",
            component = "ChefBubble",
            props = buildJsonObject {
                put("text", finalizeBubbleText(craftBubbleRaw, state.policy, memory.hardAllergens))
                if (caption.isNotEmpty()) put("learnedCaption", caption)
            },
        )
        val noteCard = culinaryNoteSingleComponent(id = "chef_note", noteId = note.id)
        val replies = quickRepliesComponent(
            id = "replies",
            options = listOf(
                QuickReplySpec("Crispy fish skin", "chat.reply", "How do I get crispy salmon skin without sticking?"),
                QuickReplySpec("Seasoning balance", "chat.reply", "How do I fix a flat or overly salty dish?"),
                QuickReplySpec("Cook dinner tonight", "chat.reply", "Show 2 quick 15-min ideas"),
            ),
            maxReplies = state.policy.maxQuickReplies,
        )

        val dataModel = buildJsonObject {
            put("note", buildJsonObject {
                put("noteId", note.id)
                put("title", note.title)
                put("category", note.category)
                put("summary", note.summary)
                put("bullets", buildJsonArray { note.bullets.forEach { add(JsonPrimitive(it)) } })
                put("saved", alreadySaved)
            })
            put("notes", buildJsonObject {
                put("savedById", buildJsonObject {
                    put(note.id, alreadySaved)
                })
            })
        }

        return buildTurnResult(
            state = state.copy(memory = memory.copy(askedTopics = nextTopics)),
            turnId = turnId,
            progressiveParts = listOf(bubble, noteCard, replies),
            dataModel = dataModel,
        )
    }

    private fun selectSafeCraftNote(topic: String, hardAllergens: Set<Allergen>): ChefNote = when (topic) {
        "emulsion" -> if (Allergen.DAIRY in hardAllergens || Allergen.GLUTEN in hardAllergens) {
            ChefNote(
                id = "note_dairy_free_emulsion",
                title = "Silky Olive Oil & Starchy Water Emulsion",
                category = "Technique",
                summary = "Emulsify extra-virgin olive oil and reduced starchy cooking water off heat so sauces gloss without dairy or clumping.",
                bullets = listOf(
                    "Simmer rice noodles or chickpeas in minimal water to concentrate starch.",
                    "Kill the heat and wait 20 seconds so the pan cools below 170°F (76°C).",
                    "Whisk 3 tbsp olive oil with 1/3 cup starchy water in small splashes until glossy.",
                    "Finish with cracked black pepper and lemon zest.",
                ),
            )
        } else {
            ChefNote(
                id = "note_cacio_emulsion",
                title = "Silky Cacio e Pepe Emulsion",
                category = "Technique",
                summary = "Cool the pan off heat to ~165°F (74°C) and whisk starchy pasta water with finely grated Pecorino so cheese melts instead of clumping.",
                bullets = listOf(
                    "Cook pasta in 30% less water so residual starch thickens the sauce naturally.",
                    "Pull the skillet off the burner for 20 seconds before adding grated Pecorino.",
                    "Splash 2 tbsp pasta water at a time while tossing vigorously for 45 seconds.",
                    "Grate cheese on a fine rasp so particles hydrate evenly.",
                ),
            )
        }

        "sourdough" -> if (Allergen.GLUTEN in hardAllergens) {
            ChefNote(
                id = "note_gf_fermentation",
                title = "Gluten-Free Crust & Hydration Ratio",
                category = "Baking Craft",
                summary = "Use 90–100% hydration with psyllium husk gel so gluten-free loaves trap steam and build an open, springy crumb.",
                bullets = listOf(
                    "Whisk 20g psyllium husk into warm water for 10 min before mixing dry grains.",
                    "Rest dough 30 min (autolyse) so rice, buckwheat, or sorghum hydrate fully.",
                    "Bake inside a preheated 475°F Dutch oven covered for 25 min, then uncovered 20 min.",
                ),
            )
        } else {
            ChefNote(
                id = "note_sourdough_hydration",
                title = "Sourdough Hydration & Fermentation Timing",
                category = "Baking Craft",
                summary = "Start at 72–75% hydration and track dough temperature (76–78°F) so bulk fermentation builds strength without over-proofing.",
                bullets = listOf(
                    "Autolyse flour and water 45 min before adding starter and 2% salt.",
                    "Perform 3–4 gentle coil folds spaced 30 min apart during the first 2 hours.",
                    "End bulk fermentation when dough rises 50–60% and domes cleanly at the bowl edge.",
                    "Cold retard at 38°F for 12–16 hours for blistered crust and clean scoring.",
                ),
            )
        }

        "sear" -> ChefNote(
            id = "note_crispy_skin_sear",
            title = "Crispy Fish Skin Without Sticking",
            category = "Heat Control",
            summary = "Pat skin bone-dry, start in a shimmering pan at 375°F, and press gently for the first 30 seconds until proteins release naturally.",
            bullets = listOf(
                "Score thick skin lightly and blot moisture right before salting.",
                "Heat stainless or cast-iron pan until oil shimmers before laying fish away from you.",
                "Press lightly with a fish spatula for 25–30 sec so skin stays flat against the metal.",
                "Cook 80% of the time skin-side down, then flip for 45–60 sec just to kiss the top.",
            ),
        )

        "hosting" -> {
            val dairyNote = if (Allergen.DAIRY in hardAllergens) "Use herb-infused olive oil instead of butter" else "Finish warm plates with lemon and flaky salt"
            ChefNote(
                id = "note_hosting_timing",
                title = "Stress-Free Hosting Timing Plan",
                category = "Hosting",
                summary = "Pair one make-ahead braised or roasted main with one 5-minute bright acid side so you spend dinner at the table, not the stove.",
                bullets = listOf(
                    "Prep all aromatics, dressings, and garnishes 3 hours before guests arrive.",
                    "Choose one room-temperature starter (citrus salad or marinated beans) to remove oven traffic.",
                    "$dairyNote right before plating for restaurant brightness.",
                ),
            )
        }

        "substitution" -> {
            val subSummary = if (Allergen.DAIRY in hardAllergens || Allergen.EGG in hardAllergens) {
                "Replace richness using olive oil, aquafaba, or pureed white beans plus citrus zest for clean body without dairy or eggs."
            } else {
                "Match texture and fat-acid function rather than flavor alone when swapping pantry ingredients mid-recipe."
            }
            ChefNote(
                id = "note_smart_substitutions",
                title = "Functional Kitchen Substitutions",
                category = "Ingredients",
                summary = subSummary,
                bullets = listOf(
                    "Swap missing citrus juice 1:1 with mild white wine vinegar or apple cider vinegar.",
                    "For creamy soup body without dairy, blend 1/2 cup white beans or potato into the broth.",
                    "For roasted umami without soy, sear mushrooms dark brown with tomato paste and garlic.",
                ),
            )
        }

        else -> ChefNote(
            id = "note_flavor_balance",
            title = "Salt, Fat, Acid & Heat Balance",
            category = "Flavor Craft",
            summary = "When a dish tastes flat even after salting, add 1/2 tsp fresh acid (lemon or vinegar) at the end before reaching for more salt.",
            bullets = listOf(
                "Season in layers: a pinch during sautéing and a final calibration taste off heat.",
                "Brighten heavy stews or sauces with lemon zest, vinegar, or crisp herbs at plating.",
                "If a dish leans slightly too salty, dilute with unsalted broth, starchy water, or a squeeze of lime.",
            ),
        )
    }

    private fun startCookPlanTurn(
        state: ChefEngineState,
        memory: RelationshipMemory,
        recipe: RecipeCandidate,
        caption: String,
        introPrefix: String = "",
    ): ChefEngineStepResult {
        val ownedKeys = memory.knownIngredients.filterNot { it.used }.map { it.name.lowercase() }
        val remainingMissing = recipe.missingStaples.filter { staple ->
            ownedKeys.none { owned -> owned in staple.lowercase() || staple.lowercase() in owned }
        }
        val activePlan = ActiveCookPlan(
            recipeId = recipe.recipeId,
            title = recipe.title,
            meta = "${recipe.prepMinutes} min • ~\$${recipe.costPerServingDollars}/serving",
            steps = recipe.steps.map { CookStep(id = it.id, label = it.label, detail = it.detail, done = false) },
            missingItems = remainingMissing,
        )
        val nextMemory = memory.copy(activeCookPlan = activePlan)
        val turnId = "turn_${state.nextTurnNumber}"
        val missingText = if (remainingMissing.isEmpty()) "you're set." else "you only need ${remainingMissing.size} staples."
        val bubble = A2UiComponentDef(
            id = "bubble",
            component = "ChefBubble",
            props = buildJsonObject {
                put(
                    "text",
                    finalizeBubbleText(
                        "${introPrefix}Let's do ${recipe.title} (${recipe.prepMinutes} min) — $missingText Check off steps right here as you cook.",
                        state.policy,
                        nextMemory.hardAllergens,
                    ),
                )
                if (caption.isNotEmpty()) put("learnedCaption", caption)
            },
        )
        val planCard = actionStepComponent(id = "step_plan", canRemove = false)
        val parts = mutableListOf(bubble, planCard)
        var nextOfferTurn = state.lastGraduationOfferTurn
        if (canOfferGraduation(state, nextMemory, KitchenModuleType.TONIGHT_PLAN)) {
            parts += graduationOfferComponent(
                id = "grad_plan",
                module = KitchenModuleType.TONIGHT_PLAN,
                title = "Keep Tonight's Plan on My Kitchen?",
                reason = "Keep your cooking steps handy on your home surface without scrolling back.",
            )
            nextOfferTurn = nextMemory.userTurnCount
        }
        val extra = if (KitchenModuleType.TONIGHT_PLAN in nextMemory.graduatedModules) {
            listOf(encodeUpdateMyKitchenData(nextMemory))
        } else emptyList()

        val turnRes = buildTurnResult(
            state = state.copy(
                memory = nextMemory,
                latestPlanTurnSurfaceId = turnId,
                lastGraduationOfferTurn = nextOfferTurn,
            ),
            turnId = turnId,
            progressiveParts = parts,
            dataModel = buildDataModelForMemory(nextMemory),
        )
        return turnRes.copy(frames = extra + turnRes.frames)
    }

    private fun absorbExplicitFacts(
        memory: RelationshipMemory,
        parsed: ParsedUserUtterance,
    ): Pair<RelationshipMemory, List<LearnedFact>> {
        var next = memory
        val addedFacts = mutableListOf<LearnedFact>()
        val topics = memory.askedTopics.toMutableSet()

        if (parsed.householdNote != null && parsed.householdNote != next.householdNote) {
            val fact = LearnedFact(
                id = "fact_household",
                category = "Household",
                summary = parsed.householdNote,
                clearsHousehold = true,
            )
            next = next.copy(
                householdNote = parsed.householdNote,
                learnedFacts = upsertFact(next.learnedFacts, fact),
            )
            addedFacts += fact
            topics += "household"
        }

        if (parsed.declaresNoAllergies) {
            topics += "allergens"
        }

        if (parsed.allergens.isNotEmpty()) {
            topics += "allergens"
            val freshAllergens = parsed.allergens - next.hardAllergens
            if (freshAllergens.isNotEmpty()) {
                var facts = next.learnedFacts
                for (allergen in freshAllergens) {
                    val f = LearnedFact(
                        id = "fact_allergen_${allergen.name.lowercase()}",
                        category = "Safety",
                        summary = "${allergen.label}-free (always filtered)",
                        allergen = allergen,
                    )
                    facts = upsertFact(facts, f)
                    addedFacts += f
                }
                next = next.copy(
                    hardAllergens = next.hardAllergens + freshAllergens,
                    learnedFacts = facts,
                )
            }
        }

        if (parsed.focusStyle != null && parsed.focusStyle != next.focusStyle) {
            val fact = LearnedFact(
                id = "fact_focus",
                category = "Priority",
                summary = parsed.focusStyle,
                clearsFocus = true,
            )
            next = next.copy(
                focusStyle = parsed.focusStyle,
                learnedFacts = upsertFact(next.learnedFacts, fact),
            )
            addedFacts += fact
        }

        if (parsed.cookingBias != null) {
            topics += "cooking_rhythm"
            val summary = when (parsed.cookingBias) {
                "cook" -> "Mostly cooks at home"
                "out" -> "Often grabs food & eats out"
                else -> "Balanced mix of cooking & dining out"
            }
            val fact = LearnedFact("fact_rhythm", "Rhythm", summary)
            if (next.learnedFacts.none { it.id == fact.id && it.summary == fact.summary }) {
                next = next.copy(learnedFacts = upsertFact(next.learnedFacts, fact))
                addedFacts += fact
            }
        }

        if (parsed.ingredients.isNotEmpty()) {
            topics += "pantry"
            var pantry = next.knownIngredients
            var facts = next.learnedFacts
            for (ing in parsed.ingredients) {
                val id = "ing_${ing.key}"
                if (pantry.none { it.id == id && !it.used }) {
                    pantry = (pantry.filterNot { it.id == id } + KitchenPantryItem(id = id, name = ing.displayName, note = "Mentioned today", used = false))
                    val f = LearnedFact(
                        id = "fact_ing_${ing.key}",
                        category = "On Hand",
                        summary = "Has ${ing.displayName}",
                        ingredientKey = ing.key,
                    )
                    facts = upsertFact(facts, f)
                    addedFacts += f
                }
            }
            next = next.copy(knownIngredients = pantry, learnedFacts = facts)
        }

        if (parsed.explicitGroceryItems.isNotEmpty()) {
            val merged = mergeGroceryItems(next.groceryList, parsed.explicitGroceryItems, note = "Added by you")
            next = next.copy(groceryList = merged)
        }

        if (parsed.budgetCapDollars != null && parsed.budgetCapDollars != next.weeklyBudgetDollars) {
            topics += "budget"
            val fact = LearnedFact(
                id = "fact_budget_cap",
                category = "Budget",
                summary = "Weekly food target \$${parsed.budgetCapDollars}",
                clearsBudget = true,
            )
            next = next.copy(
                weeklyBudgetDollars = parsed.budgetCapDollars,
                learnedFacts = upsertFact(next.learnedFacts, fact),
            )
            addedFacts += fact
        }

        if (parsed.spentEntries.isNotEmpty()) {
            topics += "budget"
            var entries = next.spendEntries
            var facts = next.learnedFacts
            for (sp in parsed.spentEntries) {
                val entryId = "sp_${entries.size + 1}"
                entries = entries + SpendEntry(id = entryId, label = sp.label, dollars = sp.dollars)
                val f = LearnedFact(
                    id = "fact_$entryId",
                    category = "Spend",
                    summary = "Spent \$${sp.dollars} (${sp.label})",
                )
                facts = upsertFact(facts, f)
                addedFacts += f
            }
            next = next.copy(spendEntries = entries, learnedFacts = facts)
        }

        if (parsed.diningPerPersonCap != null) {
            topics += "dining_vibe"
            val fact = LearnedFact(
                id = "fact_dining_cap",
                category = "Dining",
                summary = "Spots under \$${parsed.diningPerPersonCap}/pp",
            )
            next = next.copy(
                diningPriceCapDollars = parsed.diningPerPersonCap,
                learnedFacts = upsertFact(next.learnedFacts, fact),
            )
            addedFacts += fact
        }

        return next.copy(askedTopics = topics) to addedFacts
    }

    private fun canOfferGraduation(
        state: ChefEngineState,
        memory: RelationshipMemory,
        module: KitchenModuleType,
    ): Boolean {
        if (memory.userTurnCount <= 1) return false
        if (module in memory.graduatedModules) return false
        if (module in memory.declinedOffers) return false
        if (state.policy.suppressUnsolicitedGraduations || state.policy.explicitPermissionOnly) return false
        val cooldown = state.policy.graduationCooldownTurns
        if (cooldown > 0 && (memory.userTurnCount - state.lastGraduationOfferTurn) < cooldown) return false
        return true
    }

    private fun finalizeBubbleText(
        raw: String,
        policy: AgentBehaviorPolicy,
        hardAllergens: Set<Allergen>,
    ): String {
        var text = raw.trim()
        if (policy.strictAllergenAudit && hardAllergens.isNotEmpty() && !text.startsWith("Safety audit")) {
            val safeBadges = hardAllergens.joinToString(", ") { "${it.label.lowercase()}-free" }
            text = "Safety audit ($safeBadges): $text"
        }
        val questionCount = text.count { it == '?' }
        if (policy.suppressProactiveQuestions && questionCount >= 1) {
            val lastSentenceBreak = maxOf(
                text.lastIndexOf(". "),
                text.lastIndexOf("! "),
                text.lastIndexOf("— "),
            )
            if (lastSentenceBreak > 0 && text.endsWith("?")) {
                text = text.substring(0, lastSentenceBreak + 1).trim()
            } else if (text.endsWith("?")) {
                text = text.dropLast(1) + "."
            }
        }
        // Hard invariant: <= 1 question mark per ChefBubble
        var remainingQuestions = 0
        val sb = StringBuilder(text.length)
        for (ch in text) {
            if (ch == '?') {
                remainingQuestions++
                sb.append(if (remainingQuestions == 1) '?' else '.')
            } else {
                sb.append(ch)
            }
        }
        return sb.toString()
    }

    private fun safeFilterSubtitle(hardAllergens: Set<Allergen>, defaultSubtitle: String): String {
        if (hardAllergens.isEmpty()) return defaultSubtitle
        return "Safe: ${hardAllergens.joinToString(", ") { "${it.label.lowercase()}-free" }}"
    }

    private fun guardWireSafety(
        previousState: ChefEngineState,
        candidate: ChefEngineStepResult,
    ): ChefEngineStepResult {
        val hardAllergens = candidate.nextState.memory.hardAllergens
        if (hardAllergens.isEmpty() || candidate.frames.isEmpty()) return candidate

        val audit = AllergenFirewall.inspectWireFrames(candidate.frames, hardAllergens)
        if (audit.safe) return candidate

        val turnId = "turn_${previousState.nextTurnNumber}"
        val safeLabels = hardAllergens.joinToString(", ") { "${it.label.lowercase()}-free" }
        val safeBubble = A2UiComponentDef(
            id = "bubble",
            component = "ChefBubble",
            props = buildJsonObject {
                put(
                    "text",
                    "Safety filter kept your $safeLabels guard active and blocked an unsafe suggestion. Tap below for verified allergen-safe recipes or spots.",
                )
            },
        )
        val replies = quickRepliesComponent(
            id = "replies",
            options = listOf(
                QuickReplySpec("Safe 15m dinner ideas", "chat.reply", "Show 2 quick 15-min ideas"),
                QuickReplySpec("Safe spots out", "chat.reply", "Casual spots under \$25/pp"),
            ),
            maxReplies = candidate.nextState.policy.maxQuickReplies,
        )
        return buildTurnResult(
            state = previousState.copy(
                memory = candidate.nextState.memory,
                policy = candidate.nextState.policy,
            ),
            turnId = turnId,
            progressiveParts = listOf(safeBubble, replies),
            dataModel = JsonObject(emptyMap()),
        )
    }

    private fun buildTurnResult(
        state: ChefEngineState,
        turnId: String,
        progressiveParts: List<A2UiComponentDef>,
        dataModel: JsonObject,
    ): ChefEngineStepResult {
        val firstPart = progressiveParts.first()
        val initialRoot = A2UiComponentDef(id = "root", component = "ColumnShell", children = listOf(firstPart.id))
        val frames = mutableListOf<String>()
        frames += encodeCreateTurnSurface(
            surfaceId = turnId,
            components = listOf(initialRoot, firstPart),
            dataModel = if (progressiveParts.size == 1) dataModel else null,
        )

        val accumulated = mutableListOf(firstPart)
        for (index in 1 until progressiveParts.size) {
            val part = progressiveParts[index]
            accumulated += part
            val root = A2UiComponentDef(
                id = "root",
                component = "ColumnShell",
                children = accumulated.map { it.id },
            )
            frames += encodeUpdateComponents(turnId, listOf(root, part))
        }

        if (progressiveParts.size > 1 && dataModel.isNotEmpty()) {
            frames += A2UiWireCodec.encodeServerEnvelope(
                A2UiServerEnvelope.UpdateDataModel(surfaceId = turnId, path = "/", value = dataModel),
            )
        }

        val finalRoot = A2UiComponentDef(
            id = "root",
            component = "ColumnShell",
            children = accumulated.map { it.id },
        )
        val storedComponents = listOf(finalRoot) + accumulated
        val nextState = state.copy(
            nextTurnNumber = state.nextTurnNumber + 1,
            createdTurnSurfaces = state.createdTurnSurfaces + turnId,
            turnComponents = state.turnComponents + (turnId to storedComponents),
        )
        return ChefEngineStepResult(nextState = nextState, frames = frames)
    }

    private fun encodeCreateMyKitchen(memory: RelationshipMemory): String {
        val (components, dataModel) = buildMyKitchenTreeAndData(memory)
        return A2UiWireCodec.encodeServerEnvelope(
            A2UiServerEnvelope.CreateSurface(
                surfaceId = MY_KITCHEN_SURFACE_ID,
                catalogId = POCKET_CHEF_CATALOG_ID,
                sendDataModel = true,
                components = components,
                dataModel = dataModel,
            ),
        )
    }

    private fun encodeUpdateMyKitchenFrames(memory: RelationshipMemory): List<String> {
        val (components, _) = buildMyKitchenTreeAndData(memory)
        return listOf(
            encodeUpdateMyKitchenData(memory),
            A2UiWireCodec.encodeServerEnvelope(
                A2UiServerEnvelope.UpdateComponents(
                    surfaceId = MY_KITCHEN_SURFACE_ID,
                    components = components,
                ),
            ),
        )
    }

    private fun encodeUpdateMyKitchenData(memory: RelationshipMemory): String =
        A2UiWireCodec.encodeServerEnvelope(
            A2UiServerEnvelope.UpdateDataModel(
                surfaceId = MY_KITCHEN_SURFACE_ID,
                path = "/",
                value = buildDataModelForMemory(memory),
            ),
        )

    private fun buildMyKitchenTreeAndData(memory: RelationshipMemory): Pair<List<A2UiComponentDef>, JsonObject> {
        val childrenDefs = mutableListOf<A2UiComponentDef>()
        if (memory.graduatedModules.isEmpty()) {
            childrenDefs += A2UiComponentDef(
                id = "empty_kitchen",
                component = "EmptyKitchenCard",
                props = buildJsonObject {
                    put("title", "Your kitchen starts quiet")
                    put(
                        "body",
                        "Nothing gets pinned here until we discover what actually helps you. Ask Chef about dinner, cooking technique, or dining picks, and choose card by card what stays.",
                    )
                },
            )
        } else {
            for (module in memory.graduatedModules) {
                when (module) {
                    KitchenModuleType.TONIGHT_PLAN -> {
                        if (memory.activeCookPlan != null) {
                            childrenDefs += actionStepComponent(id = "mk_plan", canRemove = true)
                        }
                    }
                    KitchenModuleType.GROCERIES -> childrenDefs += groceryListComponent(id = "mk_groceries", canRemove = true)
                    KitchenModuleType.PANTRY -> childrenDefs += pantryNoteComponent(id = "mk_pantry", canRemove = true)
                    KitchenModuleType.SPEND_PULSE -> childrenDefs += spendPulseComponent(id = "mk_spend", canRemove = true)
                    KitchenModuleType.DINING_SPOTS -> childrenDefs += diningSpotsComponent(id = "mk_spots")
                    KitchenModuleType.CHEF_NOTES -> childrenDefs += culinaryNoteCollectionComponent(id = "mk_chef_notes")
                }
            }
            if (childrenDefs.isEmpty()) {
                childrenDefs += A2UiComponentDef(
                    id = "empty_kitchen",
                    component = "EmptyKitchenCard",
                    props = buildJsonObject {
                        put("title", "Waiting for fresh steps")
                        put("body", "Ask Chef for tonight's plan or save a note anytime to populate your saved cards.")
                    },
                )
            }
        }
        val root = A2UiComponentDef(id = "root", component = "ColumnShell", children = childrenDefs.map { it.id })
        return (listOf(root) + childrenDefs) to buildDataModelForMemory(memory)
    }

    private fun buildDataModelForMemory(memory: RelationshipMemory): JsonObject = buildJsonObject {
        memory.activeCookPlan?.let { plan ->
            put("plan", activeCookPlanToJson(plan))
        }
        put("groceries", buildJsonObject {
            put("items", groceriesToJson(memory.groceryList))
        })
        put("pantry", buildJsonObject {
            put("items", pantryToJson(memory.knownIngredients))
        })
        put("spend", buildJsonObject {
            put("spentDollars", memory.totalSpentDollars)
            if (memory.weeklyBudgetDollars != null) {
                put("targetDollars", memory.weeklyBudgetDollars)
            }
            put("entries", spendEntriesToJson(memory.spendEntries))
            put("guidance", buildSpendGuidance(memory))
            put("actionLabel", if (memory.weeklyBudgetDollars != null && memory.totalSpentDollars * 2 >= memory.weeklyBudgetDollars) "Plan an \$8 home dinner" else "")
        })
        put("dining", buildJsonObject {
            put("spots", savedSpotsToJson(memory.savedSpots))
        })
        put("notes", buildJsonObject {
            put("items", chefNotesToJson(memory.culinaryNotes))
            put("savedById", buildJsonObject {
                memory.culinaryNotes.forEach { note -> put(note.id, true) }
            })
        })
        put("graduate", buildJsonObject {
            for (module in KitchenModuleType.entries) {
                put(module.id, buildJsonObject {
                    put("accepted", module in memory.graduatedModules)
                })
            }
        })
    }

    private fun buildSpendGuidance(memory: RelationshipMemory): String {
        val target = memory.weeklyBudgetDollars
        val spent = memory.totalSpentDollars
        return when {
            target != null && spent > target ->
                "You've spent \$$spent against your \$$target target — a couple quick \$8 home meals gets you back on track."
            target != null && spent > 0 -> {
                val left = target - spent
                "Spent \$$spent so far — \$$left left for the week out of \$$target."
            }
            target != null -> "Tracking against your \$$target weekly food target. Mention any spend anytime to log it."
            spent > 0 -> "Logged \$$spent so far this week. Tell me a weekly target if you want runway guidance too."
            else -> "Ready to track real food spend whenever you log an expense."
        }
    }

    private fun rankRecipes(memory: RelationshipMemory): List<RecipeCandidate> {
        val safe = AllergenFirewall.filterSafeRecipes(CulinaryCatalog.recipes, memory.hardAllergens)
        val haveKeys = memory.knownIngredients.filterNot { it.used }.map { it.id.removePrefix("ing_") }.toSet()
        return safe.sortedByDescending { recipe ->
            val ingMatches = recipe.matchTags.count { it in haveKeys } * 10
            val kidBoost = if (memory.householdNote?.contains("kids", ignoreCase = true) == true && recipe.kidFriendly) 3 else 0
            val quickBoost = if (recipe.prepMinutes <= 15) 2 else 0
            ingMatches + kidBoost + quickBoost
        }
    }

    private fun rankVenues(memory: RelationshipMemory): List<DiningVenue> {
        val safe = AllergenFirewall.filterSafeVenues(
            venues = CulinaryCatalog.venues,
            hardAllergens = memory.hardAllergens,
            vetoedVenueIds = memory.vetoedVenueIds,
        )
        val filteredByPrice = if (memory.diningPriceCapDollars != null) {
            safe.filter { it.avgPerPersonDollars <= memory.diningPriceCapDollars }
        } else safe
        val pool = if (filteredByPrice.isNotEmpty()) filteredByPrice else safe
        return pool.sortedWith(
            compareByDescending<DiningVenue> { if (memory.preferQuietSpots && it.isQuiet) 1 else 0 }
                .thenBy { it.avgPerPersonDollars },
        )
    }

    private fun mergeGroceryItems(
        existing: List<KitchenGroceryItem>,
        newItems: List<String>,
        note: String,
    ): List<KitchenGroceryItem> {
        val out = existing.toMutableList()
        for (rawName in newItems) {
            val clean = rawName.trim()
            if (clean.isEmpty()) continue
            if (out.none { it.name.equals(clean, ignoreCase = true) }) {
                out += KitchenGroceryItem(
                    id = "gr_${out.size + 1}_${clean.lowercase().replace(Regex("[^a-z0-9]"), "")}",
                    name = clean,
                    note = note,
                    checked = false,
                )
            }
        }
        return out
    }

    private fun upsertFact(list: List<LearnedFact>, newFact: LearnedFact): List<LearnedFact> =
        list.filterNot { it.id == newFact.id } + newFact

    private fun encodeCreateTurnSurface(
        surfaceId: String,
        components: List<A2UiComponentDef>,
        dataModel: JsonObject?,
    ): String = A2UiWireCodec.encodeServerEnvelope(
        A2UiServerEnvelope.CreateSurface(
            surfaceId = surfaceId,
            catalogId = POCKET_CHEF_CATALOG_ID,
            sendDataModel = true,
            components = components,
            dataModel = dataModel,
        ),
    )

    private fun encodeUpdateComponents(surfaceId: String, components: List<A2UiComponentDef>): String =
        A2UiWireCodec.encodeServerEnvelope(
            A2UiServerEnvelope.UpdateComponents(surfaceId = surfaceId, components = components),
        )

    private data class QuickReplySpec(val label: String, val action: String, val payload: String)

    private fun quickRepliesComponent(
        id: String,
        options: List<QuickReplySpec>,
        maxReplies: Int = 5,
    ): A2UiComponentDef = A2UiComponentDef(
        id = id,
        component = "QuickReplies",
        props = buildJsonObject {
            put("options", buildJsonArray {
                options.take(maxReplies.coerceIn(1, 5)).forEach { opt ->
                    add(buildJsonObject {
                        put("label", opt.label)
                        put("action", opt.action)
                        put("payload", opt.payload)
                    })
                }
            })
        },
    )

    private fun choiceDeckComponent(
        id: String,
        title: String,
        subtitle: String,
        mode: String,
        vetoEnabled: Boolean,
    ): A2UiComponentDef = A2UiComponentDef(
        id = id,
        component = "ChoiceDeckCard",
        props = buildJsonObject {
            put("title", title)
            put("subtitle", subtitle)
            put("mode", mode)
            put("vetoEnabled", vetoEnabled)
            put("items", buildJsonObject { put("@path", "/choices/items") })
        },
    )

    private fun actionStepComponent(id: String, canRemove: Boolean): A2UiComponentDef =
        A2UiComponentDef(
            id = id,
            component = "ActionStepCard",
            props = buildJsonObject {
                put("title", buildJsonObject { put("@path", "/plan/title") })
                put("meta", buildJsonObject { put("@path", "/plan/meta") })
                put("steps", buildJsonObject { put("@path", "/plan/steps") })
                put("missingActionLabel", buildJsonObject { put("@path", "/plan/missingActionLabel") })
                put("canRemove", canRemove)
                put("moduleId", KitchenModuleType.TONIGHT_PLAN.id)
            },
        )

    private fun groceryListComponent(id: String, canRemove: Boolean): A2UiComponentDef =
        A2UiComponentDef(
            id = id,
            component = "GroceryListCard",
            props = buildJsonObject {
                put("title", "Grocery List")
                put("items", buildJsonObject { put("@path", "/groceries/items") })
                put("canRemove", canRemove)
                put("moduleId", KitchenModuleType.GROCERIES.id)
            },
        )

    private fun spendPulseComponent(id: String, canRemove: Boolean): A2UiComponentDef =
        A2UiComponentDef(
            id = id,
            component = "SpendPulseCard",
            props = buildJsonObject {
                put("title", "Weekly Spend")
                put("spent", buildJsonObject { put("@path", "/spend/spentDollars") })
                put("target", buildJsonObject { put("@path", "/spend/targetDollars") })
                put("entries", buildJsonObject { put("@path", "/spend/entries") })
                put("guidance", buildJsonObject { put("@path", "/spend/guidance") })
                put("actionLabel", buildJsonObject { put("@path", "/spend/actionLabel") })
                put("actionName", "cook.quickBudgetMeal")
                put("canRemove", canRemove)
                put("moduleId", KitchenModuleType.SPEND_PULSE.id)
            },
        )

    private fun pantryNoteComponent(id: String, canRemove: Boolean): A2UiComponentDef =
        A2UiComponentDef(
            id = id,
            component = "PantryNoteCard",
            props = buildJsonObject {
                put("title", "On Hand")
                put("items", buildJsonObject { put("@path", "/pantry/items") })
                put("canRemove", canRemove)
                put("moduleId", KitchenModuleType.PANTRY.id)
            },
        )

    private fun diningSpotsComponent(id: String): A2UiComponentDef =
        A2UiComponentDef(
            id = id,
            component = "DiningSpotsCard",
            props = buildJsonObject {
                put("title", "Saved Spots")
                put("spots", buildJsonObject { put("@path", "/dining/spots") })
                put("canRemove", true)
                put("moduleId", KitchenModuleType.DINING_SPOTS.id)
            },
        )

    private fun culinaryNoteSingleComponent(id: String, noteId: String): A2UiComponentDef =
        A2UiComponentDef(
            id = id,
            component = "CulinaryNoteCard",
            props = buildJsonObject {
                put("mode", "single")
                put("noteId", noteId)
                put("title", buildJsonObject { put("@path", "/note/title") })
                put("category", buildJsonObject { put("@path", "/note/category") })
                put("summary", buildJsonObject { put("@path", "/note/summary") })
                put("bullets", buildJsonObject { put("@path", "/note/bullets") })
                put("saved", buildJsonObject { put("@path", "/note/saved") })
                put("saveActionLabel", "Save to Chef's Notes")
                put("canRemove", false)
                put("moduleId", KitchenModuleType.CHEF_NOTES.id)
            },
        )

    private fun culinaryNoteCollectionComponent(id: String): A2UiComponentDef =
        A2UiComponentDef(
            id = id,
            component = "CulinaryNoteCard",
            props = buildJsonObject {
                put("mode", "collection")
                put("title", "Chef's Notes")
                put("notes", buildJsonObject { put("@path", "/notes/items") })
                put("canRemove", true)
                put("moduleId", KitchenModuleType.CHEF_NOTES.id)
            },
        )

    private fun graduationOfferComponent(
        id: String,
        module: KitchenModuleType,
        title: String,
        reason: String,
    ): A2UiComponentDef = A2UiComponentDef(
        id = id,
        component = "GraduationOfferCard",
        props = buildJsonObject {
            put("moduleId", module.id)
            put("title", title)
            put("reason", reason)
            put("accepted", buildJsonObject { put("@path", "/graduate/${module.id}/accepted") })
        },
    )

    private fun activeCookPlanToJson(plan: ActiveCookPlan): JsonObject = buildJsonObject {
        put("title", plan.title)
        put("meta", plan.meta)
        put("steps", cookStepsToJson(plan.steps))
        put(
            "missingActionLabel",
            if (plan.missingItems.isNotEmpty()) "Add ${plan.missingItems.size} missing items to list" else "",
        )
    }

    private fun cookStepsToJson(steps: List<CookStep>): JsonArray = buildJsonArray {
        steps.forEach { s ->
            add(buildJsonObject {
                put("id", s.id)
                put("label", s.label)
                put("detail", s.detail)
                put("done", s.done)
            })
        }
    }

    private fun groceriesToJson(items: List<KitchenGroceryItem>): JsonArray = buildJsonArray {
        items.forEach { item ->
            add(buildJsonObject {
                put("id", item.id)
                put("name", item.name)
                put("note", item.note)
                put("checked", item.checked)
            })
        }
    }

    private fun pantryToJson(items: List<KitchenPantryItem>): JsonArray = buildJsonArray {
        items.forEach { item ->
            add(buildJsonObject {
                put("id", item.id)
                put("name", item.name)
                put("note", item.note)
                put("used", item.used)
            })
        }
    }

    private fun spendEntriesToJson(entries: List<SpendEntry>): JsonArray = buildJsonArray {
        entries.forEach { sp ->
            add(buildJsonObject {
                put("id", sp.id)
                put("label", sp.label)
                put("dollars", sp.dollars)
            })
        }
    }

    private fun savedSpotsToJson(spots: List<SavedSpot>): JsonArray = buildJsonArray {
        spots.forEach { sp ->
            add(buildJsonObject {
                put("venueId", sp.venueId)
                put("name", sp.name)
                put("detail", sp.detail)
                put("perPersonDollars", sp.perPersonDollars)
            })
        }
    }

    private fun chefNotesToJson(notes: List<ChefNote>): JsonArray = buildJsonArray {
        notes.forEach { note ->
            add(buildJsonObject {
                put("id", note.id)
                put("noteId", note.id)
                put("title", note.title)
                put("category", note.category)
                put("summary", note.summary)
                put("bullets", buildJsonArray { note.bullets.forEach { add(JsonPrimitive(it)) } })
            })
        }
    }

    private fun recipesToChoiceJson(recipes: List<RecipeCandidate>): JsonArray = buildJsonArray {
        recipes.forEach { rec ->
            add(buildJsonObject {
                put("id", rec.recipeId)
                put("title", rec.title)
                val staplesSummary = if (rec.missingStaples.isEmpty()) "All set"
                else "Needs ${rec.missingStaples.take(2).joinToString(", ")}"
                put("detail", "${rec.prepMinutes} min • ~\$${rec.costPerServingDollars}/serv • $staplesSummary")
                put("tag", if (rec.kidFriendly) "Quick & easy" else "${rec.prepMinutes}m")
                put("actionLabel", "Cook this")
            })
        }
    }

    private fun venuesToChoiceJson(venues: List<DiningVenue>): JsonArray = buildJsonArray {
        venues.forEach { v ->
            add(buildJsonObject {
                put("id", v.venueId)
                put("title", v.name)
                put("detail", "${v.cuisine} • ${v.neighborhood} • ${v.vibeLabel}")
                put("tag", "\$${v.avgPerPersonDollars}/pp")
                put("actionLabel", "Go here")
            })
        }
    }
}
