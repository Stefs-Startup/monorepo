package com.pocketchef.demo.data

import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.ContextWindow
import com.pocketchef.demo.domain.model.DiffItem
import com.pocketchef.demo.domain.model.DiffType
import com.pocketchef.demo.domain.model.DiningVenue
import com.pocketchef.demo.domain.model.FoodBudgetEnvelope
import com.pocketchef.demo.domain.model.FoodGraphState
import com.pocketchef.demo.domain.model.HouseholdProfile
import com.pocketchef.demo.domain.model.IntentProvenanceEntry
import com.pocketchef.demo.domain.model.IntentState
import com.pocketchef.demo.domain.model.IntentVector
import com.pocketchef.demo.domain.model.MealMode
import com.pocketchef.demo.domain.model.MealSlot
import com.pocketchef.demo.domain.model.ParsedChefIntent
import com.pocketchef.demo.domain.model.PendingDiff
import com.pocketchef.demo.domain.model.ProbabilisticInventoryItem
import com.pocketchef.demo.domain.model.RecipeCandidate
import com.pocketchef.demo.domain.model.ShoppingListItem
import com.pocketchef.demo.domain.model.SignalSource

data class DemoPresetState(
    val id: String,
    val label: String,
    val onboardingComplete: Boolean,
    val intentState: IntentState,
    val graph: FoodGraphState,
)

object DemoScenarios {

    fun sharedRecipes(): List<RecipeCandidate> = listOf(
        RecipeCandidate(
            recipeId = "rec_tuscan_skillet",
            title = "20m Tuscan Chicken & Spinach Skillet",
            prepMinutes = 20,
            costPerServingCents = 420,
            usesExpiringItems = listOf("Baby Spinach", "Chicken Thighs"),
            kidFriendly = true,
            allergens = setOf(Allergen.DAIRY),
        ),
        RecipeCandidate(
            recipeId = "rec_sheet_gnocchi",
            title = "15m Sheet-Pan Crispy Gnocchi & Veggies",
            prepMinutes = 15,
            costPerServingCents = 350,
            usesExpiringItems = listOf("Baby Spinach", "Cherry Tomatoes"),
            kidFriendly = true,
            allergens = setOf(Allergen.GLUTEN),
        ),
        RecipeCandidate(
            recipeId = "rec_rice_bowl",
            title = "15m Garlic Sesame Tofu & Rice Bowl",
            prepMinutes = 15,
            costPerServingCents = 310,
            usesExpiringItems = listOf("Baby Spinach"),
            kidFriendly = true,
            allergens = emptySet(),
        ),
        RecipeCandidate(
            recipeId = "rec_peanut_noodles",
            title = "12m Spicy Peanut Noodles",
            prepMinutes = 12,
            costPerServingCents = 290,
            usesExpiringItems = emptyList(),
            kidFriendly = false,
            allergens = setOf(Allergen.PEANUT, Allergen.GLUTEN),
        ),
    )

    fun sharedVenues(): List<DiningVenue> = listOf(
        DiningVenue(
            venueId = "ven_tacos_del_sol",
            name = "La Palma Mexicatessen",
            neighborhood = "Mission",
            cuisine = "Tacos & Masa",
            avgPerPersonCents = 2200,
            vibeTag = "Lively • Casual",
            openNow = true,
            matchScore = 96,
            allergens = emptySet(),
        ),
        DiningVenue(
            venueId = "ven_noodle_bar",
            name = "Marufuku Ramen Bar",
            neighborhood = "Mission",
            cuisine = "Ramen",
            avgPerPersonCents = 2800,
            vibeTag = "Cozy • Quick",
            openNow = true,
            matchScore = 92,
            allergens = setOf(Allergen.GLUTEN),
        ),
        DiningVenue(
            venueId = "ven_taqueria_cancun",
            name = "El Farolito Late Night",
            neighborhood = "Mission",
            cuisine = "Street Tacos",
            avgPerPersonCents = 1700,
            vibeTag = "Loud • Budget Win",
            openNow = true,
            matchScore = 90,
            allergens = setOf(Allergen.DAIRY),
        ),
        DiningVenue(
            venueId = "ven_bistro_lumen",
            name = "Bistro Lumen",
            neighborhood = "Valencia",
            cuisine = "Californian",
            avgPerPersonCents = 5800,
            vibeTag = "Date Night • Quiet",
            openNow = true,
            matchScore = 84,
            allergens = setOf(Allergen.TREE_NUT, Allergen.DAIRY),
        ),
        DiningVenue(
            venueId = "ven_thai_satay",
            name = "Baan Satay House",
            neighborhood = "Mission",
            cuisine = "Thai Street",
            avgPerPersonCents = 2900,
            vibeTag = "Lively • Shares",
            openNow = true,
            matchScore = 89,
            allergens = setOf(Allergen.PEANUT),
        ),
    )

