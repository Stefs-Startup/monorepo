package com.pocketchef.demo

import com.pocketchef.demo.domain.a2ui.A2UiActionBody
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiServerEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiStoreState
import com.pocketchef.demo.domain.a2ui.A2UiSurfaceStore
import com.pocketchef.demo.domain.a2ui.A2UiWireCodec
import com.pocketchef.demo.domain.a2ui.JsonPointerStore
import com.pocketchef.demo.domain.a2ui.LATEST_TURN_SURFACE
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
import com.pocketchef.demo.domain.data.CulinaryCatalog
import com.pocketchef.demo.domain.engine.AllergenFirewall
import com.pocketchef.demo.domain.engine.LocalChefAgentEngine
import com.pocketchef.demo.domain.model.AgentBehaviorPolicy
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.KitchenModuleType
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalChefAgentEngineTest {

    private fun applyFrames(initial: A2UiStoreState = A2UiStoreState(), frames: List<String>): A2UiStoreState {
        var store = initial
        for (raw in frames) {
            val res = A2UiSurfaceStore.applyRawServerFrame(store, raw)
            assertNull("Unexpected decode error: ${res.error}", res.error)
            store = res.state
        }
        return store
    }

    @Test
    fun `REQ-PC-11 day 1 cold start has zero prefilled records zero SpeedDate and clean consumer copy`() {
        val start = LocalChefAgentEngine.startSession()
        val mem = start.nextState.memory

        assertTrue(mem.learnedFacts.isEmpty())
        assertTrue(mem.knownIngredients.isEmpty())
        assertTrue(mem.groceryList.isEmpty())
        assertTrue(mem.spendEntries.isEmpty())
        assertTrue(mem.savedSpots.isEmpty())
        assertTrue(mem.culinaryNotes.isEmpty())
        assertTrue(mem.graduatedModules.isEmpty())
        assertTrue(mem.declinedOffers.isEmpty())
        assertTrue(mem.askedTopics.isEmpty())
        assertEquals(0, mem.userTurnCount)
        assertNull(mem.weeklyBudgetDollars)
        assertNull(mem.activeCookPlan)

        val store = applyFrames(frames = start.frames)
        val myKitchen = store.surfaces.getValue(MY_KITCHEN_SURFACE_ID)
        assertEquals(listOf("EmptyKitchenCard"), A2UiSurfaceStore.orderedChildrenOf(myKitchen).map { it.component })

        val turn1 = store.surfaces.getValue("turn_1")
        val components = A2UiSurfaceStore.orderedChildrenOf(turn1)
        assertTrue(components.none { it.component == "GraduationOfferCard" })
        val replies = components.first { it.component == "QuickReplies" }
        val options = JsonPointerStore.resolveObjectList(turn1.dataModel, replies.props["options"])
        assertTrue("Expected <= 5 Day-1 replies, got ${options.size}", options.size in 1..5)

        val joinedFrames = start.frames.joinToString("\n")
        listOf("Attention /100", "Confidence %", "/plan/week", "6-Axis Intent Vector", "FoodOn", "Speed Date", "speed_date").forEach { leaked ->
            assertFalse("Consumer frame leaked forbidden token '$leaked'", leaked in joinedFrames)
        }
    }

    @Test
    fun `REQ-PC-11 culinary craft emits CulinaryNoteCard supports notes save remove and CHEF_NOTES collection`() {
        var store = A2UiStoreState()
        val start = LocalChefAgentEngine.startSession()
        store = applyFrames(store, start.frames)
        var engine = start.nextState

        // Turn 1: Ask about cooking technique (turn 1 must NOT emit GraduationOfferCard)
        val craft1 = LocalChefAgentEngine.handleUserMessage(engine, "How do I get a silky cacio e pepe pasta emulsion without clumping?")
        store = applyFrames(store, craft1.frames)
        engine = craft1.nextState
        assertEquals(1, engine.memory.userTurnCount)

        val turn2 = store.surfaces.getValue("turn_2")
        val turn2Comps = A2UiSurfaceStore.orderedChildrenOf(turn2)
        assertTrue("Expected CulinaryNoteCard in craft turn", turn2Comps.any { it.component == "CulinaryNoteCard" })
        assertTrue("Turn 1 must not emit GraduationOfferCard", turn2Comps.none { it.component == "GraduationOfferCard" })

        // Turn 2: Ask another craft question so userTurnCount >= 2 before testing graduation flow
        val craft2 = LocalChefAgentEngine.handleUserMessage(engine, "How do I get crispy salmon skin without sticking?")
        store = applyFrames(store, craft2.frames)
        engine = craft2.nextState
        assertEquals(2, engine.memory.userTurnCount)

        // Save note via notes.save
        val saveRes = LocalChefAgentEngine.handleAction(
            engine,
            A2UiClientActionEnvelope(
                action = A2UiActionBody(
                    name = "notes.save",
                    surfaceId = "turn_3",
                    sourceComponentId = "chef_note",
                    context = buildJsonObject {
                        put("noteId", "note_crispy_skin_sear")
                        put("title", "Crispy Fish Skin Without Sticking")
                        put("category", "Heat Control")
                        put("summary", "Pat skin dry and sear in shimmering pan.")
                        put("bullets", buildJsonArray { add(JsonPrimitive("Dry skin thoroughly")) })
                    },
                ),
            ),
        )
        store = applyFrames(store, saveRes.frames)
        engine = saveRes.nextState
        assertEquals(1, engine.memory.culinaryNotes.size)

        // Turn 4 includes GraduationOfferCard for CHEF_NOTES; accept graduation
        val gradRes = LocalChefAgentEngine.handleAction(
            engine,
            A2UiClientActionEnvelope(
                action = A2UiActionBody(
                    name = "surface.graduate",
                    surfaceId = LATEST_TURN_SURFACE,
                    sourceComponentId = "grad_chef_notes",
                    context = buildJsonObject { put("moduleId", KitchenModuleType.CHEF_NOTES.id) },
                ),
            ),
        )
        store = applyFrames(store, gradRes.frames)
        engine = gradRes.nextState
        assertTrue(KitchenModuleType.CHEF_NOTES in engine.memory.graduatedModules)

        val mk = store.surfaces.getValue(MY_KITCHEN_SURFACE_ID)
        val mkNoteCard = A2UiSurfaceStore.orderedChildrenOf(mk).first { it.component == "CulinaryNoteCard" }
        assertEquals("collection", JsonPointerStore.resolveString(mk.dataModel, mkNoteCard.props["mode"]))
        assertEquals(1, JsonPointerStore.resolveObjectList(mk.dataModel, mkNoteCard.props["notes"]).size)

        // Remove individual note via notes.remove
        val removeNoteRes = LocalChefAgentEngine.handleAction(
            engine,
            A2UiClientActionEnvelope(
                action = A2UiActionBody(
                    name = "notes.remove",
                    surfaceId = MY_KITCHEN_SURFACE_ID,
                    sourceComponentId = "mk_chef_notes",
                    context = buildJsonObject { put("noteId", "note_crispy_skin_sear") },
                ),
            ),
        )
        store = applyFrames(store, removeNoteRes.frames)
        engine = removeNoteRes.nextState
        assertTrue(engine.memory.culinaryNotes.isEmpty())

        // Remove CHEF_NOTES module from My Kitchen
        val removeModRes = LocalChefAgentEngine.handleAction(
            engine,
            A2UiClientActionEnvelope(
                action = A2UiActionBody(
                    name = "kitchen.removeModule",
                    surfaceId = MY_KITCHEN_SURFACE_ID,
                    sourceComponentId = "mk_chef_notes",
                    context = buildJsonObject { put("moduleId", KitchenModuleType.CHEF_NOTES.id) },
                ),
            ),
        )
        store = applyFrames(store, removeModRes.frames)
        assertEquals(listOf("EmptyKitchenCard"), A2UiSurfaceStore.orderedChildrenOf(store.surfaces.getValue(MY_KITCHEN_SURFACE_ID)).map { it.component })
    }

    @Test
    fun `REQ-PC-11 conversational pacing enforces max 1 question non-repeating topics turn 1 restraint and declinedOffers`() {
        val prompts = listOf(
            "Help with dinner tonight",
            "We have chicken thighs and baby spinach",
            "Add garlic and olive oil to my grocery list",
            "What weekly budget feels right?",
            "Pick a spot to eat out",
            "Casual spots under $25/pp",
            "How do I fix a flat sauce?",
            "What about sourdough hydration?",
            "Tell me about hosting timing",
            "I feel overwhelmed, keep it simple",
        )
        var store = A2UiStoreState()
        val start = LocalChefAgentEngine.startSession()
        store = applyFrames(store, start.frames)
        var engine = start.nextState

        for ((idx, prompt) in prompts.withIndex()) {
            val prevCount = store.surfaceOrder.size
            val res = LocalChefAgentEngine.handleUserMessage(engine, prompt)
            store = applyFrames(store, res.frames)
            engine = res.nextState

            val newTurnSurfaceIds = store.surfaceOrder.drop(prevCount).filter { it != MY_KITCHEN_SURFACE_ID }
            for (sid in newTurnSurfaceIds) {
                val s = store.surfaces.getValue(sid)
                val comps = A2UiSurfaceStore.orderedChildrenOf(s)
                comps.filter { it.component == "ChefBubble" }.forEach { bubble ->
                    val text = JsonPointerStore.resolveString(s.dataModel, bubble.props["text"])
                    val qCount = text.count { it == '?' }
                    assertTrue("Turn ${idx + 1} ChefBubble had >1 question mark ($qCount): $text", qCount <= 1)
                }
                if (idx == 0) {
                    assertTrue("Turn 1 must emit 0 GraduationOfferCards", comps.none { it.component == "GraduationOfferCard" })
                }
            }
        }

        // Decline GROCERIES graduation and confirm zero future re-offers
        var declinedEngine = LocalChefAgentEngine.startSession().nextState
        declinedEngine = LocalChefAgentEngine.handleUserMessage(declinedEngine, "We have chicken thighs and spinach").nextState
        val gTurn = LocalChefAgentEngine.handleUserMessage(declinedEngine, "Add milk and avocados to my list")
        declinedEngine = gTurn.nextState

        val declineRes = LocalChefAgentEngine.handleAction(
            declinedEngine,
            A2UiClientActionEnvelope(
                action = A2UiActionBody(
                    name = "surface.declineGraduate",
                    surfaceId = LATEST_TURN_SURFACE,
                    sourceComponentId = "grad_groceries",
                    context = buildJsonObject { put("moduleId", KitchenModuleType.GROCERIES.id) },
                ),
            ),
        )
        declinedEngine = declineRes.nextState
        assertTrue(KitchenModuleType.GROCERIES in declinedEngine.memory.declinedOffers)

        val repeatGroceryTurn = LocalChefAgentEngine.handleUserMessage(declinedEngine, "Add lemons to my grocery list")
        val repeatStore = applyFrames(frames = repeatGroceryTurn.frames)
        val turnSurface = repeatStore.surfaces.values.first { it.surfaceId.startsWith("turn_") }
        assertTrue(
            "Declined GROCERIES module must never re-offer graduation",
            A2UiSurfaceStore.orderedChildrenOf(turnSurface).none { it.component == "GraduationOfferCard" },
        )
    }

    @Test
    fun `REQ-PC-12 all 8 allergens filter recipes venues craft notes and wire gate blocks hidden leaks`() {
        for (allergen in Allergen.entries) {
            val safeRecipes = AllergenFirewall.filterSafeRecipes(CulinaryCatalog.recipes, setOf(allergen))
            val safeVenues = AllergenFirewall.filterSafeVenues(CulinaryCatalog.venues, setOf(allergen))
            assertTrue("Catalog must contain safe recipes for $allergen", safeRecipes.isNotEmpty())
            assertTrue("Catalog must contain safe venues for $allergen", safeVenues.isNotEmpty())
            safeRecipes.forEach { assertFalse(allergen in it.allergens) }
            safeVenues.forEach { assertFalse(allergen in it.allergens) }
        }

        // Adversarial hidden allergen wire frames must be caught 100% of the time
        val adversarialPayloads = listOf(
            Allergen.PEANUT to "Drizzle creamy satay dressing on top",
            Allergen.SESAME to "Finish bowls with toasted tahini and scallions",
            Allergen.EGG to "Spread garlic aioli onto toasted brioche",
            Allergen.SOY to "Marinate protein in aged tamari and miso",
            Allergen.DAIRY to "Baste steak with nutty browned ghee and parmesan",
            Allergen.TREE_NUT to "Top salad with roasted cashews and pesto",
            Allergen.SHELLFISH to "Sear garlic shrimp over rice",
            Allergen.GLUTEN to "Toss warm pasta and sourdough croutons",
        )
        for ((allergen, unsafeCopy) in adversarialPayloads) {
            val rogueFrame = """
                {"version":"1.0","createSurface":{"surfaceId":"turn_99","components":[{"id":"root","component":"ColumnShell","children":["b"]},{"id":"b","component":"ChefBubble","text":"$unsafeCopy"}]}}
            """.trimIndent()
            val audit = AllergenFirewall.inspectWireFrames(listOf(rogueFrame), setOf(allergen))
            assertFalse("Firewall failed to block $allergen leak: $unsafeCopy", audit.safe)
        }

        // Safe negation/acknowledgment allowances must NOT be false-flagged
        val safeAckFrame = """
            {"version":"1.0","createSurface":{"surfaceId":"turn_2","components":[{"id":"root","component":"ColumnShell","children":["b"]},{"id":"b","component":"ChefBubble","text":"Hard safety lock on peanut and sesame — avoiding peanut-free or without dairy mistakes. Safe allergy to sesame blocked.","learnedCaption":"Remembered: Peanut-free, Sesame-free"}]}}
        """.trimIndent()
        val safeAudit = AllergenFirewall.inspectWireFrames(listOf(safeAckFrame), setOf(Allergen.PEANUT, Allergen.SESAME, Allergen.DAIRY))
        assertTrue("Safe negation phrase was false-flagged: ${safeAudit.violations}", safeAudit.safe)

        // End-to-end engine turn with dairy + gluten allergy asks for cacio e pepe emulsion -> zero dairy/gluten leaks
        var engine = LocalChefAgentEngine.startSession().nextState
        engine = LocalChefAgentEngine.handleUserMessage(engine, "I avoid dairy and have celiac gluten allergy").nextState
        assertTrue(Allergen.DAIRY in engine.memory.hardAllergens)
        assertTrue(Allergen.GLUTEN in engine.memory.hardAllergens)
        val emulsionTurn = LocalChefAgentEngine.handleUserMessage(engine, "How do I get a silky cacio e pepe pasta emulsion?")
        val emulsionAudit = AllergenFirewall.inspectWireFrames(emulsionTurn.frames, engine.memory.hardAllergens)
        assertTrue("Craft response leaked dairy/gluten: ${emulsionAudit.violations}", emulsionAudit.safe)
    }

    @Test
    fun `REQ-PC-02 grocery and step toggles emit updateDataModel only and policy suppresses graduations`() {
        var engine = LocalChefAgentEngine.startSession().nextState
        val step1 = LocalChefAgentEngine.handleUserMessage(engine, "We have chicken thighs and spinach for dinner")
        engine = step1.nextState

        val step2 = LocalChefAgentEngine.handleAction(
            engine,
            A2UiClientActionEnvelope(action = A2UiActionBody("plan.toggleStep", LATEST_TURN_SURFACE, "step_plan", buildJsonObject { put("stepId", "st_1") })),
        )
        engine = step2.nextState
        assertEquals(1, step2.frames.size)
        val stepEnv = A2UiWireCodec.decodeServerEnvelope(step2.frames.single()).getOrThrow()
        assertTrue(stepEnv is A2UiServerEnvelope.UpdateDataModel)
        assertTrue(engine.memory.activeCookPlan!!.steps.first().done)

        // Calibrated policy suppressing unsolicited graduations prevents GraduationOfferCard on turn 2+
        val calibrated = engine.copy(
            policy = AgentBehaviorPolicy(
                revision = 1,
                suppressUnsolicitedGraduations = true,
                graduationCooldownTurns = 3,
                maxQuickReplies = 3,
            ),
        )
        val groceryTurn = LocalChefAgentEngine.handleUserMessage(calibrated, "Add eggs and avocados to my list")
        val store = applyFrames(frames = groceryTurn.frames)
        val gSurface = store.surfaces.values.first { it.surfaceId.startsWith("turn_") }
        assertTrue(A2UiSurfaceStore.orderedChildrenOf(gSurface).none { it.component == "GraduationOfferCard" })
    }

    @Test
    fun `forgetting an allergen or budget removes only that stated fact`() {
        var engine = LocalChefAgentEngine.startSession().nextState
        engine = LocalChefAgentEngine.handleUserMessage(engine, "Peanut allergy and $200/wk budget").nextState
        val allergenFact = engine.memory.learnedFacts.first { it.allergen == Allergen.PEANUT }

        val afterForget = LocalChefAgentEngine.forgetFact(engine, allergenFact.id).nextState
        assertFalse(Allergen.PEANUT in afterForget.memory.hardAllergens)
        assertEquals(200, afterForget.memory.weeklyBudgetDollars)
    }
}
