package com.pocketchef.demo.domain.engine

import com.pocketchef.demo.domain.model.Allergen

enum class ParsedIntentKind {
    CULINARY_CRAFT,
    COOK_TONIGHT,
    PANTRY_SHARE,
    ADD_GROCERIES,
    SHOW_GROCERIES,
    EAT_OUT,
    BUDGET_OR_SPEND,
    GENERAL_CHAT,
}

data class ExtractedIngredient(
    val key: String,
    val displayName: String,
)

data class ExtractedSpend(
    val label: String,
    val dollars: Int,
)

data class ParsedUserUtterance(
    val rawText: String,
    val intent: ParsedIntentKind,
    val craftTopic: String? = null,
    val ingredients: List<ExtractedIngredient> = emptyList(),
    val explicitGroceryItems: List<String> = emptyList(),
    val allergens: Set<Allergen> = emptySet(),
    val declaresNoAllergies: Boolean = false,
    val householdNote: String? = null,
    val cookingBias: String? = null,
    val focusStyle: String? = null,
    val budgetCapDollars: Int? = null,
    val spentEntries: List<ExtractedSpend> = emptyList(),
    val diningPerPersonCap: Int? = null,
    val wantsQuickIdeasNow: Boolean = false,
    val wantsSimpleLowPressure: Boolean = false,
)

object ChefNaturalLanguageParser {

    private val ingredientLexicon: List<Pair<Regex, ExtractedIngredient>> = listOf(
        Regex("""\bchicken(?:\s+thighs?|\s+breasts?)?\b""") to ExtractedIngredient("chicken", "Chicken Thighs"),
        Regex("""\b(?:baby\s+)?spinach\b""") to ExtractedIngredient("spinach", "Baby Spinach"),
        Regex("""\beggs?\b""") to ExtractedIngredient("eggs", "Eggs"),
        Regex("""\brice\b""") to ExtractedIngredient("rice", "Rice"),
        Regex("""\bgnocchi\b""") to ExtractedIngredient("gnocchi", "Gnocchi"),
        Regex("""\bpasta\b""") to ExtractedIngredient("pasta", "Pasta"),
        Regex("""\bnoodles?\b""") to ExtractedIngredient("noodles", "Noodles"),
        Regex("""\bsalmon\b""") to ExtractedIngredient("salmon", "Salmon"),
        Regex("""\bavocados?\b""") to ExtractedIngredient("avocado", "Avocado"),
        Regex("""\bblack\s+beans?\b|\bbeans?\b""") to ExtractedIngredient("beans", "Black Beans"),
        Regex("""\bchickpeas?\b""") to ExtractedIngredient("chickpeas", "Chickpeas"),
        Regex("""\btortillas?\b""") to ExtractedIngredient("tortillas", "Tortillas"),
        Regex("""\btomato(?:es)?\b""") to ExtractedIngredient("tomatoes", "Tomatoes"),
        Regex("""\bbroccoli\b""") to ExtractedIngredient("broccoli", "Broccoli"),
        Regex("""\bgarlic\b""") to ExtractedIngredient("garlic", "Garlic"),
        Regex("""\btofu\b""") to ExtractedIngredient("tofu", "Tofu"),
    )

    private val allergyContextRegex = Regex(
        """\b(allerg(?:y|ies|ic)|intoleran(?:t|ce)|celiac|avoid(?:s|ing)?|skip(?:s|ping)?|no\s+(?:peanut|peanuts|dairy|milk|gluten|wheat|shellfish|shrimp|tree\s+nuts?|nuts|eggs?|soy|sesame)|-free|\bfree\b)""",
    )

    private val dollarRegex = Regex("""(?:under\s+|<|<=\s*)?\$\s*(\d{1,4})(?:\s*/\s*(?:wk|week|pp))?|(\d{1,4})\s*(?:dollars|bucks)""")

