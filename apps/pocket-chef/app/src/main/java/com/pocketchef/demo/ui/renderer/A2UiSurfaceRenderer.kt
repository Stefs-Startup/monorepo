package com.pocketchef.demo.ui.renderer

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ReceiptLong
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.automirrored.rounded.Undo
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.rounded.Analytics
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.CameraAlt
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.PushPin
import androidx.compose.material.icons.rounded.SwapHoriz
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.pocketchef.demo.domain.engine.AllergenFirewall
import com.pocketchef.demo.domain.engine.BayesianIntentEngine
import com.pocketchef.demo.domain.model.A2UiComponentNode
import com.pocketchef.demo.domain.model.A2UiPrimitiveType
import com.pocketchef.demo.domain.model.ContextWindow
import com.pocketchef.demo.domain.model.DiffType
import com.pocketchef.demo.domain.model.EphemeralSurface
import com.pocketchef.demo.domain.model.FreshnessTier
import com.pocketchef.demo.domain.model.IntentAxis
import com.pocketchef.demo.domain.model.MealMode
import com.pocketchef.demo.domain.model.VetoReason
import com.pocketchef.demo.ui.PocketChefUiState
import com.pocketchef.demo.ui.theme.LocalPocketChefColors

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun A2UiSurfaceRenderer(
    state: PocketChefUiState,
    onLoadPreset: (String) -> Unit,
    onSetContextWindow: (ContextWindow) -> Unit,
    onSetAutoMorph: (Boolean) -> Unit,
    onTogglePin: (String) -> Unit,
    onAcceptProposal: () -> Unit,
    onDismissProposal: () -> Unit,
    onToggleGrocery: (String) -> Unit,
    onMarkPantryUsed: (String) -> Unit,
    onAdjustBudget: (Int) -> Unit,
    onVetoVenue: (String, VetoReason) -> Unit,
    onCycleMealSlot: (String) -> Unit,
    onAcceptNudge: () -> Unit,
    onDismissNudge: () -> Unit,
    onSubmitPrompt: (String) -> Unit,
    onCommitDiff: (DiffType, Set<String>) -> Unit,
    onSelectCandidate: (String, MealMode, Int, Int) -> Unit,
    onDismissEphemeral: () -> Unit,
    onUndoProvenance: (String) -> Unit,
    onToggleInspector: (Boolean) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    var presetMenuExpanded by remember { mutableStateOf(false) }
    var promptText by remember { mutableStateOf("") }

    Scaffold(
        containerColor = tokens.background,
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(
                            text = "${state.intentState.contextWindow.titleLabel} • ${state.intentState.contextWindow.clockLabel}",
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = "Confidence ${(state.intentState.confidence * 100).toInt()}% • Attention ${state.workspace.attentionUsed}/100",
                            style = MaterialTheme.typography.bodySmall,
                            color = tokens.onSurfaceVariant,
                        )
                    }
                },
                actions = {
                    TextButton(onClick = { presetMenuExpanded = true }) {
                        Text("Persona")
                    }
                    DropdownMenu(
                        expanded = presetMenuExpanded,
                        onDismissRequest = { presetMenuExpanded = false },
                    ) {
                        listOf(
                            "cold_start" to "Fresh Cold Start (3-Beat Intake)",
                            "maya" to "Maya (Mom of 4)",
                            "devon" to "Devon (Social Diner)",
                            "couple" to "Hybrid Couple",
                        ).forEach { (id, label) ->
                            DropdownMenuItem(
                                text = { Text(label) },
                                onClick = {
                                    presetMenuExpanded = false
                                    onLoadPreset(id)
                                },
                            )
                        }
                    }
                    IconButton(onClick = { onToggleInspector(true) }) {
                        Icon(
                            imageVector = Icons.Rounded.Analytics,
                            contentDescription = "Open Architecture X-Ray",
                            tint = tokens.primary,
                        )
                    }
                },
            )
        },
        bottomBar = {
            ChefActionDock(
                promptText = promptText,
                onPromptChange = { promptText = it },
                onSend = {
                    onSubmitPrompt(promptText)
                    promptText = ""
                },
                onQuickPrompt = onSubmitPrompt,
            )
        },
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item(key = "context_clock") {
                Row(
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    ContextWindow.entries.forEach { window ->
                        FilterChip(
                            selected = state.intentState.contextWindow == window,
                            onClick = { onSetContextWindow(window) },
                            label = { Text(window.clockLabel) },
                        )
                    }
                }
            }

            item(key = "lenses") {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    state.workspace.activeLenses.forEach { lens ->
                        Surface(
                            color = tokens.secondaryContainer,
                            shape = RoundedCornerShape(999.dp),
                        ) {
                            Text(
                                text = lens,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                                style = MaterialTheme.typography.labelMedium,
                                color = tokens.onSecondaryContainer,
                            )
                        }
                    }
                    if (state.graph.household.hardAllergens.isNotEmpty()) {
                        Surface(
                            color = tokens.errorContainer,
                            shape = RoundedCornerShape(999.dp),
                        ) {
                            Text(
                                text = "Firewall: No ${state.graph.household.hardAllergens.joinToString { it.label }}",
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                                style = MaterialTheme.typography.labelMedium,
                                color = tokens.onErrorContainer,
                            )
                        }
                    }
                }
            }

            state.lastChefBanner?.let { banner ->
                item(key = "chef_banner") {
                    Surface(
                        color = tokens.primaryContainer,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(Icons.Rounded.AutoAwesome, contentDescription = null, tint = tokens.onPrimaryContainer, modifier = Modifier.size(18.dp))
                            Text(
                                text = banner,
                                style = MaterialTheme.typography.bodySmall,
                                color = tokens.onPrimaryContainer,
                            )
                        }
                    }
                }
            }

            state.workspace.pendingProposal?.let { proposal ->
                item(key = "layout_proposal") {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = tokens.secondaryContainer),
                        border = BorderStroke(1.dp, tokens.secondary),
                        shape = RoundedCornerShape(14.dp),
                    ) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = "Stability Guard Proposal • ${proposal.title}",
                                style = MaterialTheme.typography.titleSmall,
                                color = tokens.onSecondaryContainer,
                            )
                            Text(
                                text = proposal.rationale,
                                style = MaterialTheme.typography.bodySmall,
                                color = tokens.onSecondaryContainer,
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = onAcceptProposal,
                                    colors = ButtonDefaults.buttonColors(containerColor = tokens.secondary),
                                ) {
                                    Text("Accept Change")
                                }
                                TextButton(onClick = onDismissProposal) {
                                    Text("Keep Current Layout")
                                }
                            }
                        }
                    }
                }
            }

            items(state.workspace.nodes, key = { it.id }) { node ->
                RenderPrimitiveNode(
                    node = node,
                    state = state,
                    onTogglePin = { onTogglePin(node.type) },
                    onToggleGrocery = onToggleGrocery,
                    onMarkPantryUsed = onMarkPantryUsed,
                    onAdjustBudget = onAdjustBudget,
                    onVetoVenue = onVetoVenue,
                    onCycleMealSlot = onCycleMealSlot,
                    onAcceptNudge = onAcceptNudge,
                    onDismissNudge = onDismissNudge,
                )
            }

            item(key = "bottom_pad") {
                Spacer(modifier = Modifier.height(12.dp))
            }
        }
    }

    state.workspace.ephemeralSurface?.let { sheet ->
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = onDismissEphemeral,
            sheetState = sheetState,
        ) {
            EphemeralSheetContent(
                surface = sheet,
                onCommitDiff = onCommitDiff,
                onSelectCandidate = onSelectCandidate,
                onDismiss = onDismissEphemeral,
            )
        }
    }

    if (state.inspectorOpen) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { onToggleInspector(false) },
            sheetState = sheetState,
        ) {
            ArchitectureInspectorSheet(
                state = state,
                onSetAutoMorph = onSetAutoMorph,
                onUndoProvenance = onUndoProvenance,
                onClose = { onToggleInspector(false) },
            )
        }
    }
}

