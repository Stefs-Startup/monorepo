package com.pocketchef.demo.data

import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.model.ActiveCookPlan
import com.pocketchef.demo.domain.model.AgentBehaviorPolicy
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.ChefNote
import com.pocketchef.demo.domain.model.CookStep
import com.pocketchef.demo.domain.model.DeviceContext
import com.pocketchef.demo.domain.model.ImplicitSignalEvent
import com.pocketchef.demo.domain.model.KitchenGroceryItem
import com.pocketchef.demo.domain.model.KitchenModuleType
import com.pocketchef.demo.domain.model.KitchenPantryItem
import com.pocketchef.demo.domain.model.LearnedFact
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.SavedSpot
import com.pocketchef.demo.domain.model.SpendEntry
import com.pocketchef.demo.domain.model.TurnEvalMeta
import com.pocketchef.demo.domain.model.TurnFeedbackSubmission
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

typealias DeviceContextWire = DeviceContext

data class RemoteSessionSnapshot(
    val sessionId: String,
    val memory: RelationshipMemory,
    val policy: AgentBehaviorPolicy,
    val policyRevision: Int,
    val turnCount: Int,
)

object RemoteMemoryCodec {

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    fun encodeMemory(memory: RelationshipMemory): String =
        json.encodeToString(JsonObject.serializer(), memoryToJson(memory))

    fun decodeMemorySafe(rawJson: String): Result<RelationshipMemory> = runCatching {
        val obj = json.parseToJsonElement(rawJson).jsonObject
        jsonToMemory(obj)
    }

    fun memoryToJson(memory: RelationshipMemory): JsonObject = buildJsonObject {
        put("learnedFacts", buildJsonArray {
            memory.learnedFacts.forEach { fact ->
                add(buildJsonObject {
                    put("id", fact.id)
                    put("category", fact.category)
                    put("summary", fact.summary)
                    fact.allergen?.let { put("allergen", it.name) }
                    fact.ingredientKey?.let { put("ingredientKey", it) }
                    put("clearsBudget", fact.clearsBudget)
                    put("clearsHousehold", fact.clearsHousehold)
                    put("clearsFocus", fact.clearsFocus)
                })
            }
        })
        if (memory.householdNote != null) put("householdNote", memory.householdNote) else put("householdNote", JsonNull)
        put("hardAllergens", buildJsonArray {
            memory.hardAllergens.forEach { add(JsonPrimitive(it.name)) }
        })
        if (memory.focusStyle != null) put("focusStyle", memory.focusStyle) else put("focusStyle", JsonNull)
        if (memory.weeklyBudgetDollars != null) put("weeklyBudgetDollars", memory.weeklyBudgetDollars) else put("weeklyBudgetDollars", JsonNull)
        put("knownIngredients", buildJsonArray {
            memory.knownIngredients.forEach { item ->
                add(buildJsonObject {
                    put("id", item.id)
                    put("name", item.name)
                    put("note", item.note)
                    put("used", item.used)
                })
            }
        })
        if (memory.activeCookPlan != null) {
            val plan = memory.activeCookPlan
            put("activeCookPlan", buildJsonObject {
                put("recipeId", plan.recipeId)
                put("title", plan.title)
                put("meta", plan.meta)
                put("steps", buildJsonArray {
                    plan.steps.forEach { s ->
                        add(buildJsonObject {
                            put("id", s.id)
                            put("label", s.label)
                            put("detail", s.detail)
                            put("done", s.done)
                        })
                    }
                })
                put("missingItems", buildJsonArray {
                    plan.missingItems.forEach { add(JsonPrimitive(it)) }
                })
            })
        } else {
            put("activeCookPlan", JsonNull)
        }
        put("groceryList", buildJsonArray {
            memory.groceryList.forEach { item ->
                add(buildJsonObject {
                    put("id", item.id)
                    put("name", item.name)
                    put("note", item.note)
                    put("checked", item.checked)
                })
            }
        })
        put("spendEntries", buildJsonArray {
            memory.spendEntries.forEach { sp ->
                add(buildJsonObject {
                    put("id", sp.id)
                    put("label", sp.label)
                    put("dollars", sp.dollars)
                })
            }
        })
        put("savedSpots", buildJsonArray {
            memory.savedSpots.forEach { sp ->
                add(buildJsonObject {
                    put("venueId", sp.venueId)
                    put("name", sp.name)
                    put("detail", sp.detail)
                    put("perPersonDollars", sp.perPersonDollars)
                })
            }
        })
        put("culinaryNotes", buildJsonArray {
            memory.culinaryNotes.forEach { note ->
                add(buildJsonObject {
                    put("id", note.id)
                    put("title", note.title)
                    put("category", note.category)
                    put("summary", note.summary)
                    put("bullets", buildJsonArray { note.bullets.forEach { add(JsonPrimitive(it)) } })
                })
            }
        })
        put("graduatedModules", buildJsonArray {
            memory.graduatedModules.forEach { add(JsonPrimitive(it.id)) }
        })
        put("declinedOffers", buildJsonArray {
            memory.declinedOffers.forEach { add(JsonPrimitive(it.id)) }
        })
        put("vetoedVenueIds", buildJsonArray {
            memory.vetoedVenueIds.forEach { add(JsonPrimitive(it)) }
        })
        put("preferQuietSpots", memory.preferQuietSpots)
        if (memory.diningPriceCapDollars != null) put("diningPriceCapDollars", memory.diningPriceCapDollars) else put("diningPriceCapDollars", JsonNull)
        put("askedTopics", buildJsonArray {
            memory.askedTopics.forEach { add(JsonPrimitive(it)) }
        })
        put("userTurnCount", memory.userTurnCount)
        memory.deviceContext?.let { dc ->
            put("deviceContext", deviceContextToJson(dc))
        }
    }

