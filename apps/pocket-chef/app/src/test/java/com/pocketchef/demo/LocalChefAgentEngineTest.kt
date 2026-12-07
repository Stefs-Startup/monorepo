package com.pocketchef.demo

import com.pocketchef.demo.domain.data.CulinaryCatalog
import com.pocketchef.demo.data.LocalChefAgentTransport
import com.pocketchef.demo.domain.a2ui.A2UiActionBody
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiServerEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiStoreState
import com.pocketchef.demo.domain.a2ui.A2UiSurfaceStore
import com.pocketchef.demo.domain.a2ui.A2UiWireCodec
import com.pocketchef.demo.domain.a2ui.LATEST_TURN_SURFACE
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
import com.pocketchef.demo.domain.engine.ChefEngineState
import com.pocketchef.demo.domain.engine.LocalChefAgentEngine
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.KitchenModuleType
import com.pocketchef.demo.ui.PocketChefViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class LocalChefAgentEngineTest {

    @Test
    fun `REQ-PC-01 day 1 cold start has zero prefilled records and clean consumer copy`() {
        val start = LocalChefAgentEngine.startSession()
        val mem = start.nextState.memory

        assertTrue(mem.learnedFacts.isEmpty())
        assertTrue(mem.knownIngredients.isEmpty())
        assertTrue(mem.groceryList.isEmpty())
        assertTrue(mem.spendEntries.isEmpty())
        assertTrue(mem.savedSpots.isEmpty())
        assertTrue(mem.graduatedModules.isEmpty())
        assertNull(mem.weeklyBudgetDollars)
        assertNull(mem.activeCookPlan)

        var store = A2UiStoreState()
        for (raw in start.frames) {
            val res = A2UiSurfaceStore.applyRawServerFrame(store, raw)
            assertNull("Unexpected decode error: ${res.error}", res.error)
            store = res.state
        }

        val myKitchen = store.surfaces.getValue(MY_KITCHEN_SURFACE_ID)
        assertEquals(listOf("EmptyKitchenCard"), A2UiSurfaceStore.orderedChildrenOf(myKitchen).map { it.component })

        val joinedFrames = start.frames.joinToString("\n")
        listOf("Attention /100", "Confidence %", "/plan/week", "6-Axis Intent Vector", "FoodOn").forEach { leaked ->
            assertFalse("Consumer frame leaked internal token '$leaked'", leaked in joinedFrames)
        }
    }

    @Test
    fun `REQ-PC-02 grocery and step toggles emit updateDataModel only with zero component rebuilds`() {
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
        assertEquals("/plan/steps", (stepEnv as A2UiServerEnvelope.UpdateDataModel).path)
        assertTrue(engine.memory.activeCookPlan!!.steps.first().done)

        val step3 = LocalChefAgentEngine.handleUserMessage(engine, "add whole milk and sourdough to my list")
        engine = step3.nextState
        val firstItemId = engine.memory.groceryList.first().id

        val step4 = LocalChefAgentEngine.handleAction(
            engine,
            A2UiClientActionEnvelope(action = A2UiActionBody("groceries.toggle", LATEST_TURN_SURFACE, "groceries_card", buildJsonObject { put("itemId", firstItemId) })),
        )
        assertEquals(1, step4.frames.size)
        val grEnv = A2UiWireCodec.decodeServerEnvelope(step4.frames.single()).getOrThrow()
        assertTrue(grEnv is A2UiServerEnvelope.UpdateDataModel)
        assertEquals("/groceries/items", (grEnv as A2UiServerEnvelope.UpdateDataModel).path)
        assertTrue(step4.nextState.memory.groceryList.first().checked)
    }

    @Test
    fun `REQ-PC-03 declining graduation keeps My Kitchen quiet while accepting populates and removal resets`() {
        var store = A2UiStoreState()
        fun applyAll(frames: List<String>) {
            for (f in frames) {
                val res = A2UiSurfaceStore.applyRawServerFrame(store, f)
                assertNull(res.error)
                store = res.state
            }
        }

        val s0 = LocalChefAgentEngine.startSession()
        applyAll(s0.frames)
        var engine = s0.nextState

        val s1 = LocalChefAgentEngine.handleUserMessage(engine, "Add eggs and avocados to my list")
        applyAll(s1.frames)
        engine = s1.nextState
        assertTrue(engine.memory.graduatedModules.isEmpty())

        val sDecline = LocalChefAgentEngine.handleAction(
            engine,
            A2UiClientActionEnvelope(
                action = A2UiActionBody(
                    name = "surface.declineGraduate",
                    surfaceId = LATEST_TURN_SURFACE,
                    sourceComponentId = "grad_groceries",
                    context = buildJsonObject { put("moduleId", KitchenModuleType.GROCERIES.id) },
                ),
            ),
        )
        applyAll(sDecline.frames)
        engine = sDecline.nextState
        assertEquals(listOf("EmptyKitchenCard"), A2UiSurfaceStore.orderedChildrenOf(store.surfaces.getValue(MY_KITCHEN_SURFACE_ID)).map { it.component })

        val sAccept = LocalChefAgentEngine.handleAction(
            engine,
            A2UiClientActionEnvelope(
                action = A2UiActionBody(
                    name = "surface.graduate",
                    surfaceId = MY_KITCHEN_SURFACE_ID,
                    sourceComponentId = "manual",
                    context = buildJsonObject { put("moduleId", KitchenModuleType.GROCERIES.id) },
                ),
            ),
        )
        applyAll(sAccept.frames)
        engine = sAccept.nextState
        assertEquals(listOf("GroceryListCard"), A2UiSurfaceStore.orderedChildrenOf(store.surfaces.getValue(MY_KITCHEN_SURFACE_ID)).map { it.component })

        val sRemove = LocalChefAgentEngine.handleAction(
            engine,
            A2UiClientActionEnvelope(
                action = A2UiActionBody(
                    name = "kitchen.removeModule",
                    surfaceId = MY_KITCHEN_SURFACE_ID,
                    sourceComponentId = "mk_groceries",
                    context = buildJsonObject { put("moduleId", KitchenModuleType.GROCERIES.id) },
                ),
            ),
        )
        applyAll(sRemove.frames)
        assertEquals(listOf("EmptyKitchenCard"), A2UiSurfaceStore.orderedChildrenOf(store.surfaces.getValue(MY_KITCHEN_SURFACE_ID)).map { it.component })
    }

    @Test
    fun `REQ-PC-04 hard peanut allergy blocks peanut recipes and venues`() {
        var engine = LocalChefAgentEngine.startSession().nextState
        engine = LocalChefAgentEngine.handleUserMessage(engine, "My son has a severe peanut allergy").nextState
        assertTrue(Allergen.PEANUT in engine.memory.hardAllergens)

        val cookIdeas = LocalChefAgentEngine.handleUserMessage(engine, "Show 2 quick 15-min ideas")
        val joinedRecipes = cookIdeas.frames.joinToString("\n")
        val peanutRecipes = CulinaryCatalog.recipes.filter { Allergen.PEANUT in it.allergens }
        peanutRecipes.forEach { rec ->
            assertFalse("Peanut recipe '${rec.title}' leaked past firewall", rec.title in joinedRecipes)
        }

        val diningIdeas = LocalChefAgentEngine.handleUserMessage(engine, "Lively spot under $35/pp")
        val joinedVenues = diningIdeas.frames.joinToString("\n")
        val peanutVenues = CulinaryCatalog.venues.filter { Allergen.PEANUT in it.allergens }
        peanutVenues.forEach { venue ->
            assertFalse("Peanut venue '${venue.name}' leaked past firewall", venue.name in joinedVenues)
        }
    }

    @Test
    fun `REQ-PC-05 parent and diner Speed Date stories diverge and ViewModel interrupts cleanly`() = runTest {
        val dispatcher = StandardTestDispatcher(testScheduler)
        Dispatchers.setMain(dispatcher)
        try {
            fun runScript(storyId: String): ChefEngineState {
                var state = LocalChefAgentEngine.startSession().nextState
                for (turn in LocalChefAgentEngine.storyPlaybackScript(storyId)) {
                    state = if (turn.userMessage != null) {
                        LocalChefAgentEngine.handleUserMessage(state, turn.userMessage!!).nextState
                    } else {
                        LocalChefAgentEngine.handleAction(state, turn.action!!).nextState
                    }
                }
                return state
            }

            val parent = runScript("parent_story")
            val diner = runScript("diner_story")

            assertEquals(listOf(KitchenModuleType.TONIGHT_PLAN, KitchenModuleType.GROCERIES), parent.memory.graduatedModules)
            assertTrue(Allergen.PEANUT in parent.memory.hardAllergens)
            assertEquals(listOf(KitchenModuleType.SPEND_PULSE, KitchenModuleType.DINING_SPOTS), diner.memory.graduatedModules)
            assertEquals(220, diner.memory.weeklyBudgetDollars)
            assertEquals(85, diner.memory.totalSpentDollars)

            val vm = PocketChefViewModel(LocalChefAgentTransport(frameDelayMs = 0L))
            advanceUntilIdle()
            vm.playSpeedDateStory("parent_story", stepDelayMs = 100L)
            vm.sendUserMessage("Actually just pick tacos under $25")
            advanceUntilIdle()
            assertFalse(vm.uiState.value.isPlayingStory)
            assertTrue(vm.uiState.value.memory.diningPriceCapDollars == 25)
        } finally {
            Dispatchers.resetMain()
        }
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
