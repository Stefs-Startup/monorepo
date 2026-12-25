package com.pocketchef.demo.domain.model

enum class KitchenModuleType(
    val id: String,
    val displayName: String,
) {
    TONIGHT_PLAN("tonight_plan", "Tonight's Plan"),
    GROCERIES("groceries", "Grocery List"),
    PANTRY("pantry", "On Hand"),
    SPEND_PULSE("spend_pulse", "Weekly Spend"),
    DINING_SPOTS("dining_spots", "Saved Spots"),
    CHEF_NOTES("chef_notes", "Chef's Notes"),
}

data class ChefNote(
    val id: String,
    val title: String,
    val category: String,
    val summary: String,
    val bullets: List<String> = emptyList(),
)

data class LearnedFact(
    val id: String,
    val category: String,
    val summary: String,
    val allergen: Allergen? = null,
    val ingredientKey: String? = null,
    val clearsBudget: Boolean = false,
    val clearsHousehold: Boolean = false,
    val clearsFocus: Boolean = false,
)

data class CookStep(
    val id: String,
    val label: String,
    val detail: String,
    val done: Boolean = false,
)

data class ActiveCookPlan(
    val recipeId: String,
    val title: String,
    val meta: String,
    val steps: List<CookStep>,
    val missingItems: List<String>,
)

data class KitchenGroceryItem(
    val id: String,
    val name: String,
    val note: String,
    val checked: Boolean = false,
)

data class KitchenPantryItem(
    val id: String,
    val name: String,
    val note: String,
    val used: Boolean = false,
)

data class SpendEntry(
    val id: String,
    val label: String,
    val dollars: Int,
)

data class SavedSpot(
    val venueId: String,
    val name: String,
    val detail: String,
    val perPersonDollars: Int,
)

data class DeviceContext(
    val surface: String = "android",
    val supportsCamera: Boolean = true,
    val healthPlatform: String = "health_connect",
    val healthConnected: Boolean = false,
    val healthGoalSummary: String? = null,
    val healthSyncDeclined: Boolean = false,
)

data class RelationshipMemory(
    val learnedFacts: List<LearnedFact> = emptyList(),
    val householdNote: String? = null,
    val hardAllergens: Set<Allergen> = emptySet(),
    val focusStyle: String? = null,
    val weeklyBudgetDollars: Int? = null,
    val knownIngredients: List<KitchenPantryItem> = emptyList(),
    val activeCookPlan: ActiveCookPlan? = null,
    val groceryList: List<KitchenGroceryItem> = emptyList(),
    val spendEntries: List<SpendEntry> = emptyList(),
    val savedSpots: List<SavedSpot> = emptyList(),
    val culinaryNotes: List<ChefNote> = emptyList(),
    val graduatedModules: List<KitchenModuleType> = emptyList(),
    val declinedOffers: Set<KitchenModuleType> = emptySet(),
    val vetoedVenueIds: Set<String> = emptySet(),
    val preferQuietSpots: Boolean = false,
    val diningPriceCapDollars: Int? = null,
    val askedTopics: Set<String> = emptySet(),
    val userTurnCount: Int = 0,
    val deviceContext: DeviceContext? = null,
) {
    val totalSpentDollars: Int
        get() = spendEntries.sumOf { it.dollars }

    companion object {
        fun empty(): RelationshipMemory = RelationshipMemory()
    }
}