@Composable
private fun RenderPrimitiveNode(
    node: A2UiComponentNode,
    state: PocketChefUiState,
    onTogglePin: () -> Unit,
    onToggleGrocery: (String) -> Unit,
    onMarkPantryUsed: (String) -> Unit,
    onAdjustBudget: (Int) -> Unit,
    onVetoVenue: (String, VetoReason) -> Unit,
    onCycleMealSlot: (String) -> Unit,
    onAcceptNudge: () -> Unit,
    onDismissNudge: () -> Unit,
) {
    when (node.type) {
        A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER.wireId -> {
            val nudge = state.workspace.activeNudge ?: return
            TradeoffNudgeCard(
                title = nudge.title,
                body = nudge.body,
                actionLabel = nudge.actionLabel,
                accent = nudge.accent,
                onAccept = onAcceptNudge,
                onDismiss = onDismissNudge,
            )
        }
        A2UiPrimitiveType.WEEK_TIMELINE_STRIP.wireId -> WeekTimelineCard(
            state = state,
            pinned = node.pinned,
            onTogglePin = onTogglePin,
            onCycleSlot = onCycleMealSlot,
        )
        A2UiPrimitiveType.SMART_CHECKLIST.wireId -> SmartChecklistCard(
            state = state,
            pinned = node.pinned,
            onTogglePin = onTogglePin,
            onToggleGrocery = onToggleGrocery,
        )
        A2UiPrimitiveType.BUDGET_PULSE_GAUGE.wireId -> BudgetPulseCard(
            state = state,
            pinned = node.pinned,
            onTogglePin = onTogglePin,
            onAdjustBudget = onAdjustBudget,
        )
        A2UiPrimitiveType.DECISION_DECK.wireId -> DecisionDeckCard(
            state = state,
            pinned = node.pinned,
            onTogglePin = onTogglePin,
            onVetoVenue = onVetoVenue,
        )
        A2UiPrimitiveType.PANTRY_TICKER.wireId -> PantryTickerCard(
            state = state,
            pinned = node.pinned,
            onTogglePin = onTogglePin,
            onMarkUsed = onMarkPantryUsed,
        )
        A2UiPrimitiveType.SPOT_MAP_CARD.wireId -> SpotMapCard(
            state = state,
            pinned = node.pinned,
            onTogglePin = onTogglePin,
            onVetoVenue = onVetoVenue,
        )
    }
}

