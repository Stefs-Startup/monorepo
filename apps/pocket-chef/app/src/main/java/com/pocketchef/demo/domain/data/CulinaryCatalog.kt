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
            missingStaples = listOf("Garlic cloves (1 head)", "Canned diced tomatoes", "Fresh lemon & oregano"),
            steps = listOf(
                CookStepTemplate("st_1", "Sear seasoned chicken", "Brown thigh pieces 6 min in olive oil until golden."),
                CookStepTemplate("st_2", "Simmer garlic & tomatoes", "Stir in crushed garlic & diced tomatoes for 5 min."),
                CookStepTemplate("st_3", "Wilt spinach to finish", "Fold in baby spinach 2 min off heat with fresh lemon."),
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
            missingStaples = listOf("Scallions", "Soy sauce", "Toasted sesame oil"),
            steps = listOf(
                CookStepTemplate("st_1", "Soft-scramble eggs", "Cook whisked eggs in hot oil 60 sec and push aside."),
                CookStepTemplate("st_2", "Crisp rice & greens", "Toss rice, chopped greens & garlic over high heat 5 min."),
                CookStepTemplate("st_3", "Season & bowl up", "Splash soy sauce + sesame oil and fold eggs back in."),
            ),
            allergens = setOf(Allergen.EGG, Allergen.SOY, Allergen.SESAME, Allergen.GLUTEN),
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
            recipeId = "rec_herb_chickpea_skillet",
            title = "16m Crispy Chickpea & Lemon Herb Rice",
            prepMinutes = 16,
            costPerServingDollars = 3,
            kidFriendly = true,
            matchTags = setOf("chickpeas", "rice", "spinach", "garlic", "quick", "cheap"),
            missingStaples = listOf("Canned chickpeas", "Lemon", "Fresh parsley"),
            steps = listOf(
                CookStepTemplate("st_1", "Blister drained chickpeas", "Sear patted-dry chickpeas in olive oil 5 min with garlic."),
                CookStepTemplate("st_2", "Toss greens & rice", "Stir in cooked rice & spinach until greens wilt."),
                CookStepTemplate("st_3", "Brighten off heat", "Finish with lemon zest, juice, and flaky salt."),
            ),
            allergens = emptySet(),
        ),
        RecipeCandidate(
            recipeId = "rec_cacio_e_pepe",
            title = "16m Silky Stovetop Cacio e Pepe",
            prepMinutes = 16,
            costPerServingDollars = 4,
            kidFriendly = true,
            matchTags = setOf("pasta", "cheese", "quick", "cheap"),
            missingStaples = listOf("Spaghetti or tonnarelli", "Aged Pecorino Romano", "Whole black peppercorns"),
            steps = listOf(
                CookStepTemplate("st_1", "Toast cracked pepper", "Bloom coarse black pepper in dry skillet 45 sec; reserve 1 cup starchy pasta water."),
                CookStepTemplate("st_2", "Cool pan off heat", "Transfer al dente pasta with 1/2 cup pasta water and wait 20 sec off the burner."),
                CookStepTemplate("st_3", "Emulsify Pecorino slowly", "Shower finely grated Pecorino while tossing vigorously until glossy."),
            ),
            allergens = setOf(Allergen.GLUTEN, Allergen.DAIRY),
        ),
        RecipeCandidate(
            recipeId = "rec_peanut_noodles",
            title = "12m Sesame Peanut Crunch Noodles",
            prepMinutes = 12,
            costPerServingDollars = 3,
            kidFriendly = false,
            matchTags = setOf("noodles", "pasta", "quick", "cheap"),
            missingStaples = listOf("Wheat noodles", "Peanut butter", "Toasted sesame oil"),
            steps = listOf(
                CookStepTemplate("st_1", "Boil noodles", "Cook noodles 6 min, reserving 1/4 cup pasta water."),
                CookStepTemplate("st_2", "Whisk creamy sauce", "Stir peanut butter, soy sauce, sesame oil, vinegar & noodle water."),
                CookStepTemplate("st_3", "Toss & chill or serve warm", "Coat noodles and crown with crisp cucumbers."),
            ),
            allergens = setOf(Allergen.PEANUT, Allergen.GLUTEN, Allergen.SESAME, Allergen.SOY),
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
            allergens = setOf(Allergen.GLUTEN, Allergen.SOY, Allergen.SESAME),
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
            venueId = "ven_harvest_table",
            name = "Market Table Kitchen",
            neighborhood = "Inner Sunset",
            cuisine = "Wood-Fired Citrus & Veg",
            avgPerPersonDollars = 31,
            vibeLabel = "Relaxed • Neighborhood",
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
            allergens = setOf(Allergen.PEANUT, Allergen.SHELLFISH, Allergen.SOY),
        ),
        DiningVenue(
            venueId = "ven_osteria_verde",
            name = "Osteria Verde",
            neighborhood = "Northside",
            cuisine = "Fresh Pasta",
            avgPerPersonDollars = 44,
            vibeLabel = "Warm • Date Night",
            isQuiet = true,
            allergens = setOf(Allergen.DAIRY, Allergen.GLUTEN, Allergen.EGG),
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