    fun blankColdStart(): DemoPresetState = DemoPresetState(
        id = "cold_start",
        label = "Fresh Cold Start",
        onboardingComplete = false,
        intentState = IntentState(
            baseline = IntentVector(),
            contextWindow = ContextWindow.SUNDAY_PREP,
            confidence = 0.15f,
        ),
        graph = FoodGraphState(
            household = HouseholdProfile(householdSize = 1, hasKids = false, hardAllergens = emptySet()),
            mealSlots = listOf(
                MealSlot("mon_dinner", "Mon", "Unplanned Dinner", MealMode.COOK, 25, 1400),
                MealSlot("tue_dinner", "Tue", "Quick Bowl", MealMode.ASSEMBLY, 15, 1100),
                MealSlot("fri_dinner", "Fri", "Open Night", MealMode.DINE_OUT, 0, 3200),
            ),
            inventory = listOf(
                ProbabilisticInventoryItem("inv_spinach", "Baby Spinach", "Produce", 0.42f, 2, "likely"),
                ProbabilisticInventoryItem("inv_eggs", "Pasture Eggs", "Dairy", 0.85f, 7, "certain"),
                ProbabilisticInventoryItem("inv_olive_oil", "Olive Oil", "Pantry", 0.90f, 90, "certain"),
            ),
            shoppingList = listOf(
                ShoppingListItem("shop_pasta", "Bronze-Die Rigatoni", "Dry Goods", "1 box", 350),
                ShoppingListItem("shop_tomato", "San Marzano Tomatoes", "Pantry", "2 cans", 600),
                ShoppingListItem("shop_spinach", "Baby Spinach", "Produce", "1 bag", 399, pantryDeduped = true),
            ),
            budget = FoodBudgetEnvelope(
                weeklyTargetCents = 22000,
                grocerySpentCents = 4200,
                diningSpentCents = 3800,
                deliverySpentCents = 0,
                plannedCommittedCents = 5700,
            ),
            venues = sharedVenues(),
            recipes = sharedRecipes(),
        ),
    )

    fun mayaHouseholdMom(): DemoPresetState {
        val baseline = IntentVector(
            homeCooking = 0.88f,
            socialDining = 0.18f,
            budgetSensitivity = 0.72f,
            householdCoordination = 0.92f,
            wasteUrgency = 0.82f,
            planningHorizon = 0.86f,
        )
        return DemoPresetState(
            id = "maya",
            label = "Maya (Mom of 4)",
            onboardingComplete = true,
            intentState = IntentState(
                baseline = baseline,
                contextWindow = ContextWindow.SUNDAY_PREP,
                confidence = 0.88f,
                provenance = listOf(
                    IntentProvenanceEntry(
                        id = "prov_seed_maya",
                        timestampLabel = "Onboarded",
                        source = SignalSource.ONBOARDING_BEAT,
                        summary = "Household of 4 w/ kids, Peanut allergy firewall, 85% cook-at-home",
                        deltas = emptyMap(),
                        previousBaseline = IntentVector(),
                        previousConfidence = 0.15f,
                        affectsSessionOnly = false,
                    ),
                ),
            ),
            graph = FoodGraphState(
                household = HouseholdProfile(
                    householdSize = 4,
                    hasKids = true,
                    hardAllergens = setOf(Allergen.PEANUT),
                    neighborhood = "Noe Valley",
                ),
                mealSlots = listOf(
                    MealSlot("mon_dinner", "Mon", "Sheet-Pan Chicken & Potatoes", MealMode.COOK, 40, 2200),
                    MealSlot("tue_dinner", "Tue", "Leftover Chicken Tacos", MealMode.LEFTOVERS, 12, 600),
                    MealSlot("wed_dinner", "Wed", "15m Crispy Gnocchi", MealMode.COOK, 15, 1400),
                    MealSlot("thu_dinner", "Thu", "Pesto Tortellini & Peas", MealMode.ASSEMBLY, 12, 1300),
                    MealSlot("fri_dinner", "Fri", "Homemade Pizza Night", MealMode.COOK, 30, 1600),
                ),
                inventory = listOf(
                    ProbabilisticInventoryItem("inv_spinach", "Baby Spinach", "Produce", 0.30f, 1, "certain"),
                    ProbabilisticInventoryItem("inv_chicken", "Chicken Thighs", "Meat", 0.38f, 2, "certain"),
                    ProbabilisticInventoryItem("inv_tortilla", "Corn Tortillas", "Bakery", 0.75f, 6, "likely"),
                    ProbabilisticInventoryItem("inv_olive_oil", "Olive Oil", "Pantry", 0.92f, 120, "certain"),
                ),
                shoppingList = listOf(
                    ShoppingListItem("shop_gnocchi", "Shelf-Stable Gnocchi", "Dry Goods", "2 packs", 598),
                    ShoppingListItem("shop_pizza", "Fresh Pizza Dough", "Bakery", "2 balls", 498),
                    ShoppingListItem("shop_berries", "Organic Strawberries", "Produce", "2 tubs", 898),
                    ShoppingListItem("shop_milk", "Whole Milk (1 gal)", "Dairy", "1 gal", 449),
                    ShoppingListItem("shop_spinach", "Baby Spinach", "Produce", "1 bag", 349, checked = true, pantryDeduped = true),
                ),
                budget = FoodBudgetEnvelope(
                    weeklyTargetCents = 24000,
                    grocerySpentCents = 9400,
                    diningSpentCents = 2400,
                    deliverySpentCents = 0,
                    plannedCommittedCents = 7100,
                ),
                venues = sharedVenues(),
                recipes = sharedRecipes(),
            ),
        )
    }

