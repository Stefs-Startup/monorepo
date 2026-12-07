package com.pocketchef.demo.domain.engine

import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiComponentDef
import com.pocketchef.demo.domain.a2ui.A2UiServerEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiWireCodec
import com.pocketchef.demo.domain.a2ui.LATEST_TURN_SURFACE
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
import com.pocketchef.demo.domain.a2ui.POCKET_CHEF_CATALOG_ID
import com.pocketchef.demo.domain.a2ui.StoryPlaybackTurn
import com.pocketchef.demo.domain.data.CulinaryCatalog
import com.pocketchef.demo.domain.model.ActiveCookPlan
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.CookStep
import com.pocketchef.demo.domain.model.DiningVenue
import com.pocketchef.demo.domain.model.KitchenGroceryItem
import com.pocketchef.demo.domain.model.KitchenModuleType
import com.pocketchef.demo.domain.model.KitchenPantryItem
import com.pocketchef.demo.domain.model.LearnedFact
import com.pocketchef.demo.domain.model.RecipeCandidate
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.SavedSpot
import com.pocketchef.demo.domain.model.SpeedDateStage
import com.pocketchef.demo.domain.model.SpendEntry
import com.pocketchef.demo.domain.model.VetoReason
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

data class ChefEngineState(
    val memory: RelationshipMemory = RelationshipMemory.empty(),
    val nextTurnNumber: Int = 1,
    val createdTurnSurfaces: List<String> = emptyList(),
    val turnComponents: Map<String, List<A2UiComponentDef>> = emptyMap(),
    val latestPlanTurnSurfaceId: String? = null,
    val latestGroceryTurnSurfaceId: String? = null,
    val latestPantryTurnSurfaceId: String? = null,
)

data class ChefEngineStepResult(
    val nextState: ChefEngineState,
    val frames: List<String>,
)

object LocalChefAgentEngine {

