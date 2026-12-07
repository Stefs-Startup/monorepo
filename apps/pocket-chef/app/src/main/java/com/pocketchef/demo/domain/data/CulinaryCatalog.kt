package com.pocketchef.demo.domain.data

import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.CookStepTemplate
import com.pocketchef.demo.domain.model.DiningVenue
import com.pocketchef.demo.domain.model.RecipeCandidate

/**
 * Reference culinary knowledge only (never preloaded into user memory on Day 1).
 */
object CulinaryCatalog {

    val recipes: List<RecipeCandidate> = listOf(
        RecipeCandidate(
            recipeId = "rec_tuscan_skillet",
            title = "20m One-Pan Chicken & Spinach Skillet",
            prepMinutes = 20,
            costPerServingDollars = 5,
            kidFriendly = true,
            matchTags = setOf("chicken", "spinach", "garlic", "tomatoes", "quick"),
            missingStaples = listOf("Garlic cloves (1 head)", "Canned diced tomatoes", "Parmesan or lemon"),
            steps = listOf(
                CookStepTemplate("st_1", "Sear seasoned chicken", "Brown thigh pieces 6 min in olive oil until golden."),
                CookStepTemplate("st_2", "Simmer garlic & tomatoes", "Stir in crushed garlic & diced tomatoes for 5 min."),
                CookStepTemplate("st_3", "Wilt spinach to finish", "Fold in baby spinach 2 min off heat and serve warm."),
            ),
            allergens = emptySet(),
        ),
        RecipeCandidate(
            recipeId = "rec_egg_fried_rice",
            title = "12m Garlic Egg & Veg Rice Bowl",
            prepMinutes = 12,
            costPerServingDollars = 3,
            kidFriendly = true,
            matchTags = setOf("eggs", "rice", "spinach", "garlic", "broccoli", "quick", "cheap"),
            missingStaples = listOf("Scallions", "Soy sauce or tamari"),
            steps = listOf(
                CookStepTemplate("st_1", "Soft-scramble eggs", "Cook whisked eggs in hot oil 60 sec and push aside."),
                CookStepTemplate("st_2", "Crisp rice & greens", "Toss rice, chopped greens & garlic over high heat 5 min."),
                CookStepTemplate("st_3", "Season & bowl up", "Splash soy sauce + sesame oil and fold eggs back in."),
            ),
            allergens = emptySet(),
        ),
        RecipeCandidate(
            recipeId = "rec_sheet_gnocchi",
            title = "15m Crispy Sheet-Pan Gnocchi & Greens",
            prepMinutes = 15,
            costPerServingDollars = 4,
            kidFriendly = true,
            matchTags = setOf("gnocchi", "pasta", "tomatoes", "spinach", "quick", "cheap"),
            missingStaples = listOf("Shelf-stable gnocchi", "Cherry tomatoes", "Olive oil"),
            steps = listOf(
                CookStepTemplate("st_1", "Toss straight onto sheet pan", "Coat gnocchi & halved tomatoes in oil, salt, pepper."),
                CookStepTemplate("st_2", "Roast at 425°F", "Bake 12 min until gnocchi puff crisp and tomatoes blister."),
                CookStepTemplate("st_3", "Fold greens on hot pan", "Toss spinach right on the pan so residual heat wilts it."),
            ),
            allergens = setOf(Allergen.GLUTEN),
        ),
        RecipeCandidate(
            recipeId = "rec_black_bean_tacos",
            title = "15m Crispy Skillet Bean & Avocado Tacos",
            prepMinutes = 15,
            costPerServingDollars = 4,
            kidFriendly = true,
            matchTags = setOf("beans", "tortillas", "avocado", "garlic", "quick", "cheap"),
            missingStaples = listOf("Corn tortillas", "Black beans (1 can)", "Lime"),
            steps = listOf(
                CookStepTemplate("st_1", "Simmer spiced beans", "Warm smashed black beans with cumin & garlic 5 min."),
                CookStepTemplate("st_2", "Char corn tortillas", "Toast tortillas 30 sec per side in a dry skillet."),
                CookStepTemplate("st_3", "Assemble with fresh squeeze", "Top with avocado, greens, and fresh lime juice."),
            ),
            allergens = emptySet(),
        ),
        RecipeCandidate(
            recipeId = "rec_garlic_salmon_rice",
            title = "18m Pan-Glazed Salmon & Jasmine Bowls",
            prepMinutes = 18,
            costPerServingDollars = 8,
            kidFriendly = true,
            matchTags = setOf("salmon", "rice", "broccoli", "spinach", "garlic"),
            missingStaples = listOf("Salmon fillets", "Jasmine rice", "Honey & ginger"),
            steps = listOf(
                CookStepTemplate("st_1", "Start quick rice", "Rinse & simmer rice or warm leftover grains 12 min."),
                CookStepTemplate("st_2", "Sear salmon skin-side", "Cook 4 min skin down, flip 3 min with garlic glaze."),
                CookStepTemplate("st_3", "Steam greens beside pan", "Toss broccoli/spinach with pan juices and serve."),
            ),
            allergens = emptySet(),
        ),
        RecipeCandidate(
            recipeId = "rec_peanut_noodles",
            title = "12m Sesame Peanut Crunch Noodles",
            prepMinutes = 12,
            costPerServingDollars = 3,
            kidFriendly = false,
            matchTags = setOf("noodles", "pasta", "quick", "cheap"),
            missingStaples = listOf("Wheat noodles", "Peanut butter", "Cucumbers"),
            steps = listOf(
                CookStepTemplate("st_1", "Boil noodles", "Cook noodles 6 min, reserving 1/4 cup pasta water."),
                CookStepTemplate("st_2", "Whisk creamy sauce", "Stir peanut butter, vinegar, garlic & splash of noodle water."),
                CookStepTemplate("st_3", "Toss & chill or serve warm", "Coat noodles and crown with crisp vegetables."),
            ),
            allergens = setOf(Allergen.PEANUT, Allergen.GLUTEN),
        ),
    )

