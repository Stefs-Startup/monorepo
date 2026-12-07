package com.pocketchef.demo.domain.engine

import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.DiningVenue
import com.pocketchef.demo.domain.model.RecipeCandidate

object AllergenFirewall {
    fun filterSafeRecipes(
        recipes: List<RecipeCandidate>,
        hardAllergens: Set<Allergen>,
    ): List<RecipeCandidate> {
        if (hardAllergens.isEmpty()) return recipes
        return recipes.filter { recipe -> recipe.allergens.none { it in hardAllergens } }
    }

    fun filterSafeVenues(
        venues: List<DiningVenue>,
        hardAllergens: Set<Allergen>,
        vetoedVenueIds: Set<String> = emptySet(),
    ): List<DiningVenue> {
        val active = venues.filterNot { it.venueId in vetoedVenueIds }
        if (hardAllergens.isEmpty()) return active
        return active.filter { venue -> venue.allergens.none { it in hardAllergens } }
    }
}