@Composable
private fun PrimitiveCardShell(
    title: String,
    subtitle: String,
    pointer: String,
    pinned: Boolean,
    onTogglePin: () -> Unit,
    content: @Composable () -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .animateContentSize(),
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        border = BorderStroke(1.dp, if (pinned) tokens.primary else tokens.border),
        shape = RoundedCornerShape(16.dp),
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
                    Text(text = title, style = MaterialTheme.typography.titleMedium, color = tokens.onSurface)
                    Text(
                        text = "$subtitle • $pointer",
                        style = MaterialTheme.typography.bodySmall,
                        color = tokens.onSurfaceVariant,
                    )
                }
                IconButton(onClick = onTogglePin) {
                    Icon(
                        imageVector = if (pinned) Icons.Rounded.PushPin else Icons.Outlined.PushPin,
                        contentDescription = if (pinned) "Unpin card" else "Pin card",
                        tint = if (pinned) tokens.primary else tokens.onSurfaceVariant,
                    )
                }
            }
            content()
        }
    }
}

@Composable
private fun TradeoffNudgeCard(
    title: String,
    body: String,
    actionLabel: String,
    accent: String,
    onAccept: () -> Unit,
    onDismiss: () -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val bg = when (accent) {
        "green" -> tokens.primaryContainer
        "blue" -> tokens.secondaryContainer
        else -> tokens.warningContainer
    }
    val fg = when (accent) {
        "green" -> tokens.onPrimaryContainer
        "blue" -> tokens.onSecondaryContainer
        else -> tokens.onWarningContainer
    }
    Card(
        colors = CardDefaults.cardColors(containerColor = bg),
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
                Text(text = title, style = MaterialTheme.typography.titleSmall, color = fg, modifier = Modifier.weight(1f))
                IconButton(onClick = onDismiss) {
                    Icon(Icons.Rounded.Close, contentDescription = "Dismiss nudge", tint = fg, modifier = Modifier.size(18.dp))
                }
            }
            Text(text = body, style = MaterialTheme.typography.bodySmall, color = fg)
            Button(onClick = onAccept) {
                Text(actionLabel)
            }
        }
    }
}

