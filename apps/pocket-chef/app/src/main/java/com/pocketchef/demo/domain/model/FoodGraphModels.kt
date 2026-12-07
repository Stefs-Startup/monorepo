package com.pocketchef.demo.domain.model

enum class Allergen(
    val label: String,
    val foodOnIri: String,
) {
    PEANUT("Peanut", "FOODON_03302220"),
    DAIRY("Dairy", "FOODON_03302116"),
    GLUTEN("Gluten", "FOODON_03411521"),
    SHELLFISH("Shellfish", "FOODON_03411433"),
    TREE_NUT("Tree Nut", "FOODON_03304954"),
}

enum class MealMode(val label: String) {
    COOK("Cook"),
    LEFTOVERS("Leftovers"),
    ASSEMBLY("Quick Assembly"),
    DINE_OUT("Dine Out"),
    DELIVERY("Delivery"),
}

enum class FreshnessTier(val label: String) {
    CERTAIN_FRESH("Fresh"),
    USE_SOON("Use Soon"),
    EXPIRING_TODAY("Urgent"),
    DEPLETED("Used"),
}

data class MealSlot(
    val slotId: String,
    val dayLabel: String,
    val title: String,
    val mode: MealMode,
    val prepMinutes: Int,
    val estimatedCostCents: Int,
    val pinned: Boolean = false,
    val allergens: Set<Allergen> = emptySet(),
)

data class ProbabilisticInventoryItem(
    val itemId: String,
    val name: String,
    val aisle: String,
    val freshnessScore: Float,
    val expiresInDays: Int,
    val confidenceTier: String,
    val allergens: Set<Allergen> = emptySet(),
) {
    val freshnessTier: FreshnessTier
        get() = when {
            freshnessScore <= 0.05f -> FreshnessTier.DEPLETED
            expiresInDays <= 1 -> FreshnessTier.EXPIRING_TODAY
            expiresInDays <= 3 -> FreshnessTier.USE_SOON
            else -> FreshnessTier.CERTAIN_FRESH
        }
}

data class ShoppingListItem(
    val itemId: String,
    val name: String,
    val aisle: String,
    val quantity: String,
    val estimatedCostCents: Int,
    val checked: Boolean = false,
    val pantryDeduped: Boolean = false,
)

data class FoodBudgetEnvelope(
    val weeklyTargetCents: Int,
    val grocerySpentCents: Int,
    val diningSpentCents: Int,
    val deliverySpentCents: Int,
    val plannedCommittedCents: Int,
) {
    val actualSpentCents: Int
        get() = grocerySpentCents + diningSpentCents + deliverySpentCents

    val remainingRunwayCents: Int
        get() = weeklyTargetCents - actualSpentCents - plannedCommittedCents

    val utilizationRatio: Float
        get() = if (weeklyTargetCents <= 0) 1f else (actualSpentCents + plannedCommittedCents).toFloat() / weeklyTargetCents.toFloat()
}

data class DiningVenue(
    val venueId: String,
    val name: String,
    val neighborhood: String,
    val cuisine: String,
    val avgPerPersonCents: Int,
    val vibeTag: String,
    val openNow: Boolean,
    val matchScore: Int,
    val allergens: Set<Allergen> = emptySet(),
    val vetoed: Boolean = false,
)

data class RecipeCandidate(
    val recipeId: String,
    val title: String,
    val prepMinutes: Int,
    val costPerServingCents: Int,
    val usesExpiringItems: List<String>,
    val kidFriendly: Boolean,
    val allergens: Set<Allergen> = emptySet(),
)

enum class DiffType {
    FRIDGE_SCAN,
    RECEIPT_OCR,
    PLAN_REBALANCE,
}

data class DiffItem(
    val id: String,
    val label: String,
    val detail: String,
    val selectedByDefault: Boolean = true,
)

data class PendingDiff(
    val diffId: String,
    val type: DiffType,
    val title: String,
    val subtitle: String,
    val items: List<DiffItem>,
)

data class HouseholdProfile(
    val householdSize: Int = 1,
    val hasKids: Boolean = false,
    val hardAllergens: Set<Allergen> = emptySet(),
    val neighborhood: String = "Mission",
)

data class TradeoffNudge(
    val nudgeId: String,
    val title: String,
    val body: String,
    val accent: String, // "green" | "blue" | "amber"
    val actionLabel: String,
    val actionType: String, // "RESCUE_PRODUCE" | "COOK_RECOVERY" | "QUICK_SWAP"
)

data class FoodGraphState(
    val household: HouseholdProfile,
    val mealSlots: List<MealSlot>,
    val inventory: List<ProbabilisticInventoryItem>,
    val shoppingList: List<ShoppingListItem>,
    val budget: FoodBudgetEnvelope,
    val venues: List<DiningVenue>,
    val recipes: List<RecipeCandidate>,
    val dismissedNudgeIds: Set<String> = emptySet(),
)