    fun deviceContextToJson(dc: DeviceContext): JsonObject = buildJsonObject {
        put("surface", dc.surface)
        put("supportsCamera", dc.supportsCamera)
        put("healthPlatform", dc.healthPlatform)
        put("healthConnected", dc.healthConnected)
        if (dc.healthGoalSummary != null) {
            put("healthGoalSummary", dc.healthGoalSummary)
        } else {
            put("healthGoalSummary", JsonNull)
        }
        if (dc.healthSyncDeclined) {
            put("healthSyncDeclined", true)
        }
    }

    fun jsonToDeviceContext(obj: JsonObject): DeviceContext {
        val rawSurface = (obj["surface"] as? JsonPrimitive)?.contentOrNull?.lowercase() ?: "android"
        val surface = when (rawSurface) {
            "web", "android", "ios" -> rawSurface
            else -> "android"
        }
        val defaultSupportsCamera = surface != "web"
        val supportsCamera = (obj["supportsCamera"] as? JsonPrimitive)?.booleanOrNull ?: defaultSupportsCamera
        val defaultPlatform = when (surface) {
            "android" -> "health_connect"
            "ios" -> "apple_health"
            else -> "none"
        }
        val rawPlatform = (obj["healthPlatform"] as? JsonPrimitive)?.contentOrNull?.lowercase()
        val healthPlatform = when (rawPlatform) {
            "health_connect", "apple_health", "none" -> rawPlatform
            else -> defaultPlatform
        }
        val healthConnected = (obj["healthConnected"] as? JsonPrimitive)?.booleanOrNull ?: false
        val healthGoalSummary = (obj["healthGoalSummary"] as? JsonPrimitive)
            ?.takeIf { it !is JsonNull }
            ?.contentOrNull
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
        val healthSyncDeclined = (obj["healthSyncDeclined"] as? JsonPrimitive)?.booleanOrNull ?: false
        return DeviceContext(
            surface = surface,
            supportsCamera = supportsCamera,
            healthPlatform = healthPlatform,
            healthConnected = healthConnected,
            healthGoalSummary = healthGoalSummary,
            healthSyncDeclined = healthSyncDeclined,
        )
    }

