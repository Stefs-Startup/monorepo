package com.pocketchef.demo.ui.renderer

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.BookmarkAdd
import androidx.compose.material.icons.rounded.BookmarkAdded
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Kitchen
import androidx.compose.material.icons.rounded.LocalFireDepartment
import androidx.compose.material.icons.rounded.Replay
import androidx.compose.material.icons.rounded.Restaurant
import androidx.compose.material.icons.rounded.SwapHoriz
import androidx.compose.material3.AssistChip
import androidx.compose.material3.AssistChipDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SuggestionChip
import androidx.compose.material3.SuggestionChipDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.pocketchef.demo.domain.a2ui.A2UiActionBody
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.A2UiComponentDef
import com.pocketchef.demo.domain.a2ui.A2UiSurfaceStore
import com.pocketchef.demo.domain.a2ui.JsonPointerStore
import com.pocketchef.demo.domain.a2ui.SurfaceState
import com.pocketchef.demo.domain.model.VetoReason
import com.pocketchef.demo.ui.theme.LocalPocketChefColors
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

@Composable
fun A2UiSurfaceView(
    surface: SurfaceState,
    onAction: (A2UiClientActionEnvelope) -> Unit,
    modifier: Modifier = Modifier,
) {
    val rootChildren = A2UiSurfaceStore.orderedChildrenOf(surface)
    Column(
        modifier = modifier
            .fillMaxWidth()
            .animateContentSize(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        rootChildren.forEach { def ->
            RenderCatalogComponent(
                surface = surface,
                def = def,
                onAction = onAction,
            )
        }
    }
}

@Composable
private fun RenderCatalogComponent(
    surface: SurfaceState,
    def: A2UiComponentDef,
    onAction: (A2UiClientActionEnvelope) -> Unit,
) {
    val emitAction = { name: String, context: JsonObject ->
        onAction(
            A2UiClientActionEnvelope(
                action = A2UiActionBody(
                    name = name,
                    surfaceId = surface.surfaceId,
                    sourceComponentId = def.id,
                    context = context,
                ),
            ),
        )
    }

    when (def.component) {
        "ChefBubble" -> ChefBubbleView(surface, def)
        "QuickReplies" -> QuickRepliesView(surface, def, emitAction)
        "ActionStepCard" -> ActionStepCardView(surface, def, emitAction)
        "ChoiceDeckCard" -> ChoiceDeckCardView(surface, def, emitAction)
        "GroceryListCard" -> GroceryListCardView(surface, def, emitAction)
        "SpendPulseCard" -> SpendPulseCardView(surface, def, emitAction)
        "PantryNoteCard" -> PantryNoteCardView(surface, def, emitAction)
        "DiningSpotsCard" -> DiningSpotsCardView(surface, def, emitAction)
        "CulinaryNoteCard" -> CulinaryNoteCardView(surface, def, emitAction)
        "GraduationOfferCard" -> GraduationOfferCardView(surface, def, emitAction)
        "EmptyKitchenCard" -> EmptyKitchenCardView(surface, def, emitAction)
    }
}

internal data class ChefInsightItem(
    val kind: String,
    val title: String,
    val body: String,
    val bullets: List<String> = emptyList(),
)

private fun defaultInsightTitle(kind: String): String = when (kind) {
    "nutrition_goal" -> "Nutrition & goal lens"
    "pantry_swaps" -> "Pantry & easy swaps"
    "technique_edge" -> "Chef's technique edge"
    "habit_routine" -> "Routine & momentum"
    else -> "Why this fits you"
}

internal fun extractChefBubbleInsights(
    dataModel: JsonObject,
    def: A2UiComponentDef,
): List<ChefInsightItem> {
    val rawInsights = JsonPointerStore.resolveObjectList(dataModel, def.props["insights"])
    val whyThisFits = JsonPointerStore.resolveString(dataModel, def.props["whyThisFits"]).trim()
    val result = mutableListOf<ChefInsightItem>()
    val seenKeys = mutableSetOf<String>()

    rawInsights.forEach { obj ->
        val body = obj["body"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
        if (body.isBlank()) return@forEach
        val kind = obj["kind"]?.jsonPrimitive?.contentOrNull?.trim()?.lowercase().orEmpty()
            .ifBlank { "why_it_fits" }
        val title = obj["title"]?.jsonPrimitive?.contentOrNull?.trim().orEmpty()
            .ifBlank { defaultInsightTitle(kind) }
        val dedupeKey = "$kind::${title.lowercase()}"
        if (seenKeys.add(dedupeKey)) {
            val bullets = (obj["bullets"] as? JsonArray)
                ?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf(String::isNotBlank) }
                ?.take(3)
                ?: emptyList()
            result.add(ChefInsightItem(kind = kind, title = title, body = body, bullets = bullets))
        }
    }

    if (whyThisFits.isNotBlank()) {
        val whyLower = whyThisFits.lowercase()
        val hasWhy = result.any { ins ->
            ins.kind == "why_it_fits" ||
                ins.title.lowercase().startsWith("why this fits") ||
                ins.body.lowercase() == whyLower
        }
        if (!hasWhy) {
            result.add(
                0,
                ChefInsightItem(
                    kind = "why_it_fits",
                    title = "Why this fits you",
                    body = whyThisFits,
                ),
            )
        }
    }

    return result
}

@Composable
private fun ChefBubbleView(
    surface: SurfaceState,
    def: A2UiComponentDef,
) {
    val tokens = LocalPocketChefColors.current
    val text = JsonPointerStore.resolveString(surface.dataModel, def.props["text"])
    val learnedCaption = JsonPointerStore.resolveString(surface.dataModel, def.props["learnedCaption"])
    val insights = extractChefBubbleInsights(surface.dataModel, def)
    if (text.isBlank()) return

    Surface(
        color = tokens.surface,
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(topStart = 4.dp, topEnd = 18.dp, bottomEnd = 18.dp, bottomStart = 18.dp),
        modifier = Modifier.fillMaxWidth(0.94f),
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = text,
                style = MaterialTheme.typography.bodyMedium,
                color = tokens.onSurface,
            )
            if (insights.isNotEmpty()) {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    insights.forEachIndexed { idx, insight ->
                        ChefInsightDropdownRow(
                            surfaceId = surface.surfaceId,
                            index = idx,
                            item = insight,
                        )
                    }
                }
            }
            if (learnedCaption.isNotBlank()) {
                Text(
                    text = learnedCaption,
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = FontWeight.Medium,
                    color = tokens.primary,
                )
            }
        }
    }
}

