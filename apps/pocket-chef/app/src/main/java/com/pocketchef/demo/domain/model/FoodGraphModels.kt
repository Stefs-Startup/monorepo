package com.pocketchef.demo.domain.model

enum class Allergen(
    val label: String,
    val keywords: Set<String>,
) {
    PEANUT("Peanut", setOf("peanut", "peanuts", "satay")),
    DAIRY("Dairy", setOf("dairy", "lactose", "milk", "cheese", "butter", "cream")),
    GLUTEN("Gluten", setOf("gluten", "celiac", "wheat")),
    SHELLFISH("Shellfish", setOf("shellfish", "shrimp", "crab", "lobster")),
    TREE_NUT("Tree Nut", setOf("tree nut", "tree nuts", "almond", "walnut", "cashew", "pecan")),
}

enum class VetoReason(val label: String) {
    TOO_PRICEY("Too pricey"),
    TOO_NOISY("Too noisy"),
    NOT_IN_MOOD("Different vibe"),
}

data class CookStepTemplate(
    val id: String,
    val label: String,
    val detail: String,
)

data class RecipeCandidate(
    val recipeId: String,
    val title: String,
    val prepMinutes: Int,
    val costPerServingDollars: Int,
    val kidFriendly: Boolean,
    val matchTags: Set<String>,
    val missingStaples: List<String>,
    val steps: List<CookStepTemplate>,
    val allergens: Set<Allergen> = emptySet(),
)

data class DiningVenue(
    val venueId: String,
    val name: String,
    val neighborhood: String,
    val cuisine: String,
    val avgPerPersonDollars: Int,
    val vibeLabel: String,
    val isQuiet: Boolean = false,
    val allergens: Set<Allergen> = emptySet(),
)