    fun devonUrbanDiner(): DemoPresetState {
        val baseline = IntentVector(
            homeCooking = 0.24f,
            socialDining = 0.88f,
            budgetSensitivity = 0.82f,
            householdCoordination = 0.12f,
            wasteUrgency = 0.28f,
            planningHorizon = 0.22f,
        )
        return DemoPresetState(
            id = "devon",
            label = "Devon (Social Diner)",
            onboardingComplete = true,
            intentState = IntentState(
                baseline = baseline,
                contextWindow = ContextWindow.FRIDAY_NIGHT_OUT,
                confidence = 0.86f,
                provenance = listOf(
                    IntentProvenanceEntry(
                        id = "prov_seed_devon",
                        timestampLabel = "Onboarded",
                        source = SignalSource.ONBOARDING_BEAT,
                        summary = "Solo urban diner, \$220/wk budget cap, 75% dining/takeout rhythm",
                        deltas = emptyMap(),
                        previousBaseline = IntentVector(),
                        previousConfidence = 0.15f,
                        affectsSessionOnly = false,
                    ),
                ),
            ),
            graph = FoodGraphState(
                household = HouseholdProfile(
                    householdSize = 1,
                    hasKids = false,
                    hardAllergens = emptySet(),
                    neighborhood = "Mission",
                ),
                mealSlots = listOf(
                    MealSlot("fri_dinner", "Fri", "Mission Tacos w/ Crew", MealMode.DINE_OUT, 0, 3200),
                    MealSlot("sat_dinner", "Sat", "Open Night Out", MealMode.DINE_OUT, 0, 4500),
                    MealSlot("mon_dinner", "Mon", "15m Sesame Rice Bowl", MealMode.COOK, 15, 650),
                ),
                inventory = listOf(
                    ProbabilisticInventoryItem("inv_eggs", "Pasture Eggs", "Dairy", 0.72f, 5, "certain"),
                    ProbabilisticInventoryItem("inv_rice", "Jasmine Rice", "Pantry", 0.95f, 180, "certain"),
                ),
                shoppingList = listOf(
                    ShoppingListItem("shop_chili", "Chili Crisp", "Pantry", "1 jar", 699),
                    ShoppingListItem("shop_scallions", "Scallions", "Produce", "1 bunch", 149),
                ),
                budget = FoodBudgetEnvelope(
                    weeklyTargetCents = 22000,
                    grocerySpentCents = 3400,
                    diningSpentCents = 10600,
                    deliverySpentCents = 2800,
                    plannedCommittedCents = 3200,
                ),
                venues = sharedVenues(),
                recipes = sharedRecipes(),
            ),
        )
    }