    fun startSession(): ChefEngineStepResult {
        val state = ChefEngineState()
        val frames = mutableListOf<String>()

        // Frame 1: quiet blank My Kitchen surface
        frames += encodeCreateMyKitchen(state.memory)

        // Frames 2..4: progressive Day 1 conversation greeting + quick replies
        val turnId = "turn_1"
        val bubble = A2UiComponentDef(
            id = "bubble",
            component = "ChefBubble",
            props = buildJsonObject {
                put(
                    "text",
                    "Hey — I'm your Pocket Chef. I don't know anything about your kitchen yet, so I won't guess or dump a preset dashboard on you. What would help most right now?",
                )
            },
        )
        val replies = quickRepliesComponent(
            id = "replies",
            options = listOf(
                QuickReplySpec("60-sec Speed Date", "speed_date.start", "start"),
                QuickReplySpec("Help with dinner tonight", "chat.reply", "Help with dinner tonight"),
                QuickReplySpec("Quick grocery run", "chat.reply", "Build a quick grocery run"),
                QuickReplySpec("Pick a spot to eat out", "chat.reply", "Pick a spot to eat out"),
                QuickReplySpec("Track what I spend", "chat.reply", "Track what I spend"),
            ),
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

    fun resetToDayOne(state: ChefEngineState): ChefEngineStepResult {
        val deleteFrames = buildList {
            state.createdTurnSurfaces.forEach { turnId ->
                add(A2UiWireCodec.encodeServerEnvelope(A2UiServerEnvelope.DeleteSurface(turnId)))
            }
            add(A2UiWireCodec.encodeServerEnvelope(A2UiServerEnvelope.DeleteSurface(MY_KITCHEN_SURFACE_ID)))
        }
        val fresh = startSession()
        return ChefEngineStepResult(
            nextState = fresh.nextState,
            frames = deleteFrames + fresh.frames,
        )
    }

    fun startSpeedDate(state: ChefEngineState): ChefEngineStepResult {
        val memory = state.memory.copy(speedDateStage = SpeedDateStage.BEAT_1_RHYTHM)
        val turnId = "turn_${state.nextTurnNumber}"
        val bubble = A2UiComponentDef(
            id = "bubble",
            component = "ChefBubble",
            props = buildJsonObject {
                put(
                    "text",
                    "Let's do a quick 60-second speed date so I learn how food actually fits in your week. First — do you mostly cook at home, eat out/takeout, or bounce between both?",
                )
            },
        )
        val replies = quickRepliesComponent(
            id = "replies",
            options = listOf(
                QuickReplySpec("Cooking for family & kids most nights", "chat.reply", "Cooking for family & kids most nights"),
                QuickReplySpec("Mostly eating out / takeout", "chat.reply", "Mostly eating out and grabbing food with friends"),
                QuickReplySpec("Roughly 50/50 mix", "chat.reply", "Roughly a 50/50 mix of cooking and eating out"),
            ),
        )
        return buildTurnResult(
            state = state.copy(memory = memory),
            turnId = turnId,
            progressiveParts = listOf(bubble, replies),
            dataModel = JsonObject(emptyMap()),
        )
    }

    fun handleUserMessage(state: ChefEngineState, rawText: String): ChefEngineStepResult {
        val parsed = ChefNaturalLanguageParser.parse(rawText)
        if (parsed.intent == ParsedIntentKind.START_SPEED_DATE && state.memory.speedDateStage == SpeedDateStage.INACTIVE) {
            return startSpeedDate(state)
        }

        val (afterFacts, newlyLearned) = absorbExplicitFacts(state.memory, parsed)
        val caption = if (newlyLearned.isNotEmpty()) {
            "Remembered: ${newlyLearned.joinToString(" • ") { it.summary }}"
        } else {
            ""
        }

        if (afterFacts.speedDateStage != SpeedDateStage.INACTIVE && afterFacts.speedDateStage != SpeedDateStage.COMPLETE) {
            return advanceSpeedDate(state, afterFacts, parsed, caption)
        }

        return respondToConversation(state, afterFacts, parsed, caption)
    }

    fun handleAction(state: ChefEngineState, envelope: A2UiClientActionEnvelope): ChefEngineStepResult {
        val action = envelope.action
        val targetSurfaceId = if (action.surfaceId == LATEST_TURN_SURFACE) {
            state.createdTurnSurfaces.lastOrNull() ?: action.surfaceId
        } else {
            action.surfaceId
        }
        val context = action.context
        return when (action.name) {
            "speed_date.start" -> startSpeedDate(state)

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

            "recipe.start" -> {
                val recipeId = context["recipeId"]?.jsonPrimitive?.contentOrNull
                val recipe = CulinaryCatalog.recipes.firstOrNull { it.recipeId == recipeId }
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
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put(
                            "text",
                            if (merged.isEmpty()) "You already have everything you need for this dish."
                            else "Added ${toAdd.size.coerceAtLeast(1)} missing staples to your list so shopping stays quick.",
                        )
                    },
                )
                val groceryCard = groceryListComponent(id = "groceries_card", canRemove = false)
                val components = mutableListOf(bubble, groceryCard)
                if (KitchenModuleType.GROCERIES !in nextMemory.graduatedModules &&
                    KitchenModuleType.GROCERIES !in nextMemory.declinedOffers
                ) {
                    components += graduationOfferComponent(
                        id = "grad_groceries",
                        module = KitchenModuleType.GROCERIES,
                        title = "Keep Grocery List on My Kitchen?",
                        reason = "Check things off in the aisle anytime without scrolling back through chat.",
                    )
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
                    state = state.copy(memory = nextMemory, latestGroceryTurnSurfaceId = turnId),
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
                        put("text", "Here are a few quick, allergen-safe options you can actually pull off tonight.")
                    },
                )
                val deck = choiceDeckComponent(
                    id = "choice_deck",
                    title = "Pick Tonight's Action",
                    subtitle = if (state.memory.hardAllergens.isEmpty()) "Tap one to get cooking steps"
                    else "Filtered safely without ${state.memory.hardAllergens.joinToString { it.label.lowercase() }}",
                    mode = "RECIPE",
                    vetoEnabled = false,
                )
                val dataModel = buildJsonObject {
                    put("choices", buildJsonObject {
                        put("items", recipesToChoiceJson(safe.take(3)))
                    })
                }
                buildTurnResult(
                    state = state.copy(memory = state.memory),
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
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put("text", "Great call — ${venue.name} (~\$${venue.avgPerPersonDollars}/person, ${venue.vibeLabel}). Want me to log it toward your week or save it for next time?")
                    },
                )
                val replies = quickRepliesComponent(
                    id = "replies",
                    options = listOf(
                        QuickReplySpec("Log \$${venue.avgPerPersonDollars} spend", "chat.reply", "Spent \$${venue.avgPerPersonDollars} at ${venue.name}"),
                        QuickReplySpec("Show other options", "chat.reply", "Pick another spot to eat out"),
                    ),
                )
                val parts = mutableListOf(bubble, replies)
                if (KitchenModuleType.DINING_SPOTS !in nextMemory.graduatedModules &&
                    KitchenModuleType.DINING_SPOTS !in nextMemory.declinedOffers
                ) {
                    parts += graduationOfferComponent(
                        id = "grad_spots",
                        module = KitchenModuleType.DINING_SPOTS,
                        title = "Keep Saved Spots on My Kitchen?",
                        reason = "Hold onto neighborhood favorites you've actually vetted together.",
                    )
                }

                val extra = if (KitchenModuleType.DINING_SPOTS in nextMemory.graduatedModules) {
                    listOf(encodeUpdateMyKitchenData(nextMemory))
                } else emptyList()

                val turnRes = buildTurnResult(
                    state = state.copy(memory = nextMemory),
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
                        put("text", "Noted (${reason.label.lowercase()}). I'll skip ${vetoedVenue?.name ?: "that spot"} and recalibrated your picks.")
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
                // 1. Update offer acceptance badge on the chat turn surface
                frames += A2UiWireCodec.encodeServerEnvelope(
                    A2UiServerEnvelope.UpdateDataModel(
                        surfaceId = targetSurfaceId,
                        path = "/graduate/${module.id}/accepted",
                        value = JsonPrimitive(true),
                    ),
                )
                // 2. Grow My Kitchen surface cleanly with bound data + updated adjacency list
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
    }

    fun forgetFact(state: ChefEngineState, factId: String): ChefEngineStepResult {
        val fact = state.memory.learnedFacts.firstOrNull { it.id == factId }
            ?: return ChefEngineStepResult(state, emptyList())

        var nextMemory = state.memory.copy(
            learnedFacts = state.memory.learnedFacts.filterNot { it.id == factId },
        )
        if (fact.allergen != null) {
            nextMemory = nextMemory.copy(hardAllergens = nextMemory.hardAllergens - fact.allergen)
        }
        if (fact.ingredientKey != null) {
            nextMemory = nextMemory.copy(
                knownIngredients = nextMemory.knownIngredients.filterNot { it.id == "ing_${fact.ingredientKey}" },
            )
        }
        if (fact.clearsBudget) {
            nextMemory = nextMemory.copy(weeklyBudgetDollars = null)
        }
        if (fact.clearsHousehold) {
            nextMemory = nextMemory.copy(householdNote = null)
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

    fun storyPlaybackScript(storyId: String): List<StoryPlaybackTurn> = when (storyId) {
        "parent_story" -> listOf(
            StoryPlaybackTurn(action = clientAction("speed_date.start", LATEST_TURN_SURFACE, "replies")),
            StoryPlaybackTurn(userMessage = "Cooking for family & kids most nights"),
            StoryPlaybackTurn(userMessage = "Family of 4, and my son has a peanut allergy"),
            StoryPlaybackTurn(userMessage = "6pm 'what's for dinner?' panic and keeping groceries simple"),
            StoryPlaybackTurn(userMessage = "We have chicken thighs and baby spinach in the fridge"),
            StoryPlaybackTurn(
                action = clientAction(
                    "surface.graduate",
                    LATEST_TURN_SURFACE,
                    "grad_plan",
                    buildJsonObject { put("moduleId", KitchenModuleType.TONIGHT_PLAN.id) },
                ),
            ),
            StoryPlaybackTurn(action = clientAction("groceries.addMissing", LATEST_TURN_SURFACE, "step_plan")),
            StoryPlaybackTurn(
                action = clientAction(
                    "surface.graduate",
                    LATEST_TURN_SURFACE,
                    "grad_groceries",
                    buildJsonObject { put("moduleId", KitchenModuleType.GROCERIES.id) },
                ),
            ),
        )

        "diner_story" -> listOf(
            StoryPlaybackTurn(action = clientAction("speed_date.start", LATEST_TURN_SURFACE, "replies")),
            StoryPlaybackTurn(userMessage = "Mostly grabbing food and going out with friends"),
            StoryPlaybackTurn(userMessage = "Just me, no allergies"),
            StoryPlaybackTurn(userMessage = "Going out without blowing my weekly budget"),
            StoryPlaybackTurn(userMessage = "Trying to stay under \$220 a week, already spent \$85 out"),
            StoryPlaybackTurn(
                action = clientAction(
                    "surface.graduate",
                    LATEST_TURN_SURFACE,
                    "grad_spend",
                    buildJsonObject { put("moduleId", KitchenModuleType.SPEND_PULSE.id) },
                ),
            ),
            StoryPlaybackTurn(
                action = clientAction(
                    "spot.pick",
                    LATEST_TURN_SURFACE,
                    "choice_deck",
                    buildJsonObject { put("venueId", "ven_tacos_del_sol") },
                ),
            ),
            StoryPlaybackTurn(
                action = clientAction(
                    "surface.graduate",
                    LATEST_TURN_SURFACE,
                    "grad_spots",
                    buildJsonObject { put("moduleId", KitchenModuleType.DINING_SPOTS.id) },
                ),
            ),
        )

        else -> emptyList()
    }

    private fun advanceSpeedDate(
        state: ChefEngineState,
        memory: RelationshipMemory,
        parsed: ParsedUserUtterance,
        caption: String,
    ): ChefEngineStepResult {
        val turnId = "turn_${state.nextTurnNumber}"
        return when (memory.speedDateStage) {
            SpeedDateStage.BEAT_1_RHYTHM -> {
                val nextMem = memory.copy(speedDateStage = SpeedDateStage.BEAT_2_HOUSEHOLD)
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put("text", "Got it. Who am I looking out for at mealtime, and are there any allergies I should strictly block?")
                        if (caption.isNotEmpty()) put("learnedCaption", caption)
                    },
                )
                val replies = quickRepliesComponent(
                    id = "replies",
                    options = listOf(
                        QuickReplySpec("Just me, no allergies", "chat.reply", "Just me, no allergies"),
                        QuickReplySpec("Partner / 2 of us", "chat.reply", "Partner / 2 of us, no allergies"),
                        QuickReplySpec("Family of 4, peanut allergy", "chat.reply", "Family of 4, peanut allergy"),
                    ),
                )
                buildTurnResult(state.copy(memory = nextMem), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
            }

            SpeedDateStage.BEAT_2_HOUSEHOLD -> {
                val nextMem = memory.copy(speedDateStage = SpeedDateStage.BEAT_3_FRICTION)
                val allergenAck = if (nextMem.hardAllergens.isNotEmpty()) {
                    "Hard safety lock on ${nextMem.hardAllergens.joinToString { it.label.lowercase() }} — I won't ever suggest anything with it. "
                } else ""
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put("text", "${allergenAck}Where does food usually feel heaviest right now?")
                        if (caption.isNotEmpty()) put("learnedCaption", caption)
                    },
                )
                val replies = quickRepliesComponent(
                    id = "replies",
                    options = listOf(
                        QuickReplySpec("6pm dinner panic", "chat.reply", "6pm 'what's for dinner?' panic"),
                        QuickReplySpec("Going out without overspending", "chat.reply", "Going out without blowing my weekly budget"),
                        QuickReplySpec("Keeping groceries simple", "chat.reply", "Keeping groceries simple"),
                        QuickReplySpec("Using fridge food before it spoils", "chat.reply", "Using fridge food before it spoils"),
                    ),
                )
                buildTurnResult(state.copy(memory = nextMem), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
            }

            SpeedDateStage.BEAT_3_FRICTION -> {
                val nextMem = memory.copy(speedDateStage = SpeedDateStage.BEAT_4_ANCHOR)
                val leansDiningOrBudget = parsed.intent == ParsedIntentKind.EAT_OUT ||
                    parsed.intent == ParsedIntentKind.BUDGET_OR_SPEND ||
                    "overspending" in parsed.rawText.lowercase() ||
                    "budget" in parsed.rawText.lowercase() ||
                    nextMem.focusStyle == "Eating well on budget"

                val (questionText, options) = if (leansDiningOrBudget) {
                    "Last quick one — do you have a rough weekly food number in mind, or spent anything out yet this week?" to listOf(
                        QuickReplySpec("Under \$220/wk, spent \$85 out", "chat.reply", "Trying to stay under \$220 a week, already spent \$85 out"),
                        QuickReplySpec("Roughly \$180/wk ballpark", "chat.reply", "Roughly \$180/wk ballpark"),
                        QuickReplySpec("Just pick spots under \$30", "chat.reply", "Just help me pick spots under \$30"),
                    )
                } else {
                    "Last quick one — got 2 or 3 things sitting in your fridge right now, or want two fast ideas from scratch?" to listOf(
                        QuickReplySpec("Chicken & spinach in fridge", "chat.reply", "We have chicken thighs and baby spinach in the fridge"),
                        QuickReplySpec("Eggs, rice & basics", "chat.reply", "We have eggs and rice"),
                        QuickReplySpec("Show 2 quick 15m ideas", "chat.reply", "Show 2 quick 15-min ideas"),
                    )
                }
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put("text", questionText)
                        if (caption.isNotEmpty()) put("learnedCaption", caption)
                    },
                )
                val replies = quickRepliesComponent("replies", options)
                buildTurnResult(state.copy(memory = nextMem), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
            }

            SpeedDateStage.BEAT_4_ANCHOR -> {
                val completedMemory = memory.copy(speedDateStage = SpeedDateStage.COMPLETE)
                if (parsed.ingredients.isNotEmpty() || parsed.wantsQuickIdeasNow || parsed.intent == ParsedIntentKind.COOK_TONIGHT || parsed.intent == ParsedIntentKind.PANTRY_SHARE) {
                    val topRecipe = rankRecipes(completedMemory).first()
                    return startCookPlanTurn(
                        state = state,
                        memory = completedMemory,
                        recipe = topRecipe,
                        caption = caption,
                        introPrefix = "That helps a ton — I've built a first step for tonight right away. ",
                    )
                }
                respondToConversation(state, completedMemory, parsed, caption)
            }

            SpeedDateStage.INACTIVE, SpeedDateStage.COMPLETE -> {
                respondToConversation(state, memory, parsed, caption)
            }
        }
    }

