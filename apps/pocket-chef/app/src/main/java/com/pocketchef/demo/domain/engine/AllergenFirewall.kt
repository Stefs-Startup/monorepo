package com.pocketchef.demo.domain.engine

import com.pocketchef.demo.domain.a2ui.A2UiComponentDef
import com.pocketchef.demo.domain.a2ui.A2UiServerEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiWireCodec
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.DiningVenue
import com.pocketchef.demo.domain.model.RecipeCandidate
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

data class AllergenLeakViolation(
    val allergen: Allergen,
    val matchedKeyword: String,
    val surfaceId: String,
    val context: String,
)

data class AllergenWireAuditResult(
    val safe: Boolean,
    val violations: List<AllergenLeakViolation> = emptyList(),
)

object AllergenFirewall {

    private val clauseBreakRegex = Regex("""[,.;:!?()\n—]""")
    private val wordTokenRegex = Regex("""[a-z0-9-]+""")

    private val plantButterPrefixes = setOf("peanut", "almond", "cashew", "sunflower", "coconut", "cocoa", "shea", "plant", "apple", "olive")
    private val plantMilkPrefixes = setOf("oat", "coconut", "almond", "soy", "rice", "hemp", "pea")
    private val plantCreamPrefixes = setOf("coconut", "oat", "cashew", "soy")
    private val noExclusionFollowers = setOf("problem", "worries", "worry", "need", "rush", "fuss")

    private val prefixNegationTokens = setOf(
        "no",
        "without",
        "avoid",
        "avoiding",
        "avoided",
        "skip",
        "skipping",
        "skipped",
        "exclude",
        "excluding",
        "excluded",
        "block",
        "blocking",
        "blocked",
        "never",
        "zero",
        "not",
        "non",
        "allergic",
        "allergy",
        "allergies",
        "intolerance",
        "intolerant",
        "safety",
        "lock",
        "filter",
        "filtered",
        "filtering",
    )

    private val suffixAllowanceRegex = Regex(
        """^(?:-?free|\s+(?:free|allergy|allergies|allergic|intolerance|intolerant|blocked|excluded|filtered|safety|lock))\b""",
    )

    private val auditedComponentTypes = setOf(
        "ChefBubble",
        "ActionStepCard",
        "ChoiceDeckCard",
        "GroceryListCard",
        "PantryNoteCard",
        "DiningSpotsCard",
        "CulinaryNoteCard",
        "QuickReplies",
        "GraduationOfferCard",
        "EmptyKitchenCard",
    )

    private val skippedPropKeys = setOf(
        "id",
        "component",
        "children",
        "moduleId",
        "noteId",
        "recipeId",
        "venueId",
        "action",
        "actionName",
        "mode",
        "catalogId",
        "surfaceId",
        "canRemove",
        "vetoEnabled",
        "saved",
        "accepted",
    )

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

    fun inspectWireFrames(
        frames: List<String>,
        hardAllergens: Set<Allergen>,
    ): AllergenWireAuditResult {
        if (hardAllergens.isEmpty() || frames.isEmpty()) {
            return AllergenWireAuditResult(safe = true)
        }

        val violations = mutableListOf<AllergenLeakViolation>()
        for (rawFrame in frames) {
            val envelope = A2UiWireCodec.decodeServerEnvelope(rawFrame).getOrNull() ?: continue
            val texts = mutableListOf<String>()
            when (envelope) {
                is A2UiServerEnvelope.CreateSurface -> {
                    envelope.components.forEach { collectComponentTexts(it, texts) }
                    envelope.dataModel?.let { collectDataModelTexts(it, parentKey = "", out = texts) }
                }
                is A2UiServerEnvelope.UpdateComponents -> {
                    envelope.components.forEach { collectComponentTexts(it, texts) }
                }
                is A2UiServerEnvelope.UpdateDataModel -> {
                    if (!envelope.path.startsWith("/graduate")) {
                        collectDataModelTexts(envelope.value, parentKey = envelope.path, out = texts)
                    }
                }
                is A2UiServerEnvelope.DeleteSurface -> Unit
            }

            for (text in texts) {
                inspectText(text, envelope.surfaceId, hardAllergens, violations)
            }
        }

        return AllergenWireAuditResult(
            safe = violations.isEmpty(),
            violations = violations,
        )
    }