    fun hybridCouple(): DemoPresetState {
        val baseline = IntentVector(
            homeCooking = 0.58f,
            socialDining = 0.62f,
            budgetSensitivity = 0.66f,
            householdCoordination = 0.54f,
            wasteUrgency = 0.64f,
            planningHorizon = 0.56f,
        )
        return DemoPresetState(
            id = "couple",
            label = "Hybrid Couple",
            onboardingComplete = true,
            intentState = IntentState(
                baseline = baseline,
                contextWindow = ContextWindow.WEDNESDAY_RUSH,
                confidence = 0.80f,
            ),
            graph = FoodGraphState(
                household = HouseholdProfile(householdSize = 2, hasKids = false, hardAllergens = emptySet(), neighborhood = "Mission"),
                mealSlots = listOf(
                    MealSlot("wed_dinner", "Wed", "20m Tuscan Chicken Skillet", MealMode.COOK, 20, 1400),
                    MealSlot("thu_dinner", "Thu", "Leftover Skillet Bowls", MealMode.LEFTOVERS, 8, 200),
                    MealSlot("fri_dinner", "Fri", "Date Night — Ramen or Bistro", MealMode.DINE_OUT, 0, 5600),
                ),
                inventory = listOf(
                    ProbabilisticInventoryItem("inv_spinach", "Baby Spinach", "Produce", 0.35f, 2, "certain"),
                    ProbabilisticInventoryItem("inv_chicken", "Chicken Thighs", "Meat", 0.45f, 2, "certain"),
                ),
                shoppingList = listOf(
                    ShoppingListItem("shop_cream", "Heavy Cream", "Dairy", "1 pint", 429),
                    ShoppingListItem("shop_sourdough", "Country Sourdough", "Bakery", "1 loaf", 599),
                ),
                budget = FoodBudgetEnvelope(
                    weeklyTargetCents = 26000,
                    grocerySpentCents = 7800,
                    diningSpentCents = 6400,
                    deliverySpentCents = 1800,
                    plannedCommittedCents = 7200,
                ),
                venues = sharedVenues(),
                recipes = sharedRecipes(),
            ),
        )
    }

    fun sampleFridgeDiff(): PendingDiff = PendingDiff(
        diffId = "diff_fridge_1",
        type = DiffType.FRIDGE_SCAN,
        title = "Fridge Vision Scan Diff",
        subtitle = "Confirm inferred perishables before updating Food Graph:",
        items = listOf(
            DiffItem("fr_avocado", "2 Hass Avocados", "Produce • Est. ripe in 2 days", true),
            DiffItem("fr_cilantro", "Fresh Cilantro Bunch", "Produce • Freshness 0.55 • Use soon", true),
            DiffItem("fr_feta", "Greek Feta Block", "Dairy • Freshness 0.82 • Expires 9d", true),
            DiffItem("fr_leftover_rice", "Cooked Jasmine Rice", "Prepared • ~2 cups left", false),
        ),
    )

    fun sampleReceiptDiff(): PendingDiff = PendingDiff(
        diffId = "diff_receipt_1",
        type = DiffType.RECEIPT_OCR,
        title = "Trader Joe's Receipt OCR (\$84.20)",
        subtitle = "Updates SpendLedger + probabilistically restocks pantry:",
        items = listOf(
            DiffItem("rc_spend", "Log \$84.20 to Groceries Budget", "Reconciles weekly runway immediately", true),
            DiffItem("rc_salmon", "Wild Salmon Fillets (\$14.99)", "Meat/Seafood • Expires in 3 days", true),
            DiffItem("rc_gnocchi", "Cauliflower Gnocchi (\$3.49)", "Frozen • Checks off SmartChecklist", true),
            DiffItem("rc_berries", "Organic Strawberries (\$4.99)", "Produce • Checks off SmartChecklist", true),
        ),
    )
}

object ChefPromptInterpreter {
    fun interpret(rawPrompt: String): ParsedChefIntent {
        val lower = rawPrompt.lowercase()
        return when {
            "receipt" in lower || "trader joe" in lower -> ParsedChefIntent.OPEN_RECEIPT_DIFF
            "fridge" in lower || "scan" in lower -> ParsedChefIntent.OPEN_FRIDGE_DIFF
            "taco" in lower || "friend" in lower || "going out" in lower || "bar" in lower || "spot" in lower ->
                ParsedChefIntent.TACOS_WITH_FRIENDS
            "kid" in lower || "refused" in lower || "15" in lower || "sick" in lower || "fast" in lower ->
                ParsedChefIntent.KIDS_REFUSED_QUICK_PIVOT
            "spent" in lower || "overspent" in lower || "118" in lower || "broke" in lower ->
                ParsedChefIntent.OVERSPENT_DINING
            "cheap" in lower || "budget" in lower || "save" in lower ->
                ParsedChefIntent.BUDGET_TIGHTEN
            "spinach" in lower || "waste" in lower || "rescue" in lower || "healthy" in lower ->
                ParsedChefIntent.HEALTHY_FRIDGE_RESCUE
            else -> ParsedChefIntent.GENERAL_REBALANCE
        }
    }
}