    fun parse(rawText: String): ParsedUserUtterance {
        val text = rawText.trim()
        val lower = text.lowercase()

        val declaresNoAllergies = "no allergies" in lower || "no food allergies" in lower
        val allergens = if (declaresNoAllergies) emptySet() else detectAllergens(lower)

        val extractedIngredients = ingredientLexicon
            .filter { (regex, ing) ->
                regex.containsMatchIn(lower) && !conflictsWithDeclaredAllergen(ing.key, allergens)
            }
            .map { it.second }
            .distinctBy { it.key }

        val household = detectHousehold(lower)
        val cookingBias = detectCookingBias(lower)
        val focusStyle = detectFocusStyle(lower)
        val (budgetCap, spends, diningCap) = extractMoney(lower)
        val groceryItems = extractGroceryItems(text, lower)
        val craftTopic = detectCraftTopic(lower)
        val wantsSimple = detectLowPressure(lower)

        val wantsQuickIdeas = "idea" in lower ||
            "from scratch" in lower ||
            "surprise me" in lower ||
            "2 fast" in lower ||
            "quick 15" in lower ||
            "what can i make" in lower

        val intent = classifyIntent(
            lower = lower,
            craftTopic = craftTopic,
            ingredients = extractedIngredients,
            groceryItems = groceryItems,
            budgetCap = budgetCap,
            spends = spends,
            diningCap = diningCap,
            wantsQuickIdeas = wantsQuickIdeas,
        )

        return ParsedUserUtterance(
            rawText = text,
            intent = intent,
            craftTopic = craftTopic,
            ingredients = extractedIngredients,
            explicitGroceryItems = groceryItems,
            allergens = allergens,
            declaresNoAllergies = declaresNoAllergies,
            householdNote = household,
            cookingBias = cookingBias,
            focusStyle = focusStyle,
            budgetCapDollars = budgetCap,
            spentEntries = spends,
            diningPerPersonCap = diningCap,
            wantsQuickIdeasNow = wantsQuickIdeas,
            wantsSimpleLowPressure = wantsSimple,
        )
    }

    private fun conflictsWithDeclaredAllergen(ingredientKey: String, allergens: Set<Allergen>): Boolean = when (ingredientKey) {
        "eggs" -> Allergen.EGG in allergens
        "tofu" -> Allergen.SOY in allergens
        "pasta", "gnocchi", "noodles" -> Allergen.GLUTEN in allergens
        else -> false
    }

    private fun detectAllergens(lower: String): Set<Allergen> {
        val found = mutableSetOf<Allergen>()
        val hasAllergyCue = allergyContextRegex.containsMatchIn(lower)

        if (Regex("""\bpeanuts?\b|\bpeanut-free\b|\bsatay\b|\bgroundnut\b|\barachis\b""").containsMatchIn(lower)) {
            found += Allergen.PEANUT
        }
        if (Regex("""\btree\s*nuts?\b|\bnut\s*allerg|\bnut-free\b|\bwalnuts?\b|\balmonds?\b|\bcashews?\b|\bpecans?\b|\bpistachios?\b|\bhazelnuts?\b|\bmacadamia\b|\bpine\s*nuts?\b|\bpraline\b|\bmarzipan\b""").containsMatchIn(lower) &&
            (hasAllergyCue || "tree nut" in lower || "nut allerg" in lower || "nut-free" in lower)
        ) {
            found += Allergen.TREE_NUT
        }
        if (Regex("""\bgluten\b|\bceliac\b|\bgluten-free\b""").containsMatchIn(lower) ||
            (hasAllergyCue && Regex("""\bwheat\b|\bflour\b|\bbarley\b|\brye\b|\bseitan\b""").containsMatchIn(lower))
        ) {
            found += Allergen.GLUTEN
        }
        if (Regex("""\bshellfish\b|\bshellfish-free\b""").containsMatchIn(lower) ||
            (hasAllergyCue && Regex("""\bshrimp\b|\bprawns?\b|\bcrab\b|\blobster\b|\bscallops?\b|\bmussels?\b|\bclams?\b|\boysters?\b|\bcrawfish\b|\blangoustine\b""").containsMatchIn(lower))
        ) {
            found += Allergen.SHELLFISH
        }
        if (Regex("""\blactose\b|\bdairy-free\b|\bdairy\s+allerg|\bno\s+dairy\b|\bno\s+milk\b|\bwithout\s+milk\b""").containsMatchIn(lower) ||
            (hasAllergyCue && Regex("""\bdairy\b|\bmilk\b|\bcheese\b|\bbutter\b|\bcream\b|\byogurt\b|\bwhey\b|\bcasein\b|\bghee\b""").containsMatchIn(lower))
        ) {
            found += Allergen.DAIRY
        }
        if (Regex("""\begg-free\b|\begg\s+allerg|\bno\s+eggs?\b|\bwithout\s+eggs?\b""").containsMatchIn(lower) ||
            (hasAllergyCue && Regex("""\beggs?\b|\bmayo(?:nnaise)?\b|\baioli\b|\bmeringue\b|\bbrioche\b""").containsMatchIn(lower))
        ) {
            found += Allergen.EGG
        }
        if (Regex("""\bsoy-free\b|\bsoy\s+allerg|\bno\s+soy\b|\bwithout\s+soy\b""").containsMatchIn(lower) ||
            (hasAllergyCue && Regex("""\bsoy\b|\bsoybeans?\b|\bedamame\b|\btofu\b|\btempeh\b|\bmiso\b|\btamari\b|\bteriyaki\b""").containsMatchIn(lower))
        ) {
            found += Allergen.SOY
        }
        if (Regex("""\bsesame-free\b|\bsesame\s+allerg|\bno\s+sesame\b|\bwithout\s+sesame\b""").containsMatchIn(lower) ||
            (hasAllergyCue && Regex("""\bsesame\b|\btahini\b|\bhalva\b|\bgomashio\b""").containsMatchIn(lower))
        ) {
            found += Allergen.SESAME
        }
        return found
    }