    fun jsonToMemory(obj: JsonObject): RelationshipMemory {
        val learnedFacts = (obj["learnedFacts"] as? JsonArray).orEmpty().mapNotNull { el ->
            val f = el as? JsonObject ?: return@mapNotNull null
            val id = f["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val category = f["category"]?.jsonPrimitive?.contentOrNull ?: "Fact"
            val summary = f["summary"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val allergenName = (f["allergen"] as? JsonPrimitive)?.contentOrNull
            val allergen = allergenName?.let { name -> Allergen.entries.firstOrNull { it.name.equals(name, ignoreCase = true) } }
            LearnedFact(
                id = id,
                category = category,
                summary = summary,
                allergen = allergen,
                ingredientKey = (f["ingredientKey"] as? JsonPrimitive)?.contentOrNull,
                clearsBudget = (f["clearsBudget"] as? JsonPrimitive)?.booleanOrNull ?: false,
                clearsHousehold = (f["clearsHousehold"] as? JsonPrimitive)?.booleanOrNull ?: false,
                clearsFocus = (f["clearsFocus"] as? JsonPrimitive)?.booleanOrNull ?: false,
            )
        }

        val hardAllergens = (obj["hardAllergens"] as? JsonArray).orEmpty().mapNotNull { el ->
            val name = (el as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            Allergen.entries.firstOrNull { it.name.equals(name, ignoreCase = true) }
        }.toSet()

        val knownIngredients = (obj["knownIngredients"] as? JsonArray).orEmpty().mapNotNull { el ->
            val item = el as? JsonObject ?: return@mapNotNull null
            val id = item["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            val name = item["name"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
            KitchenPantryItem(
                id = id,
                name = name,
                note = (item["note"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
                used = (item["used"] as? JsonPrimitive)?.booleanOrNull ?: false,
            )
        }

        val activeCookPlan = (obj["activeCookPlan"] as? JsonObject)?.let { plan ->
            val recipeId = plan["recipeId"]?.jsonPrimitive?.contentOrNull ?: return@let null
            val title = plan["title"]?.jsonPrimitive?.contentOrNull ?: return@let null
            val meta = (plan["meta"] as? JsonPrimitive)?.contentOrNull.orEmpty()
            val steps = (plan["steps"] as? JsonArray).orEmpty().mapNotNull { stepEl ->
                val s = stepEl as? JsonObject ?: return@mapNotNull null
                CookStep(
                    id = s["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                    label = s["label"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                    detail = (s["detail"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
                    done = (s["done"] as? JsonPrimitive)?.booleanOrNull ?: false,
                )
            }
            val missing = (plan["missingItems"] as? JsonArray).orEmpty().mapNotNull {
                (it as? JsonPrimitive)?.contentOrNull
            }
            ActiveCookPlan(recipeId = recipeId, title = title, meta = meta, steps = steps, missingItems = missing)
        }

        val groceryList = (obj["groceryList"] as? JsonArray).orEmpty().mapNotNull { el ->
            val g = el as? JsonObject ?: return@mapNotNull null
            KitchenGroceryItem(
                id = g["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                name = g["name"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                note = (g["note"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
                checked = (g["checked"] as? JsonPrimitive)?.booleanOrNull ?: false,
            )
        }

        val spendEntries = (obj["spendEntries"] as? JsonArray).orEmpty().mapNotNull { el ->
            val sp = el as? JsonObject ?: return@mapNotNull null
            SpendEntry(
                id = sp["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                label = sp["label"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                dollars = sp["dollars"]?.jsonPrimitive?.intOrNull ?: 0,
            )
        }

        val savedSpots = (obj["savedSpots"] as? JsonArray).orEmpty().mapNotNull { el ->
            val sp = el as? JsonObject ?: return@mapNotNull null
            SavedSpot(
                venueId = sp["venueId"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                name = sp["name"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null,
                detail = (sp["detail"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
                perPersonDollars = sp["perPersonDollars"]?.jsonPrimitive?.intOrNull ?: 0,
            )
        }

        val culinaryNotes = (obj["culinaryNotes"] as? JsonArray).orEmpty().mapNotNull { el ->
            val n = el as? JsonObject ?: return@mapNotNull null
            val id = (n["id"] as? JsonPrimitive)?.contentOrNull
                ?: (n["noteId"] as? JsonPrimitive)?.contentOrNull
                ?: return@mapNotNull null
            val title = (n["title"] as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            val category = (n["category"] as? JsonPrimitive)?.contentOrNull ?: "Technique"
            val summary = (n["summary"] as? JsonPrimitive)?.contentOrNull.orEmpty()
            val bullets = (n["bullets"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
            ChefNote(id = id, title = title, category = category, summary = summary, bullets = bullets)
        }

        val graduatedModules = (obj["graduatedModules"] as? JsonArray).orEmpty().mapNotNull { el ->
            val id = (el as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            KitchenModuleType.entries.firstOrNull { it.id == id }
        }

        val declinedOffers = (obj["declinedOffers"] as? JsonArray).orEmpty().mapNotNull { el ->
            val id = (el as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
            KitchenModuleType.entries.firstOrNull { it.id == id }
        }.toSet()

        val vetoedVenueIds = (obj["vetoedVenueIds"] as? JsonArray).orEmpty().mapNotNull {
            (it as? JsonPrimitive)?.contentOrNull
        }.toSet()

        val askedTopics = (obj["askedTopics"] as? JsonArray).orEmpty().mapNotNull {
            (it as? JsonPrimitive)?.contentOrNull
        }.toSet()

        val deviceContext = (obj["deviceContext"] as? JsonObject)?.let { jsonToDeviceContext(it) }

        return RelationshipMemory(
            learnedFacts = learnedFacts,
            householdNote = (obj["householdNote"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull,
            hardAllergens = hardAllergens,
            focusStyle = (obj["focusStyle"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull,
            weeklyBudgetDollars = (obj["weeklyBudgetDollars"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.intOrNull,
            knownIngredients = knownIngredients,
            activeCookPlan = activeCookPlan,
            groceryList = groceryList,
            spendEntries = spendEntries,
            savedSpots = savedSpots,
            culinaryNotes = culinaryNotes,
            graduatedModules = graduatedModules,
            declinedOffers = declinedOffers,
            vetoedVenueIds = vetoedVenueIds,
            preferQuietSpots = (obj["preferQuietSpots"] as? JsonPrimitive)?.booleanOrNull ?: false,
            diningPriceCapDollars = (obj["diningPriceCapDollars"] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.intOrNull,
            askedTopics = askedTopics,
            userTurnCount = (obj["userTurnCount"] as? JsonPrimitive)?.intOrNull ?: 0,
            deviceContext = deviceContext,
        )
    }

    fun decodeSessionSnapshot(rawJson: String): Result<RemoteSessionSnapshot> = runCatching {
        val obj = json.parseToJsonElement(rawJson).jsonObject
        val sessionId = (obj["sessionId"] as? JsonPrimitive)?.contentOrNull.orEmpty()
        val memoryObj = obj["memory"] as? JsonObject
        val memory = if (memoryObj != null) jsonToMemory(memoryObj) else RelationshipMemory.empty()
        val topLevelDc = (obj["deviceContext"] as? JsonObject)?.let { jsonToDeviceContext(it) }
        val resolvedMemory = if (memory.deviceContext == null && topLevelDc != null) {
            memory.copy(deviceContext = topLevelDc)
        } else {
            memory
        }
        val policyObj = obj["policy"] as? JsonObject
        val policyRevision = (obj["policyRevision"] as? JsonPrimitive)?.intOrNull
            ?: (policyObj?.get("revision") as? JsonPrimitive)?.intOrNull
            ?: 0
        val policy = if (policyObj != null) {
            jsonToPolicy(policyObj)
        } else {
            AgentBehaviorPolicy(revision = policyRevision)
        }
        val turnCount = (obj["turnCount"] as? JsonPrimitive)?.intOrNull ?: resolvedMemory.userTurnCount
        RemoteSessionSnapshot(
            sessionId = sessionId,
            memory = resolvedMemory,
            policy = policy,
            policyRevision = policyRevision,
            turnCount = turnCount,
        )
    }

    fun encodePolicy(policy: AgentBehaviorPolicy): String =
        json.encodeToString(JsonObject.serializer(), policyToJson(policy))

    fun policyToJson(policy: AgentBehaviorPolicy): JsonObject = buildJsonObject {
        put("revision", policy.revision)
        put("activeDirectives", buildJsonArray { policy.activeDirectives.forEach { add(JsonPrimitive(it)) } })
        put("suppressProactiveQuestions", policy.suppressProactiveQuestions)
        put("suppressUnsolicitedGraduations", policy.suppressUnsolicitedGraduations)
        put("avoidGenericCheckins", policy.avoidGenericCheckins)
        put("preferCulinaryCraftDetail", policy.preferCulinaryCraftDetail)
        put("explicitPermissionOnly", policy.explicitPermissionOnly)
        put("prioritizeConcreteSteps", policy.prioritizeConcreteSteps)
        put("strictAllergenAudit", policy.strictAllergenAudit)
        put("strictSingleTopicFocus", policy.strictSingleTopicFocus)
        put("maxQuickReplies", policy.maxQuickReplies)
        put("graduationCooldownTurns", policy.graduationCooldownTurns)
    }

    fun decodePolicySafe(rawJson: String): Result<AgentBehaviorPolicy> = runCatching {
        jsonToPolicy(json.parseToJsonElement(rawJson).jsonObject)
    }

    fun jsonToPolicy(obj: JsonObject): AgentBehaviorPolicy = AgentBehaviorPolicy(
        revision = (obj["revision"] as? JsonPrimitive)?.intOrNull ?: 0,
        activeDirectives = (obj["activeDirectives"] as? JsonArray).orEmpty().mapNotNull {
            (it as? JsonPrimitive)?.contentOrNull
        },
        suppressProactiveQuestions = (obj["suppressProactiveQuestions"] as? JsonPrimitive)?.booleanOrNull ?: false,
        suppressUnsolicitedGraduations = (obj["suppressUnsolicitedGraduations"] as? JsonPrimitive)?.booleanOrNull ?: false,
        avoidGenericCheckins = (obj["avoidGenericCheckins"] as? JsonPrimitive)?.booleanOrNull ?: false,
        preferCulinaryCraftDetail = (obj["preferCulinaryCraftDetail"] as? JsonPrimitive)?.booleanOrNull ?: false,
        explicitPermissionOnly = (obj["explicitPermissionOnly"] as? JsonPrimitive)?.booleanOrNull ?: false,
        prioritizeConcreteSteps = (obj["prioritizeConcreteSteps"] as? JsonPrimitive)?.booleanOrNull ?: false,
        strictAllergenAudit = (obj["strictAllergenAudit"] as? JsonPrimitive)?.booleanOrNull ?: false,
        strictSingleTopicFocus = (obj["strictSingleTopicFocus"] as? JsonPrimitive)?.booleanOrNull ?: false,
        maxQuickReplies = (obj["maxQuickReplies"] as? JsonPrimitive)?.intOrNull ?: 5,
        graduationCooldownTurns = (obj["graduationCooldownTurns"] as? JsonPrimitive)?.intOrNull ?: 0,
    )

    fun encodeChefStreamRequest(
        sessionId: String,
        inputType: String,
        text: String? = null,
        action: A2UiClientActionEnvelope? = null,
        factId: String? = null,
        memory: RelationshipMemory? = null,
        deviceContext: DeviceContextWire? = null,
    ): String {
        val obj = buildJsonObject {
            put("sessionId", sessionId)
            put("inputType", inputType)
            if (text != null) put("text", text)
            if (action != null) {
                put("action", buildJsonObject {
                    put("version", action.version)
                    put("action", buildJsonObject {
                        put("name", action.action.name)
                        put("surfaceId", action.action.surfaceId)
                        put("sourceComponentId", action.action.sourceComponentId)
                        put("context", action.action.context)
                    })
                })
            }
            if (factId != null) put("factId", factId)
            if (memory != null) put("memory", memoryToJson(memory))
            if (deviceContext != null) {
                put("deviceContext", deviceContextToJson(deviceContext))
            }
        }
        return json.encodeToString(JsonObject.serializer(), obj)
    }

    fun decodeTurnMeta(rawJson: String): TurnEvalMeta? = runCatching {
        val obj = json.parseToJsonElement(rawJson).jsonObject
        TurnEvalMeta(
            turnId = (obj["turnId"] as? JsonPrimitive)?.contentOrNull ?: "turn_unknown",
            traceId = (obj["traceId"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
            agentMode = (obj["agentMode"] as? JsonPrimitive)?.contentOrNull
                ?: (obj["provider"] as? JsonPrimitive)?.contentOrNull
                ?: "remote",
            calibrationVersion = (obj["calibrationVersion"] as? JsonPrimitive)?.intOrNull
                ?: (obj["policyRevision"] as? JsonPrimitive)?.intOrNull
                ?: 0,
            activeDirectives = (obj["activeDirectives"] as? JsonArray).orEmpty().mapNotNull {
                (it as? JsonPrimitive)?.contentOrNull
            },
            fallbackUsed = (obj["fallbackUsed"] as? JsonPrimitive)?.booleanOrNull ?: false,
            latencyMs = (obj["latencyMs"] as? JsonPrimitive)?.longOrNull ?: 0L,
        )
    }.getOrNull()

    fun decodeMemoryFromEvent(rawJson: String): RelationshipMemory? = runCatching {
        val obj = json.parseToJsonElement(rawJson).jsonObject
        val memoryObj = (obj["memory"] as? JsonObject) ?: obj
        jsonToMemory(memoryObj)
    }.getOrNull()

    fun decodeMemoryFromDoneEvent(rawJson: String): RelationshipMemory? = runCatching {
        val obj = json.parseToJsonElement(rawJson).jsonObject
        val memoryObj = obj["memory"] as? JsonObject ?: return@runCatching null
        jsonToMemory(memoryObj)
    }.getOrNull()

    fun feedbackToJson(item: TurnFeedbackSubmission): JsonObject = buildJsonObject {
        put("eventId", item.eventId)
        put("sessionId", item.sessionId)
        put("turnId", item.turnId)
        put("rating", item.rating.wireValue)
        put("tags", buildJsonArray {
            item.tags.forEach { add(JsonPrimitive(it.wireValue)) }
        })
        val primaryReasonTag = item.tags.firstOrNull()?.legacyReasonTag
            ?: if (item.rating.wireValue == "up") "helpful_pacing" else "other"
        put("reasonTag", primaryReasonTag)
        if (item.comment.isNotBlank()) {
            put("comment", item.comment)
        }
        put("agentMode", item.agentMode)
        put("userTurnNumber", item.userTurnNumber)
        put("timestampIso", item.timestampIso)
    }

    fun signalToJson(item: ImplicitSignalEvent): JsonObject = buildJsonObject {
        put("eventId", item.eventId)
        put("sessionId", item.sessionId)
        put("turnId", item.turnId)
        put("signalType", item.signalType)
        item.value?.let { put("value", it) }
        if (item.attributes.isNotEmpty()) {
            put("attributes", buildJsonObject {
                item.attributes.forEach { (k, v) -> put(k, v) }
            })
        }
        put("timestampIso", item.timestampIso)
    }

    fun parseJsonObject(raw: String): JsonObject? = runCatching {
        json.parseToJsonElement(raw).jsonObject
    }.getOrNull()
}