    val venues: List<DiningVenue> = listOf(
        DiningVenue(
            venueId = "ven_tacos_del_sol",
            name = "La Palma Street Tacos",
            neighborhood = "Mission",
            cuisine = "Handmade Masa Tacos",
            avgPerPersonDollars = 21,
            vibeLabel = "Lively • Casual",
            isQuiet = false,
            allergens = emptySet(),
        ),
        DiningVenue(
            venueId = "ven_dumpling_nook",
            name = "Little Broth & Noodle Nook",
            neighborhood = "Central",
            cuisine = "Hand-Pulled Noodles",
            avgPerPersonDollars = 24,
            vibeLabel = "Cozy • Easy Sit-Down",
            isQuiet = true,
            allergens = setOf(Allergen.GLUTEN),
        ),
        DiningVenue(
            venueId = "ven_roast_bowl",
            name = "Hearth Kitchen & Bowls",
            neighborhood = "Midtown",
            cuisine = "Seasonal Plates",
            avgPerPersonDollars = 26,
            vibeLabel = "Calm • Quick Counter",
            isQuiet = true,
            allergens = emptySet(),
        ),
        DiningVenue(
            venueId = "ven_satay_corner",
            name = "Baan Satay Grill",
            neighborhood = "Downtown",
            cuisine = "Thai Skewers & Curries",
            avgPerPersonDollars = 28,
            vibeLabel = "Lively • Share Plates",
            isQuiet = false,
            allergens = setOf(Allergen.PEANUT),
        ),
        DiningVenue(
            venueId = "ven_osteria_verde",
            name = "Osteria Verde",
            neighborhood = "Northside",
            cuisine = "Fresh Pasta",
            avgPerPersonDollars = 44,
            vibeLabel = "Warm • Date Night",
            isQuiet = true,
            allergens = setOf(Allergen.DAIRY, Allergen.GLUTEN),
        ),
        DiningVenue(
            venueId = "ven_bistro_lumen",
            name = "Bistro Lumen",
            neighborhood = "Valencia",
            cuisine = "Californian Bistro",
            avgPerPersonDollars = 54,
            vibeLabel = "Quiet • Splurge",
            isQuiet = true,
            allergens = setOf(Allergen.TREE_NUT, Allergen.DAIRY),
        ),
    )
}