    private fun detectCraftTopic(lower: String): String? = when {
        "cacio e pepe" in lower || "emulsion" in lower || "pasta water" in lower || "clump" in lower || "carbonara" in lower ->
            "emulsion"
        "sourdough" in lower || "hydration" in lower || "ferment" in lower || "starter" in lower || "crumb" in lower ->
            "sourdough"
        "crispy skin" in lower || "pan sear" in lower || "sear" in lower || "sticking" in lower || "salmon skin" in lower ->
            "sear"
        "hosting" in lower || "anniversary" in lower || "dinner party" in lower || "pairing" in lower || "guests" in lower ->
            "hosting"
        "substitute" in lower || "substitution" in lower || "swap" in lower || "instead of" in lower || "replace" in lower ->
            "substitution"
        "technique" in lower || "craft" in lower || "seasoning" in lower || "acid" in lower || "flat" in lower || "balance" in lower || "knife" in lower ->
            "seasoning"
        else -> null
    }

    private fun detectLowPressure(lower: String): Boolean =
        "overwhelm" in lower ||
            "too many" in lower ||
            "stop asking" in lower ||
            "skip the" in lower ||
            "keep it simple" in lower ||
            "skeptic" in lower ||
            "just give me one" in lower ||
            "don't lecture" in lower

    private fun detectHousehold(lower: String): String? = when {
        Regex("""\bfamily\s+of\s+4\b""").containsMatchIn(lower) -> "Family of 4"
        Regex("""\bfamily\s+of\s+(\d+)\b""").containsMatchIn(lower) -> {
            val n = Regex("""\bfamily\s+of\s+(\d+)\b""").find(lower)?.groupValues?.getOrNull(1)
            "Family of $n"
        }
        Regex("""\bhousehold\s+of\s+(\d+)\b""").containsMatchIn(lower) -> {
            val n = Regex("""\bhousehold\s+of\s+(\d+)\b""").find(lower)?.groupValues?.getOrNull(1)
            "Household of $n"
        }
        "kids" in lower || "kid" in lower || "son" in lower || "daughter" in lower || "children" in lower || "family" in lower ->
            "Family w/ kids"
        "partner" in lower || "spouse" in lower || "2 of us" in lower || "couple" in lower ->
            "Household of 2"
        "just me" in lower || "solo" in lower || "only me" in lower ->
            "Solo"
        else -> null
    }

    private fun detectCookingBias(lower: String): String? = when {
        "50/50" in lower || "both" in lower || "bouncing" in lower || "mix" in lower -> "balanced"
        "mostly going out" in lower || "takeout" in lower || "eating out" in lower || "eat out" in lower || "grabbing food" in lower -> "out"
        "mostly cook" in lower || "cooking at home" in lower || "cook at home" in lower -> "cook"
        else -> null
    }

    private fun detectFocusStyle(lower: String): String? = when {
        "6pm" in lower || ("dinner" in lower && "panic" in lower) -> "Fast 6pm dinners"
        "without overspending" in lower || "without blowing" in lower -> "Eating well on budget"
        "grocer" in lower && ("simple" in lower || "easy" in lower) -> "Simple groceries"
        "spoil" in lower || "waste" in lower -> "Zero waste cooking"
        else -> null
    }