@Composable
private fun WeekTimelineCard(
    state: PocketChefUiState,
    pinned: Boolean,
    onTogglePin: () -> Unit,
    onCycleSlot: (String) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    PrimitiveCardShell(
        title = "Week Plan Strip",
        subtitle = "${state.graph.mealSlots.size} slots • Tap to swap",
        pointer = A2UiPrimitiveType.WEEK_TIMELINE_STRIP.boundPointer,
        pinned = pinned,
        onTogglePin = onTogglePin,
    ) {
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            state.graph.mealSlots.forEach { slot ->
                Card(
                    onClick = { onCycleSlot(slot.slotId) },
                    colors = CardDefaults.cardColors(containerColor = tokens.surfaceVariant),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(slot.dayLabel, style = MaterialTheme.typography.labelMedium, color = tokens.primary, fontWeight = FontWeight.Bold)
                            Text(slot.mode.label, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                        }
                        Text(slot.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, color = tokens.onSurface)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.SwapHoriz, contentDescription = null, modifier = Modifier.size(14.dp), tint = tokens.secondary)
                            Text(
                                text = "${if (slot.prepMinutes > 0) "${slot.prepMinutes}m • " else ""}\$${slot.estimatedCostCents / 100}",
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

@Composable
private fun SmartChecklistCard(
    state: PocketChefUiState,
    pinned: Boolean,
    onTogglePin: () -> Unit,
    onToggleGrocery: (String) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val unchecked = state.graph.shoppingList.count { !it.checked }
    PrimitiveCardShell(
        title = "Smart Grocery List",
        subtitle = "$unchecked remaining • Aisle-grouped",
        pointer = A2UiPrimitiveType.SMART_CHECKLIST.boundPointer,
        pinned = pinned,
        onTogglePin = onTogglePin,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            state.graph.shoppingList.forEach { item ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(
                            checked = item.checked,
                            onCheckedChange = { onToggleGrocery(item.itemId) },
                        )
                        Column {
                            Text(
                                text = "${item.name} (${item.quantity})",
                                style = MaterialTheme.typography.bodyMedium.copy(
                                    textDecoration = if (item.checked) TextDecoration.LineThrough else TextDecoration.None,
                                ),
                                color = if (item.checked) tokens.onSurfaceVariant else tokens.onSurface,
                            )
                            Text(
                                text = "${item.aisle}${if (item.pantryDeduped) " • Pantry deduped" else ""}",
                                style = MaterialTheme.typography.bodySmall,
                                color = if (item.pantryDeduped) tokens.primary else tokens.onSurfaceVariant,
                            )
                        }
                    }
                    Text(
                        text = "\$${"%.2f".format(item.estimatedCostCents / 100.0)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = tokens.onSurfaceVariant,
                    )
                }
            }
        }
    }
}

@Composable
private fun BudgetPulseCard(
    state: PocketChefUiState,
    pinned: Boolean,
    onTogglePin: () -> Unit,
    onAdjustBudget: (Int) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val b = state.graph.budget
    val runwayDollars = b.remainingRunwayCents / 100
    PrimitiveCardShell(
        title = "Budget Runway",
        subtitle = "\$$runwayDollars unallocated of \$${b.weeklyTargetCents / 100}/wk",
        pointer = A2UiPrimitiveType.BUDGET_PULSE_GAUGE.boundPointer,
        pinned = pinned,
        onTogglePin = onTogglePin,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LinearProgressIndicator(
                progress = { b.utilizationRatio.coerceIn(0f, 1f) },
                modifier = Modifier.fillMaxWidth().height(8.dp),
                color = if (b.utilizationRatio >= 0.85f) tokens.error else tokens.primary,
                trackColor = tokens.surfaceVariant,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("Grocery \$${b.grocerySpentCents / 100}", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                Text("Dining \$${b.diningSpentCents / 100}", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                Text("Planned \$${b.plannedCommittedCents / 100}", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
            }
            Slider(
                value = b.weeklyTargetCents.toFloat(),
                onValueChange = { onAdjustBudget((it / 1000).toInt() * 1000) },
                valueRange = 14000f..36000f,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DecisionDeckCard(
    state: PocketChefUiState,
    pinned: Boolean,
    onTogglePin: () -> Unit,
    onVetoVenue: (String, VetoReason) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val safeVenues = AllergenFirewall.filterSafeVenues(state.graph.venues, state.graph.household.hardAllergens).take(3)
    PrimitiveCardShell(
        title = "Tonight Decision Deck",
        subtitle = "Filtered by budget & allergen firewall",
        pointer = A2UiPrimitiveType.DECISION_DECK.boundPointer,
        pinned = pinned,
        onTogglePin = onTogglePin,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            safeVenues.forEach { venue ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = tokens.surfaceVariant),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(venue.name, style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                            Text("\$${venue.avgPerPersonCents / 100}/pp", style = MaterialTheme.typography.titleSmall, color = tokens.primary)
                        }
                        Text(
                            text = "${venue.cuisine} • ${venue.neighborhood} • ${venue.vibeTag} • ${venue.matchScore}% match",
                            style = MaterialTheme.typography.bodySmall,
                            color = tokens.onSurfaceVariant,
                        )
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf(VetoReason.TOO_PRICEY, VetoReason.TOO_NOISY, VetoReason.NOT_IN_MOOD).forEach { reason ->
                                AssistChip(
                                    onClick = { onVetoVenue(venue.venueId, reason) },
                                    label = { Text(reason.label) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PantryTickerCard(
    state: PocketChefUiState,
    pinned: Boolean,
    onTogglePin: () -> Unit,
    onMarkUsed: (String) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val active = state.graph.inventory.filter { it.freshnessTier != FreshnessTier.DEPLETED }
    PrimitiveCardShell(
        title = "Fridge Use-Soon Ticker",
        subtitle = "Probabilistic freshness decay • Zero barcode logging",
        pointer = A2UiPrimitiveType.PANTRY_TICKER.boundPointer,
        pinned = pinned,
        onTogglePin = onTogglePin,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            active.forEach { item ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(item.name, style = MaterialTheme.typography.bodyMedium, color = tokens.onSurface)
                        Text(
                            text = "${item.freshnessTier.label} • Est. ${item.expiresInDays}d left (${item.confidenceTier})",
                            style = MaterialTheme.typography.bodySmall,
                            color = if (item.expiresInDays <= 2) tokens.error else tokens.onSurfaceVariant,
                        )
                    }
                    OutlinedButton(onClick = { onMarkUsed(item.itemId) }) {
                        Text("Used Up")
                    }
                }
            }
        }
    }
}

@Composable
private fun SpotMapCard(
    state: PocketChefUiState,
    pinned: Boolean,
    onTogglePin: () -> Unit,
    onVetoVenue: (String, VetoReason) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val spots = AllergenFirewall.filterSafeVenues(state.graph.venues, state.graph.household.hardAllergens).take(3)
    PrimitiveCardShell(
        title = "Neighborhood Spot Radar",
        subtitle = "${state.graph.household.neighborhood} • Places API Grounded",
        pointer = A2UiPrimitiveType.SPOT_MAP_CARD.boundPointer,
        pinned = pinned,
        onTogglePin = onTogglePin,
    ) {
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            spots.forEach { spot ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = tokens.secondaryContainer),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(spot.name, style = MaterialTheme.typography.titleSmall, color = tokens.onSecondaryContainer)
                        Text("${spot.vibeTag} • \$${spot.avgPerPersonCents / 100}/pp", style = MaterialTheme.typography.bodySmall, color = tokens.onSecondaryContainer)
                        TextButton(onClick = { onVetoVenue(spot.venueId, VetoReason.NOT_IN_MOOD) }) {
                            Text("Skip Spot")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ChefActionDock(
    promptText: String,
    onPromptChange: (String) -> Unit,
    onSend: () -> Unit,
    onQuickPrompt: (String) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    Surface(
        color = tokens.surface,
        tonalElevation = 3.dp,
        shadowElevation = 6.dp,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                AssistChip(
                    onClick = { onQuickPrompt("Spent \$118 out last night") },
                    label = { Text("Spent \$118 out") },
                )
                AssistChip(
                    onClick = { onQuickPrompt("Kids refused pasta — 15m pivot") },
                    label = { Text("Kids 15m pivot") },
                )
                AssistChip(
                    onClick = { onQuickPrompt("Lively tacos <\$35/pp w/ 4 friends") },
                    label = { Text("Tacos <\$35/pp") },
                )
                AssistChip(
                    onClick = { onQuickPrompt("Snap Trader Joe's receipt") },
                    leadingIcon = { Icon(Icons.AutoMirrored.Rounded.ReceiptLong, contentDescription = null, modifier = Modifier.size(16.dp)) },
                    label = { Text("Scan Receipt") },
                )
                AssistChip(
                    onClick = { onQuickPrompt("Scan fridge") },
                    leadingIcon = { Icon(Icons.Rounded.CameraAlt, contentDescription = null, modifier = Modifier.size(16.dp)) },
                    label = { Text("Scan Fridge") },
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = promptText,
                    onValueChange = onPromptChange,
                    placeholder = { Text("Ask your pocket chef...") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(999.dp),
                )
                IconButton(onClick = onSend) {
                    Icon(Icons.AutoMirrored.Rounded.Send, contentDescription = "Send prompt", tint = tokens.primary)
                }
            }
        }
    }
}

@Composable
private fun EphemeralSheetContent(
    surface: EphemeralSurface,
    onCommitDiff: (DiffType, Set<String>) -> Unit,
    onSelectCandidate: (String, MealMode, Int, Int) -> Unit,
    onDismiss: () -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        when (surface) {
            is EphemeralSurface.DiffConfirmSheet -> {
                var selected by remember(surface.diff.diffId) {
                    mutableStateOf(surface.diff.items.filter { it.selectedByDefault }.map { it.id }.toSet())
                }
                Text(surface.diff.title, style = MaterialTheme.typography.headlineSmall, color = tokens.onSurface)
                Text(surface.diff.subtitle, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                surface.diff.items.forEach { item ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(
                            checked = item.id in selected,
                            onCheckedChange = { checked ->
                                selected = if (checked) selected + item.id else selected - item.id
                            },
                        )
                        Column {
                            Text(item.label, style = MaterialTheme.typography.bodyMedium, color = tokens.onSurface)
                            Text(item.detail, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { onCommitDiff(surface.diff.type, selected) }, modifier = Modifier.weight(1f)) {
                        Text("Apply Selected (${selected.size})")
                    }
                    OutlinedButton(onClick = onDismiss) {
                        Text("Cancel")
                    }
                }
            }

            is EphemeralSurface.DecisionSheet -> {
                Text(surface.title, style = MaterialTheme.typography.headlineSmall, color = tokens.onSurface)
                Text(surface.subtitle, style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                if (surface.mode == "DINING") {
                    surface.venues.forEach { venue ->
                        Card(
                            onClick = { onSelectCandidate(venue.name, MealMode.DINE_OUT, venue.avgPerPersonCents, 0) },
                            colors = CardDefaults.cardColors(containerColor = tokens.surfaceVariant),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(14.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(venue.name, style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                                    Text("${venue.cuisine} • ${venue.vibeTag}", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                                }
                                Text("\$${venue.avgPerPersonCents / 100}/pp", style = MaterialTheme.typography.titleSmall, color = tokens.primary)
                            }
                        }
                    }
                } else {
                    surface.recipes.forEach { recipe ->
                        Card(
                            onClick = { onSelectCandidate(recipe.title, MealMode.COOK, recipe.costPerServingCents * 2, recipe.prepMinutes) },
                            colors = CardDefaults.cardColors(containerColor = tokens.surfaceVariant),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(14.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(recipe.title, style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                                    Text("${recipe.prepMinutes}m • \$${recipe.costPerServingCents / 100}/serv", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                                }
                                Text("Select", style = MaterialTheme.typography.labelMedium, color = tokens.primary)
                            }
                        }
                    }
                }
            }
        }
        Spacer(modifier = Modifier.height(16.dp))
    }
}

@Composable
private fun ArchitectureInspectorSheet(
    state: PocketChefUiState,
    onSetAutoMorph: (Boolean) -> Unit,
    onUndoProvenance: (String) -> Unit,
    onClose: () -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    var selectedTab by remember { mutableIntStateOf(0) }
    val effective = BayesianIntentEngine.effectiveIntent(state.intentState)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Architecture X-Ray", style = MaterialTheme.typography.headlineSmall, color = tokens.onSurface)
            TextButton(onClick = onClose) { Text("Close") }
        }

        TabRow(selectedTabIndex = selectedTab) {
            Tab(selected = selectedTab == 0, onClick = { selectedTab = 0 }, text = { Text("Intent") })
            Tab(selected = selectedTab == 1, onClick = { selectedTab = 1 }, text = { Text("Scorer") })
            Tab(selected = selectedTab == 2, onClick = { selectedTab = 2 }, text = { Text("A2UI Wire") })
        }

        when (selectedTab) {
            0 -> {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    IntentAxis.entries.forEach { axis ->
                        val b = state.intentState.baseline.get(axis)
                        val e = effective.get(axis)
                        Column {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(axis.shortLabel, style = MaterialTheme.typography.labelMedium, color = tokens.onSurface)
                                Text("Base ${(b * 100).toInt()}% • Effective ${(e * 100).toInt()}%", style = MaterialTheme.typography.bodySmall, color = tokens.primary)
                            }
                            LinearProgressIndicator(
                                progress = { e },
                                modifier = Modifier.fillMaxWidth().height(6.dp),
                                color = tokens.primary,
                                trackColor = tokens.surfaceVariant,
                            )
                        }
                    }
                    HorizontalDivider()
                    Text("Provenance Log (Tap Undo)", style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                    state.intentState.provenance.take(5).forEach { entry ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(entry.summary, style = MaterialTheme.typography.bodySmall, color = tokens.onSurface)
                                Text("${entry.source.label} • ${entry.timestampLabel}", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                            }
                            IconButton(onClick = { onUndoProvenance(entry.id) }) {
                                Icon(Icons.AutoMirrored.Rounded.Undo, contentDescription = "Undo intent change")
                            }
                        }
                    }
                }
            }

            1 -> {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Fluid Auto-Morph", style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                            Text("Off = Calm Ask-First proposals • On = Auto-swap at Δ≥0.12", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                        }
                        Switch(checked = state.autoMorphEnabled, onCheckedChange = onSetAutoMorph)
                    }
                    HorizontalDivider()
                    state.workspace.scoreBreakdowns.forEach { row ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text("${row.primitive.displayName} (${row.status.label})", style = MaterialTheme.typography.bodySmall, color = tokens.onSurface)
                            Text("%.2f".format(row.totalScore), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Bold, color = tokens.primary)
                        }
                    }
                }
            }

            else -> {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    state.wireLog.take(4).forEach { ev ->
                        Card(colors = CardDefaults.cardColors(containerColor = tokens.surfaceVariant)) {
                            Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text("#${ev.seq} ${ev.messageType} • ${ev.summary}", style = MaterialTheme.typography.labelMedium, color = tokens.primary)
                                Text(ev.jsonPayload, style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace), maxLines = 8, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
        }
        Spacer(modifier = Modifier.height(16.dp))
    }
}