@Composable
private fun ChefInsightDropdownRow(
    surfaceId: String,
    index: Int,
    item: ChefInsightItem,
) {
    val tokens = LocalPocketChefColors.current
    var expanded by remember(surfaceId, item.kind, index) { mutableStateOf(false) }
    val icon = when (item.kind) {
        "nutrition_goal" -> Icons.Rounded.FavoriteBorder
        "pantry_swaps" -> Icons.Rounded.SwapHoriz
        "technique_edge" -> Icons.Rounded.LocalFireDepartment
        "habit_routine" -> Icons.Rounded.Replay
        else -> Icons.Rounded.AutoAwesome
    }
    val accentColor = when (item.kind) {
        "pantry_swaps", "technique_edge" -> tokens.secondary
        else -> tokens.primary
    }

    Surface(
        color = tokens.surfaceVariant,
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier
            .fillMaxWidth()
            .animateContentSize(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { expanded = !expanded }
                    .defaultMinSize(minHeight = 44.dp)
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = accentColor,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    text = item.title,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = tokens.onSurface,
                    modifier = Modifier.weight(1f),
                )
                Icon(
                    imageVector = if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                    contentDescription = if (expanded) "Collapse insight" else "Expand insight",
                    tint = tokens.onSurfaceVariant,
                    modifier = Modifier.size(18.dp),
                )
            }
            if (expanded) {
                HorizontalDivider(color = tokens.border)
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(
                        text = item.body,
                        style = MaterialTheme.typography.bodySmall,
                        color = tokens.onSurfaceVariant,
                    )
                    item.bullets.forEach { bullet ->
                        Text(
                            text = "• $bullet",
                            style = MaterialTheme.typography.bodySmall,
                            color = tokens.onSurface,
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QuickRepliesView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val options = JsonPointerStore.resolveObjectList(surface.dataModel, def.props["options"])
    if (options.isEmpty()) return

    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        options.forEach { opt ->
            val label = opt["label"]?.jsonPrimitive?.contentOrNull.orEmpty()
            val action = opt["action"]?.jsonPrimitive?.contentOrNull ?: "chat.reply"
            val payload = opt["payload"]?.jsonPrimitive?.contentOrNull ?: label
            val nudgeKind = opt["nudgeKind"]?.jsonPrimitive?.contentOrNull
            val isConversationalNudge = !nudgeKind.isNullOrBlank() && nudgeKind != "next_move"
            if (label.isNotBlank()) {
                SuggestionChip(
                    onClick = {
                        emitAction(
                            action,
                            buildJsonObject {
                                put("text", payload)
                                put("payload", payload)
                                if (!nudgeKind.isNullOrBlank()) {
                                    put("nudgeKind", nudgeKind)
                                }
                            },
                        )
                    },
                    modifier = Modifier.defaultMinSize(minHeight = 48.dp),
                    colors = if (isConversationalNudge) {
                        SuggestionChipDefaults.suggestionChipColors(
                            containerColor = tokens.primaryContainer,
                            labelColor = tokens.onPrimaryContainer,
                        )
                    } else {
                        SuggestionChipDefaults.suggestionChipColors()
                    },
                    border = if (isConversationalNudge) {
                        BorderStroke(1.dp, tokens.primary)
                    } else {
                        BorderStroke(1.dp, tokens.border)
                    },
                    label = {
                        Text(
                            label,
                            color = if (isConversationalNudge) tokens.onPrimaryContainer else tokens.onSurface,
                        )
                    },
                )
            }
        }
    }
}

@Composable
private fun ActionStepCardView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "Tonight's Plan")
    val meta = JsonPointerStore.resolveString(surface.dataModel, def.props["meta"])
    val steps = JsonPointerStore.resolveObjectList(surface.dataModel, def.props["steps"])
    val missingActionLabel = JsonPointerStore.resolveString(surface.dataModel, def.props["missingActionLabel"])
    val canRemove = JsonPointerStore.resolveBoolean(surface.dataModel, def.props["canRemove"], false)
    val moduleId = JsonPointerStore.resolveString(surface.dataModel, def.props["moduleId"], "tonight_plan")

    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(title, style = MaterialTheme.typography.titleMedium, color = tokens.onSurface)
                    if (meta.isNotBlank()) {
                        Text(meta, style = MaterialTheme.typography.bodySmall, color = tokens.primary)
                    }
                }
                if (canRemove) {
                    IconButton(
                        onClick = { emitAction("kitchen.removeModule", buildJsonObject { put("moduleId", moduleId) }) },
                    ) {
                        Icon(Icons.Rounded.Close, contentDescription = "Remove from My Kitchen", tint = tokens.onSurfaceVariant)
                    }
                }
            }

            steps.forEachIndexed { idx, step ->
                val stepId = step["id"]?.jsonPrimitive?.contentOrNull ?: "st_$idx"
                val label = step["label"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val detail = step["detail"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val done = (step["done"]?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull()) ?: false

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 48.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(
                        checked = done,
                        onCheckedChange = {
                            emitAction("plan.toggleStep", buildJsonObject { put("stepId", stepId) })
                        },
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "${idx + 1}. $label",
                            style = MaterialTheme.typography.bodyMedium.copy(
                                textDecoration = if (done) TextDecoration.LineThrough else TextDecoration.None,
                            ),
                            fontWeight = FontWeight.Medium,
                            color = if (done) tokens.onSurfaceVariant else tokens.onSurface,
                        )
                        if (detail.isNotBlank()) {
                            Text(detail, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                        }
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (missingActionLabel.isNotBlank()) {
                    Button(
                        onClick = { emitAction("groceries.addMissing", JsonObject(emptyMap())) },
                        modifier = Modifier.weight(1f),
                    ) {
                        Text(missingActionLabel)
                    }
                }
                OutlinedButton(
                    onClick = { emitAction("cook.moreIdeas", JsonObject(emptyMap())) },
                ) {
                    Text("Other ideas")
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChoiceDeckCardView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "Options")
    val subtitle = JsonPointerStore.resolveString(surface.dataModel, def.props["subtitle"])
    val mode = JsonPointerStore.resolveString(surface.dataModel, def.props["mode"], "RECIPE")
    val vetoEnabled = JsonPointerStore.resolveBoolean(surface.dataModel, def.props["vetoEnabled"], false)
    val items = JsonPointerStore.resolveObjectList(surface.dataModel, def.props["items"])

    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Column {
                Text(title, style = MaterialTheme.typography.titleMedium, color = tokens.onSurface)
                if (subtitle.isNotBlank()) {
                    Text(subtitle, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                }
            }

            if (items.isEmpty()) {
                Text(
                    text = "No matching spots left under those filters.",
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.onSurfaceVariant,
                )
            } else {
                items.forEach { item ->
                    val itemId = item["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val itemTitle = item["title"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val detail = item["subtitle"]?.jsonPrimitive?.contentOrNull
                        ?: item["detail"]?.jsonPrimitive?.contentOrNull
                        ?: ""
                    val whyThisFits = item["whyThisFits"]?.jsonPrimitive?.contentOrNull
                        ?: item["whyItFits"]?.jsonPrimitive?.contentOrNull
                        ?: ""
                    val timeMinutes = item["timeMinutes"]?.jsonPrimitive?.intOrNull
                    val estimatedCostDollars = item["estimatedCostDollars"]?.jsonPrimitive?.intOrNull
                    val metaTag = listOfNotNull(
                        item["tag"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() },
                        timeMinutes?.let { "${it}m" },
                        estimatedCostDollars?.let { "\$$it" },
                    ).joinToString(" · ")
                    val ctaLabel = item["ctaLabel"]?.jsonPrimitive?.contentOrNull
                        ?: item["actionLabel"]?.jsonPrimitive?.contentOrNull
                        ?: "Choose"

                    Surface(
                        color = tokens.surfaceVariant,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = itemTitle,
                                    style = MaterialTheme.typography.titleSmall,
                                    color = tokens.onSurface,
                                    modifier = Modifier.weight(1f),
                                )
                                if (metaTag.isNotBlank()) {
                                    Text(
                                        text = metaTag,
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.Bold,
                                        color = tokens.primary,
                                    )
                                }
                            }
                            if (detail.isNotBlank()) {
                                Text(detail, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                            }
                            if (whyThisFits.isNotBlank()) {
                                Text(whyThisFits, style = MaterialTheme.typography.bodySmall, color = tokens.onSurface)
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Button(
                                    onClick = {
                                        if (mode == "DINING") {
                                            emitAction("spot.pick", buildJsonObject { put("venueId", itemId) })
                                        } else {
                                            emitAction("recipe.start", buildJsonObject { put("recipeId", itemId) })
                                        }
                                    },
                                ) {
                                    Text(ctaLabel)
                                    Spacer(Modifier.width(4.dp))
                                    Icon(Icons.AutoMirrored.Rounded.ArrowForward, contentDescription = null, modifier = Modifier.size(16.dp))
                                }
                                OutlinedButton(
                                    onClick = {
                                        emitAction(
                                            "chat.reply",
                                            buildJsonObject {
                                                put(
                                                    "text",
                                                    "Why did you suggest $itemTitle, and what could I swap if I only have basic staples?",
                                                )
                                                put("nudgeKind", "explain_why")
                                            },
                                        )
                                    },
                                ) {
                                    Text("Why this?")
                                }
                            }
                            if (mode == "DINING" && vetoEnabled) {
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    listOf(VetoReason.TOO_PRICEY, VetoReason.TOO_NOISY, VetoReason.NOT_IN_MOOD).forEach { reason ->
                                        AssistChip(
                                            onClick = {
                                                emitAction(
                                                    "spot.veto",
                                                    buildJsonObject {
                                                        put("venueId", itemId)
                                                        put("reason", reason.name)
                                                    },
                                                )
                                            },
                                            colors = AssistChipDefaults.assistChipColors(containerColor = tokens.surface),
                                            label = { Text(reason.label, style = MaterialTheme.typography.bodySmall, color = tokens.onSurface) },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun GroceryListCardView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "Grocery List")
    val items = JsonPointerStore.resolveObjectList(surface.dataModel, def.props["items"])
    val canRemove = JsonPointerStore.resolveBoolean(surface.dataModel, def.props["canRemove"], false)
    val moduleId = JsonPointerStore.resolveString(surface.dataModel, def.props["moduleId"], "groceries")

    val checkedCount = items.count { it["checked"]?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() == true }
    val remaining = items.size - checkedCount

    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(title, style = MaterialTheme.typography.titleMedium, color = tokens.onSurface)
                    Text(
                        text = if (items.isEmpty()) "List is clear" else "$remaining remaining",
                        style = MaterialTheme.typography.bodySmall,
                        color = tokens.onSurfaceVariant,
                    )
                }
                if (checkedCount > 0) {
                    TextButton(onClick = { emitAction("groceries.clearChecked", JsonObject(emptyMap())) }) {
                        Text("Clear checked")
                    }
                }
                if (canRemove) {
                    IconButton(
                        onClick = { emitAction("kitchen.removeModule", buildJsonObject { put("moduleId", moduleId) }) },
                    ) {
                        Icon(Icons.Rounded.Close, contentDescription = "Remove from My Kitchen", tint = tokens.onSurfaceVariant)
                    }
                }
            }

            items.forEach { item ->
                val itemId = item["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val name = item["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val note = item["note"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val checked = item["checked"]?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() == true

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 48.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(
                        checked = checked,
                        onCheckedChange = {
                            emitAction("groceries.toggle", buildJsonObject { put("itemId", itemId) })
                        },
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = name,
                            style = MaterialTheme.typography.bodyMedium.copy(
                                textDecoration = if (checked) TextDecoration.LineThrough else TextDecoration.None,
                            ),
                            color = if (checked) tokens.onSurfaceVariant else tokens.onSurface,
                        )
                        if (note.isNotBlank()) {
                            Text(note, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SpendPulseCardView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "Weekly Spend")
    val spent = JsonPointerStore.resolveInt(surface.dataModel, def.props["spent"], 0)
    val target = JsonPointerStore.resolveIntOrNull(surface.dataModel, def.props["target"])
    val entries = JsonPointerStore.resolveObjectList(surface.dataModel, def.props["entries"])
    val guidance = JsonPointerStore.resolveString(surface.dataModel, def.props["guidance"])
    val actionLabel = JsonPointerStore.resolveString(surface.dataModel, def.props["actionLabel"])
    val actionName = JsonPointerStore.resolveString(surface.dataModel, def.props["actionName"], "cook.quickBudgetMeal")
    val canRemove = JsonPointerStore.resolveBoolean(surface.dataModel, def.props["canRemove"], false)
    val moduleId = JsonPointerStore.resolveString(surface.dataModel, def.props["moduleId"], "spend_pulse")

    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(title, style = MaterialTheme.typography.titleMedium, color = tokens.onSurface)
                    val headline = if (target != null && target > 0) {
                        "\$$spent of \$$target this week"
                    } else {
                        "\$$spent logged so far"
                    }
                    Text(headline, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold, color = tokens.primary)
                }
                if (canRemove) {
                    IconButton(
                        onClick = { emitAction("kitchen.removeModule", buildJsonObject { put("moduleId", moduleId) }) },
                    ) {
                        Icon(Icons.Rounded.Close, contentDescription = "Remove from My Kitchen", tint = tokens.onSurfaceVariant)
                    }
                }
            }

            if (target != null && target > 0) {
                val ratio = (spent.toFloat() / target.toFloat()).coerceIn(0f, 1f)
                LinearProgressIndicator(
                    progress = { ratio },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(8.dp),
                    color = if (ratio >= 0.85f) tokens.error else tokens.primary,
                    trackColor = tokens.surfaceVariant,
                )
            }

            if (entries.isNotEmpty()) {
                entries.forEach { entry ->
                    val label = entry["label"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val dollars = entry["dollars"]?.jsonPrimitive?.intOrNull ?: 0
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(label, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                        Text("\$$dollars", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.SemiBold, color = tokens.onSurface)
                    }
                }
            }

            if (guidance.isNotBlank()) {
                Text(guidance, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
            }

            if (actionLabel.isNotBlank()) {
                OutlinedButton(onClick = { emitAction(actionName, JsonObject(emptyMap())) }) {
                    Text(actionLabel)
                }
            }
        }
    }
}

@Composable
private fun PantryNoteCardView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "On Hand")
    val items = JsonPointerStore.resolveObjectList(surface.dataModel, def.props["items"])
    val canRemove = JsonPointerStore.resolveBoolean(surface.dataModel, def.props["canRemove"], false)
    val moduleId = JsonPointerStore.resolveString(surface.dataModel, def.props["moduleId"], "pantry")

    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(title, style = MaterialTheme.typography.titleMedium, color = tokens.onSurface)
                if (canRemove) {
                    IconButton(
                        onClick = { emitAction("kitchen.removeModule", buildJsonObject { put("moduleId", moduleId) }) },
                    ) {
                        Icon(Icons.Rounded.Close, contentDescription = "Remove from My Kitchen", tint = tokens.onSurfaceVariant)
                    }
                }
            }

            items.forEach { item ->
                val id = item["id"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val name = item["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val note = item["note"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val used = item["used"]?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() == true

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .defaultMinSize(minHeight = 48.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = name,
                            style = MaterialTheme.typography.bodyMedium.copy(
                                textDecoration = if (used) TextDecoration.LineThrough else TextDecoration.None,
                            ),
                            color = if (used) tokens.onSurfaceVariant else tokens.onSurface,
                        )
                        if (note.isNotBlank()) {
                            Text(note, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                        }
                    }
                    OutlinedButton(onClick = { emitAction("pantry.toggleUsed", buildJsonObject { put("itemId", id) }) }) {
                        Text(if (used) "Restored" else "Used")
                    }
                }
            }

            if (items.any { it["used"]?.jsonPrimitive?.contentOrNull?.toBooleanStrictOrNull() != true }) {
                Button(onClick = { emitAction("cook.withPantry", JsonObject(emptyMap())) }) {
                    Text("Cook with these")
                }
            }
        }
    }
}

@Composable
private fun DiningSpotsCardView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "Saved Spots")
    val subtitle = JsonPointerStore.resolveString(surface.dataModel, def.props["subtitle"])
    val spots = JsonPointerStore.resolveObjectList(surface.dataModel, def.props["spots"])
    val moduleId = JsonPointerStore.resolveString(surface.dataModel, def.props["moduleId"], "dining_spots")
    val canRemove = JsonPointerStore.resolveBoolean(surface.dataModel, def.props["canRemove"], false)

    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(title, style = MaterialTheme.typography.titleMedium, color = tokens.onSurface)
                    if (subtitle.isNotBlank()) {
                        Text(subtitle, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                    }
                }
                if (canRemove) {
                    IconButton(
                        onClick = { emitAction("kitchen.removeModule", buildJsonObject { put("moduleId", moduleId) }) },
                    ) {
                        Icon(Icons.Rounded.Close, contentDescription = "Remove from My Kitchen", tint = tokens.onSurfaceVariant)
                    }
                }
            }

            spots.forEach { spot ->
                val spotId = spot["id"]?.jsonPrimitive?.contentOrNull
                    ?: spot["venueId"]?.jsonPrimitive?.contentOrNull
                    ?: ""
                val name = spot["name"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val cuisine = spot["cuisine"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val priceTier = spot["priceTier"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val vibe = spot["vibe"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val orderThis = spot["orderThis"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val whyItFits = spot["whyItFits"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val legacyDetail = spot["detail"]?.jsonPrimitive?.contentOrNull.orEmpty()
                val pp = spot["perPersonDollars"]?.jsonPrimitive?.intOrNull ?: 0
                val metaLine = listOf(cuisine, priceTier, vibe).filter { it.isNotBlank() }.joinToString(" · ")
                    .ifBlank {
                        if (pp > 0) "$legacyDetail • ~\$$pp/pp" else legacyDetail
                    }

                Surface(
                    color = tokens.surfaceVariant,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium, color = tokens.onSurface)
                        if (metaLine.isNotBlank()) {
                            Text(metaLine, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                        }
                        if (orderThis.isNotBlank()) {
                            Text(
                                text = "Order: $orderThis",
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.Medium,
                                color = tokens.onSurface,
                            )
                        }
                        if (whyItFits.isNotBlank()) {
                            Text(whyItFits, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                        }
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (pp > 0) {
                                OutlinedButton(
                                    onClick = {
                                        emitAction(
                                            "spot.logSpend",
                                            buildJsonObject {
                                                put("name", name)
                                                put("dollars", pp)
                                            },
                                        )
                                    },
                                ) {
                                    Text("Log \$$pp")
                                }
                            } else {
                                Button(
                                    onClick = {
                                        emitAction(
                                            "spot.pick",
                                            buildJsonObject {
                                                put("spotId", spotId)
                                                put("name", name)
                                            },
                                        )
                                    },
                                ) {
                                    Text("Pick")
                                }
                            }
                            OutlinedButton(
                                onClick = {
                                    emitAction(
                                        "chat.reply",
                                        buildJsonObject {
                                            put("text", "Why did you recommend $name for me right now?")
                                            put("nudgeKind", "explain_why")
                                        },
                                    )
                                },
                            ) {
                                Text("Why this?")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun GraduationOfferCardView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val moduleId = JsonPointerStore.resolveString(surface.dataModel, def.props["moduleId"])
    val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "Keep on My Kitchen?")
    val reason = JsonPointerStore.resolveString(surface.dataModel, def.props["reason"])
    val accepted = JsonPointerStore.resolveBoolean(surface.dataModel, def.props["accepted"], false)

    Surface(
        color = tokens.primaryContainer,
        border = BorderStroke(1.dp, tokens.primary),
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(
                    imageVector = if (accepted) Icons.Rounded.Check else Icons.Rounded.AutoAwesome,
                    contentDescription = null,
                    tint = tokens.onPrimaryContainer,
                    modifier = Modifier.size(18.dp),
                )
                Text(
                    text = if (accepted) "Kept on My Kitchen" else title,
                    style = MaterialTheme.typography.titleSmall,
                    color = tokens.onPrimaryContainer,
                )
            }
            if (reason.isNotBlank() && !accepted) {
                Text(
                    text = reason,
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.onPrimaryContainer,
                )
            }
            if (!accepted) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = { emitAction("surface.graduate", buildJsonObject { put("moduleId", moduleId) }) },
                        modifier = Modifier.defaultMinSize(minHeight = 48.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = tokens.primary,
                            contentColor = tokens.onPrimary,
                        ),
                    ) {
                        Text("Keep on My Kitchen")
                    }
                    TextButton(
                        onClick = { emitAction("surface.declineGraduate", buildJsonObject { put("moduleId", moduleId) }) },
                        modifier = Modifier.defaultMinSize(minHeight = 48.dp),
                    ) {
                        Text("Not now", color = tokens.onPrimaryContainer)
                    }
                }
            }
        }
    }
}

@Composable
private fun CulinaryNoteCardView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val mode = JsonPointerStore.resolveString(surface.dataModel, def.props["mode"], "single")
    val canRemove = JsonPointerStore.resolveBoolean(surface.dataModel, def.props["canRemove"], mode == "collection")
    val moduleId = JsonPointerStore.resolveString(surface.dataModel, def.props["moduleId"], "chef_notes")

    if (mode == "collection") {
        val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "Chef's Notes")
        val notes = JsonPointerStore.resolveObjectList(surface.dataModel, def.props["notes"])

        Card(
            colors = CardDefaults.cardColors(containerColor = tokens.surface),
            border = BorderStroke(1.dp, tokens.border),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(title, style = MaterialTheme.typography.titleMedium, color = tokens.onSurface)
                        Text(
                            text = if (notes.isEmpty()) "No saved notes yet" else "${notes.size} saved technique note${if (notes.size == 1) "" else "s"}",
                            style = MaterialTheme.typography.bodySmall,
                            color = tokens.onSurfaceVariant,
                        )
                    }
                    if (canRemove) {
                        IconButton(
                            onClick = { emitAction("kitchen.removeModule", buildJsonObject { put("moduleId", moduleId) }) },
                            modifier = Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp),
                        ) {
                            Icon(Icons.Rounded.Close, contentDescription = "Remove from My Kitchen", tint = tokens.onSurfaceVariant)
                        }
                    }
                }

                if (notes.isEmpty()) {
                    Text(
                        text = "Ask Chef about any cooking technique, substitution, or ratio and tap Save to keep it here.",
                        style = MaterialTheme.typography.bodySmall,
                        color = tokens.onSurfaceVariant,
                    )
                } else {
                    notes.forEach { note ->
                        val noteId = note["id"]?.jsonPrimitive?.contentOrNull
                            ?: note["noteId"]?.jsonPrimitive?.contentOrNull
                            ?: ""
                        val noteTitle = note["title"]?.jsonPrimitive?.contentOrNull.orEmpty()
                        val noteCategory = note["category"]?.jsonPrimitive?.contentOrNull ?: "Technique"
                        val noteSummary = note["summary"]?.jsonPrimitive?.contentOrNull.orEmpty()
                        val noteBullets = (note["bullets"] as? JsonArray).orEmpty().mapNotNull {
                            (it as? JsonPrimitive)?.contentOrNull
                        }

                        Surface(
                            color = tokens.surfaceVariant,
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                modifier = Modifier.padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Surface(
                                            color = tokens.secondaryContainer,
                                            shape = RoundedCornerShape(6.dp),
                                        ) {
                                            Text(
                                                text = noteCategory,
                                                style = MaterialTheme.typography.labelMedium,
                                                fontWeight = FontWeight.Bold,
                                                color = tokens.onSecondaryContainer,
                                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                            )
                                        }
                                        Text(noteTitle, style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                                    }
                                    IconButton(
                                        onClick = { emitAction("notes.remove", buildJsonObject { put("noteId", noteId) }) },
                                        modifier = Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.DeleteOutline,
                                            contentDescription = "Delete $noteTitle",
                                            tint = tokens.onSurfaceVariant,
                                        )
                                    }
                                }
                                if (noteSummary.isNotBlank()) {
                                    Text(noteSummary, style = MaterialTheme.typography.bodySmall, color = tokens.onSurface)
                                }
                                noteBullets.forEach { bullet ->
                                    Text(
                                        text = "• $bullet",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = tokens.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        return
    }

    // Single-turn CulinaryNoteCard
    val noteId = JsonPointerStore.resolveString(surface.dataModel, def.props["noteId"], def.id)
    val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "Chef's Note")
    val category = JsonPointerStore.resolveString(surface.dataModel, def.props["category"], "Technique")
    val summary = JsonPointerStore.resolveString(surface.dataModel, def.props["summary"])
    val bullets = JsonPointerStore.resolveStringList(surface.dataModel, def.props["bullets"])
    val saveActionLabel = JsonPointerStore.resolveString(surface.dataModel, def.props["saveActionLabel"], "Save to Chef's Notes")
    val savedByProp = JsonPointerStore.resolveBoolean(surface.dataModel, def.props["saved"], false)
    val savedByMap = JsonPointerStore.resolveBoolean(
        surface.dataModel,
        buildJsonObject { put("@path", "/notes/savedById/$noteId") },
        false,
    )
    val isSaved = savedByProp || savedByMap

    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(16.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    color = tokens.secondaryContainer,
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text(
                        text = category,
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        color = tokens.onSecondaryContainer,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                    )
                }
                if (isSaved) {
                    Surface(
                        color = tokens.primaryContainer,
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Text(
                            text = "Saved",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Bold,
                            color = tokens.onPrimaryContainer,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                        )
                    }
                }
            }

            Text(title, style = MaterialTheme.typography.titleMedium, color = tokens.onSurface)
            if (summary.isNotBlank()) {
                Text(summary, style = MaterialTheme.typography.bodyMedium, color = tokens.onSurfaceVariant)
            }
            bullets.forEach { bullet ->
                Text(
                    text = "• $bullet",
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.onSurface,
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedButton(
                    onClick = {
                        emitAction(
                            "notes.save",
                            buildJsonObject {
                                put("noteId", noteId)
                                put("title", title)
                                put("category", category)
                                put("summary", summary)
                                put("bullets", buildJsonArray { bullets.forEach { add(JsonPrimitive(it)) } })
                            },
                        )
                    },
                    enabled = !isSaved,
                    modifier = Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 48.dp),
                ) {
                    Icon(
                        imageVector = if (isSaved) Icons.Rounded.BookmarkAdded else Icons.Rounded.BookmarkAdd,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(if (isSaved) "Saved" else saveActionLabel)
                }
                OutlinedButton(
                    onClick = {
                        emitAction(
                            "chat.reply",
                            buildJsonObject {
                                put("text", "Why does $title work, and how can I adapt it with basic staples?")
                                put("nudgeKind", "explain_why")
                            },
                        )
                    },
                    modifier = Modifier.defaultMinSize(minHeight = 48.dp),
                ) {
                    Text("Why this?")
                }
            }
        }
    }
}

@Composable
private fun EmptyKitchenCardView(
    surface: SurfaceState,
    def: A2UiComponentDef,
    emitAction: (String, JsonObject) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val title = JsonPointerStore.resolveString(surface.dataModel, def.props["title"], "Your kitchen starts quiet")
    val body = JsonPointerStore.resolveString(surface.dataModel, def.props["body"])

    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        border = BorderStroke(1.dp, tokens.border),
        shape = RoundedCornerShape(20.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(22.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            horizontalAlignment = Alignment.Start,
        ) {
            Surface(
                color = tokens.primaryContainer,
                shape = RoundedCornerShape(12.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.Kitchen,
                    contentDescription = null,
                    tint = tokens.onPrimaryContainer,
                    modifier = Modifier.padding(10.dp),
                )
            }
            Text(title, style = MaterialTheme.typography.headlineSmall, color = tokens.onSurface)
            if (body.isNotBlank()) {
                Text(body, style = MaterialTheme.typography.bodyMedium, color = tokens.onSurfaceVariant)
            }
            HorizontalDivider(color = tokens.border)
            Button(
                onClick = { emitAction("nav.openChef", JsonObject(emptyMap())) },
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
            ) {
                Icon(Icons.Rounded.Restaurant, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("Talk to Chef")
            }
        }
    }
}