    private fun respondToConversation(
        state: ChefEngineState,
        memory: RelationshipMemory,
        parsed: ParsedUserUtterance,
        caption: String,
    ): ChefEngineStepResult {
        val turnId = "turn_${state.nextTurnNumber}"
        return when (parsed.intent) {
            ParsedIntentKind.ADD_GROCERIES, ParsedIntentKind.SHOW_GROCERIES -> {
                if (memory.groceryList.isEmpty()) {
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", "Sure — nothing's on your list yet. What do you need to grab? Type items like \"add milk and sourdough\" or tap a starter:")
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val replies = quickRepliesComponent(
                        id = "replies",
                        options = listOf(
                            QuickReplySpec("Milk, eggs & sourdough", "chat.reply", "Milk, eggs & sourdough"),
                            QuickReplySpec("Help with dinner first", "chat.reply", "Help with dinner tonight"),
                        ),
                    )
                    buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
                } else {
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", "Here's your live grocery list — tap items as you grab them.")
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val listCard = groceryListComponent(id = "groceries_card", canRemove = false)
                    val parts = mutableListOf(bubble, listCard)
                    if (KitchenModuleType.GROCERIES !in memory.graduatedModules &&
                        KitchenModuleType.GROCERIES !in memory.declinedOffers
                    ) {
                        parts += graduationOfferComponent(
                            id = "grad_groceries",
                            module = KitchenModuleType.GROCERIES,
                            title = "Keep Grocery List on My Kitchen?",
                            reason = "Pull it up with one tap in the store instead of hunting back through chat.",
                        )
                    }
                    val extra = if (KitchenModuleType.GROCERIES in memory.graduatedModules) {
                        listOf(encodeUpdateMyKitchenData(memory))
                    } else emptyList()

                    val turnRes = buildTurnResult(
                        state = state.copy(memory = memory, latestGroceryTurnSurfaceId = turnId),
                        turnId = turnId,
                        progressiveParts = parts,
                        dataModel = buildDataModelForMemory(memory),
                    )
                    turnRes.copy(frames = extra + turnRes.frames)
                }
            }

            ParsedIntentKind.BUDGET_OR_SPEND -> {
                if (memory.weeklyBudgetDollars == null && memory.spendEntries.isEmpty()) {
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", "Happy to keep an eye on food spend together. What weekly food ballpark feels realistic, or did you already spend something this week?")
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
                    )
                    buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
                } else {
                    val safeSpots = rankVenues(memory).take(2)
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            val summary = buildSpendGuidance(memory)
                            put("text", summary)
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val spendCard = spendPulseComponent(id = "spend_card", canRemove = false)
                    val parts = mutableListOf(bubble, spendCard)
                    if (safeSpots.isNotEmpty() && parsed.rawText.lowercase().let { "out" in it || "diner" in it || "spent" in it }) {
                        parts += choiceDeckComponent(
                            id = "choice_deck",
                            title = "Spots That Fit Your Runway",
                            subtitle = "Tap one to save or veto what doesn't fit",
                            mode = "DINING",
                            vetoEnabled = true,
                        )
                    }
                    if (KitchenModuleType.SPEND_PULSE !in memory.graduatedModules &&
                        KitchenModuleType.SPEND_PULSE !in memory.declinedOffers
                    ) {
                        parts += graduationOfferComponent(
                            id = "grad_spend",
                            module = KitchenModuleType.SPEND_PULSE,
                            title = "Keep Weekly Spend on My Kitchen?",
                            reason = "See what's left for the weekend at a glance before heading out.",
                        )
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
                    val turnRes = buildTurnResult(state.copy(memory = memory), turnId, parts, dataModel)
                    turnRes.copy(frames = extra + turnRes.frames)
                }
            }

            ParsedIntentKind.EAT_OUT -> {
                val safeVenues = rankVenues(memory)
                if (parsed.diningPerPersonCap == null && parsed.rawText.equals("Pick a spot to eat out", ignoreCase = true)) {
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", "What kind of night are you aiming for? Give me a rough price or vibe and I'll narrow it down.")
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
                    )
                    buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
                } else {
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put(
                                "text",
                                if (safeVenues.isEmpty()) "Everything on hand hit a filter — want to loosen the price cap or cook something quick instead?"
                                else "Here are ${safeVenues.take(3).size} spots that fit right now. Tap a reason below any card if it's the wrong vibe so I learn your taste.",
                            )
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val deck = choiceDeckComponent(
                        id = "choice_deck",
                        title = "Places Worth Going",
                        subtitle = if (memory.diningPriceCapDollars != null) "Filtered under \$${memory.diningPriceCapDollars}/pp" else "Matched to your feedback",
                        mode = "DINING",
                        vetoEnabled = true,
                    )
                    val dataModel = buildJsonObject {
                        put("choices", buildJsonObject {
                            put("items", venuesToChoiceJson(safeVenues.take(3)))
                        })
                    }
                    buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, deck), dataModel)
                }
            }

            ParsedIntentKind.PANTRY_SHARE -> {
                val safe = rankRecipes(memory)
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        put("text", "Got it — I noted what you have on hand and matched meals around those ingredients first.")
                        if (caption.isNotEmpty()) put("learnedCaption", caption)
                    },
                )
                val pantryCard = pantryNoteComponent(id = "pantry_card", canRemove = false)
                val deck = choiceDeckComponent(
                    id = "choice_deck",
                    title = "Best Matches Using Those",
                    subtitle = "Tap one for 3-step cook directions",
                    mode = "RECIPE",
                    vetoEnabled = false,
                )
                val parts = mutableListOf(bubble, pantryCard, deck)
                if (KitchenModuleType.PANTRY !in memory.graduatedModules &&
                    KitchenModuleType.PANTRY !in memory.declinedOffers
                ) {
                    parts += graduationOfferComponent(
                        id = "grad_pantry",
                        module = KitchenModuleType.PANTRY,
                        title = "Keep On-Hand Ingredients in My Kitchen?",
                        reason = "Track what you want to finish before your next store run.",
                    )
                }
                val dataModel = buildJsonObject {
                    val full = buildDataModelForMemory(memory)
                    full.forEach { (k, v) -> put(k, v) }
                    put("choices", buildJsonObject {
                        put("items", recipesToChoiceJson(safe.take(2)))
                    })
                }
                buildTurnResult(
                    state = state.copy(memory = memory, latestPantryTurnSurfaceId = turnId),
                    turnId = turnId,
                    progressiveParts = parts,
                    dataModel = dataModel,
                )
            }

            ParsedIntentKind.COOK_TONIGHT -> {
                if (memory.knownIngredients.isEmpty() && !parsed.wantsQuickIdeasNow) {
                    val bubble = A2UiComponentDef(
                        id = "bubble",
                        component = "ChefBubble",
                        props = buildJsonObject {
                            put("text", "Let's figure out dinner without a long recipe search. Tell me 1 or 2 things in your fridge, or I can toss out two fast pantry ideas.")
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val replies = quickRepliesComponent(
                        id = "replies",
                        options = listOf(
                            QuickReplySpec("Chicken & spinach", "chat.reply", "We have chicken thighs and baby spinach"),
                            QuickReplySpec("Eggs & rice", "chat.reply", "We have eggs and rice"),
                            QuickReplySpec("Show 2 quick 15m ideas", "chat.reply", "Show 2 quick 15-min ideas"),
                        ),
                    )
                    buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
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
                            put("text", "Here are two fast, low-fuss options. Tap either one for exact steps and what you'd still need to buy.")
                            if (caption.isNotEmpty()) put("learnedCaption", caption)
                        },
                    )
                    val deck = choiceDeckComponent(
                        id = "choice_deck",
                        title = "Fast Tonight Ideas",
                        subtitle = "Zero prefilled fluff — pick one to cook",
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

            ParsedIntentKind.START_SPEED_DATE, ParsedIntentKind.GENERAL_CHAT -> {
                val bubble = A2UiComponentDef(
                    id = "bubble",
                    component = "ChefBubble",
                    props = buildJsonObject {
                        val reflect = if (caption.isNotEmpty()) "Noted! " else ""
                        put("text", "${reflect}What would feel most helpful right now — picking tonight's meal, putting together groceries, finding a spot out, or logging spend?")
                        if (caption.isNotEmpty()) put("learnedCaption", caption)
                    },
                )
                val replies = quickRepliesComponent(
                    id = "replies",
                    options = listOf(
                        QuickReplySpec("Help with dinner", "chat.reply", "Help with dinner tonight"),
                        QuickReplySpec("Grocery list", "chat.reply", "Build a quick grocery run"),
                        QuickReplySpec("Pick a spot out", "chat.reply", "Pick a spot to eat out"),
                        QuickReplySpec("60s Speed Date", "speed_date.start", "start"),
                    ),
                )
                buildTurnResult(state.copy(memory = memory), turnId, listOf(bubble, replies), JsonObject(emptyMap()))
            }
        }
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
        val bubble = A2UiComponentDef(
            id = "bubble",
            component = "ChefBubble",
            props = buildJsonObject {
                val missingText = if (remainingMissing.isEmpty()) "you're set."
                else "you only need ${remainingMissing.size} staples."
                put("text", "${introPrefix}Let's do ${recipe.title} (${recipe.prepMinutes} min) — $missingText Check off steps right here as you cook.")
                if (caption.isNotEmpty()) put("learnedCaption", caption)
            },
        )
        val planCard = actionStepComponent(id = "step_plan", canRemove = false)
        val parts = mutableListOf(bubble, planCard)
        if (KitchenModuleType.TONIGHT_PLAN !in nextMemory.graduatedModules &&
            KitchenModuleType.TONIGHT_PLAN !in nextMemory.declinedOffers
        ) {
            parts += graduationOfferComponent(
                id = "grad_plan",
                module = KitchenModuleType.TONIGHT_PLAN,
                title = "Keep Tonight's Plan on My Kitchen?",
                reason = "Keep your cooking steps handy on your home surface without scrolling back.",
            )
        }
        val extra = if (KitchenModuleType.TONIGHT_PLAN in nextMemory.graduatedModules) {
            listOf(encodeUpdateMyKitchenData(nextMemory))
        } else emptyList()

        val turnRes = buildTurnResult(
            state = state.copy(memory = nextMemory, latestPlanTurnSurfaceId = turnId),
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
        }

        if (parsed.allergens.isNotEmpty()) {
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

        return next to addedFacts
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
                        "Nothing gets pinned here until we discover what actually helps you. Talk with Chef or try a 60-second Speed Date, and decide card by card what stays.",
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
                }
            }
            if (childrenDefs.isEmpty()) {
                childrenDefs += A2UiComponentDef(
                    id = "empty_kitchen",
                    component = "EmptyKitchenCard",
                    props = buildJsonObject {
                        put("title", "Waiting for fresh steps")
                        put("body", "Ask Chef for tonight's plan or add items anytime to populate your saved cards.")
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

    private fun quickRepliesComponent(id: String, options: List<QuickReplySpec>): A2UiComponentDef =
        A2UiComponentDef(
            id = id,
            component = "QuickReplies",
            props = buildJsonObject {
                put("options", buildJsonArray {
                    options.forEach { opt ->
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

    private fun clientAction(
        name: String,
        surfaceId: String,
        sourceComponentId: String,
        context: JsonObject = JsonObject(emptyMap()),
    ): A2UiClientActionEnvelope = A2UiClientActionEnvelope(
        action = com.pocketchef.demo.domain.a2ui.A2UiActionBody(
            name = name,
            surfaceId = surfaceId,
            sourceComponentId = sourceComponentId,
            context = context,
        ),
    )
}