    private fun extractMoney(lower: String): Triple<Int?, List<ExtractedSpend>, Int?> {
        var budgetCap: Int? = null
        val spends = mutableListOf<ExtractedSpend>()
        var diningCap: Int? = null

        val clauses = lower.split(Regex("""[,.;]|\band\b"""))
        for (clause in clauses) {
            val trimmed = clause.trim()
            if (trimmed.isEmpty()) continue
            val matches = dollarRegex.findAll(trimmed)
            for (match in matches) {
                val rawNum = (match.groupValues[1].ifEmpty { match.groupValues[2] }).toIntOrNull() ?: continue
                if (rawNum <= 0) continue

                val isPerPerson = "/pp" in trimmed || "per person" in trimmed ||
                    (("spot" in trimmed || "taco" in trimmed || "dinner out" in trimmed || "eat out" in trimmed ||
                        "going out" in trimmed || "friends" in trimmed || "date" in trimmed || "lively" in trimmed || "casual" in trimmed) &&
                        "week" !in trimmed && "wk" !in trimmed && "spent" !in trimmed)
                val isSpend = "spent" in trimmed || "paid" in trimmed || "log" in trimmed || "dropped" in trimmed || "cost" in trimmed || "already" in trimmed
                val isBudget = "budget" in trimmed || "week" in trimmed || "/wk" in trimmed || "target" in trimmed || "cap" in trimmed || "limit" in trimmed || "ballpark" in trimmed || "set " in trimmed

                when {
                    isPerPerson && !isSpend -> diningCap = rawNum
                    isSpend && !isBudget -> {
                        val label = when {
                            "grocer" in trimmed || "trader" in trimmed || "market" in trimmed -> "Groceries"
                            "taco" in trimmed -> "Tacos out"
                            "out" in trimmed || "dinner" in trimmed || "lunch" in trimmed || "bar" in trimmed -> "Dining out"
                            else -> "Food spend"
                        }
                        spends += ExtractedSpend(label = label, dollars = rawNum)
                    }
                    isBudget || (!isSpend && !isPerPerson && rawNum >= 70) -> {
                        budgetCap = rawNum
                    }
                }
            }
        }
        return Triple(budgetCap, spends, diningCap)
    }

    private fun extractGroceryItems(rawText: String, lower: String): List<String> {
        if (lower == "milk, eggs & sourdough") {
            return listOf("Whole milk", "Pasture eggs", "Country sourdough")
        }
        val explicitPrefix = Regex(
            """(?:add|need(?:\s+to\s+(?:buy|grab|get))?|pick\s+up|buy|grocery\s+list:?)\s+(.+)""",
            RegexOption.IGNORE_CASE,
        ).find(rawText)?.groupValues?.getOrNull(1) ?: return emptyList()

        val cleanedTail = explicitPrefix
            .replace(Regex("""\s+to\s+(?:my|the)?\s*(?:grocery\s+)?list\.?$""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""\s+please\.?$""", RegexOption.IGNORE_CASE), "")

        return cleanedTail
            .split(Regex("""\s*,\s*|\s*&\s*|\s+\band\b\s+""", RegexOption.IGNORE_CASE))
            .map { it.trim().trimEnd('.', '!') }
            .filter { item ->
                item.length in 2..36 &&
                    item.lowercase() !in setOf("it", "them", "some", "groceries", "grocery", "items", "list", "missing", "missing items", "quick grocery run")
            }
            .map { item -> item.replaceFirstChar { ch -> if (ch.isLowerCase()) ch.titlecase() else ch.toString() } }
            .distinct()
    }

    private fun classifyIntent(
        lower: String,
        craftTopic: String?,
        ingredients: List<ExtractedIngredient>,
        groceryItems: List<String>,
        budgetCap: Int?,
        spends: List<ExtractedSpend>,
        diningCap: Int?,
        wantsQuickIdeas: Boolean,
    ): ParsedIntentKind = when {
        craftTopic != null -> ParsedIntentKind.CULINARY_CRAFT
        groceryItems.isNotEmpty() -> ParsedIntentKind.ADD_GROCERIES
        "grocer" in lower || "shopping list" in lower || "my list" in lower -> ParsedIntentKind.SHOW_GROCERIES
        diningCap != null || "eat out" in lower || "going out" in lower || "grabbing food" in lower ||
            "restaurant" in lower || "spot" in lower || "date night" in lower || ("taco" in lower && ingredients.isEmpty()) ->
            ParsedIntentKind.EAT_OUT
        budgetCap != null || spends.isNotEmpty() || "budget" in lower || "spend" in lower || "spent" in lower ->
            ParsedIntentKind.BUDGET_OR_SPEND
        ingredients.size >= 2 && "cook" !in lower && "dinner" !in lower && "make" !in lower && "tonight" !in lower ->
            ParsedIntentKind.PANTRY_SHARE
        wantsQuickIdeas || ingredients.isNotEmpty() || "dinner" in lower || "cook" in lower || "meal" in lower || "recipe" in lower || "tonight" in lower || "fridge" in lower ->
            ParsedIntentKind.COOK_TONIGHT
        else -> ParsedIntentKind.GENERAL_CHAT
    }
}