    fun containsUnsafeAllergen(text: String, hardAllergens: Set<Allergen>): Boolean {
        if (hardAllergens.isEmpty() || text.isBlank()) return false
        val found = mutableListOf<AllergenLeakViolation>()
        inspectText(text, "inline", hardAllergens, found)
        return found.isNotEmpty()
    }

    private fun inspectText(
        text: String,
        surfaceId: String,
        hardAllergens: Set<Allergen>,
        out: MutableList<AllergenLeakViolation>,
    ) {
        val lower = text.lowercase()
        for (allergen in hardAllergens) {
            for (keyword in allergen.keywords) {
                val pattern = Regex("""\b${Regex.escape(keyword)}\b""")
                for (match in pattern.findAll(lower)) {
                    val start = match.range.first
                    val end = match.range.last + 1
                    if (!isNegatedMatch(lower, start, end, allergen, keyword)) {
                        out += AllergenLeakViolation(
                            allergen = allergen,
                            matchedKeyword = keyword,
                            surfaceId = surfaceId,
                            context = text.take(120),
                        )
                        return
                    }
                }
            }
        }
    }

    private fun isNegatedMatch(
        lower: String,
        startIndex: Int,
        endIndex: Int,
        allergen: Allergen,
        keyword: String,
    ): Boolean {
        val suffix = lower.substring(endIndex).take(20)
        if (suffixAllowanceRegex.containsMatchIn(suffix)) {
            return true
        }

        val prefixRaw = lower.substring(0, startIndex).takeLast(56)
        val lastClauseSplit = clauseBreakRegex.findAll(prefixRaw).lastOrNull()?.range?.last
        val sameClause = if (lastClauseSplit != null) {
            prefixRaw.substring(lastClauseSplit + 1)
        } else {
            prefixRaw
        }

        val tokens = wordTokenRegex.findAll(sameClause).map { it.value }.toList()
        val immediatePrev = tokens.lastOrNull()
        if (allergen == Allergen.DAIRY && immediatePrev != null) {
            if (keyword == "butter" && immediatePrev in plantButterPrefixes) return true
            if (keyword == "milk" && immediatePrev in plantMilkPrefixes) return true
            if (keyword == "cream" && immediatePrev in plantCreamPrefixes) return true
        }

        val window = tokens.takeLast(4)
        for (i in window.indices) {
            val tok = window[i]
            if (tok !in prefixNegationTokens) continue
            if (tok == "no") {
                val follower = window.getOrNull(i + 1)
                if (follower != null && follower in noExclusionFollowers) continue
            }
            return true
        }
        val freeIdx = window.indexOf("free")
        if (freeIdx >= 0 && freeIdx + 1 < window.size && (window[freeIdx + 1] == "of" || window[freeIdx + 1] == "from")) {
            return true
        }
        return false
    }

    private fun collectComponentTexts(component: A2UiComponentDef, out: MutableList<String>) {
        if (component.component !in auditedComponentTypes) return
        component.props.forEach { (key, value) ->
            if (key !in skippedPropKeys) {
                collectJsonTexts(value, parentKey = key, out = out)
            }
        }
    }

    private fun collectDataModelTexts(element: JsonElement, parentKey: String, out: MutableList<String>) {
        collectJsonTexts(element, parentKey = parentKey, out = out)
    }

    private fun collectJsonTexts(element: JsonElement, parentKey: String, out: MutableList<String>) {
        when (element) {
            is JsonPrimitive -> {
                if (element.isString) {
                    val content = element.contentOrNull.orEmpty()
                    if (content.isNotBlank() && parentKey !in skippedPropKeys && !content.startsWith("/")) {
                        out += content
                    }
                }
            }
            is JsonArray -> element.forEach { collectJsonTexts(it, parentKey = parentKey, out = out) }
            is JsonObject -> {
                if ("@path" in element && element.size == 1) return
                element.forEach { (k, v) ->
                    if (k !in skippedPropKeys && k != "graduate") {
                        collectJsonTexts(v, parentKey = k, out = out)
                    }
                }
            }
        }
    }
}
