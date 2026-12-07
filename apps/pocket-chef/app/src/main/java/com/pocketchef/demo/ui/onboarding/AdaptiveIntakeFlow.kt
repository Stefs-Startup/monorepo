package com.pocketchef.demo.ui.onboarding

import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.pocketchef.demo.domain.engine.BayesianIntentEngine
import com.pocketchef.demo.domain.model.Allergen
import com.pocketchef.demo.domain.model.IntentAxis
import com.pocketchef.demo.ui.PocketChefUiState
import com.pocketchef.demo.ui.theme.LocalPocketChefColors

private val SituationOptions = listOf(
    "feed_family" to "Feed family reliably",
    "cut_waste" to "Stop wasting groceries",
    "going_out_budget" to "Go out without blowing budget",
    "decide_tonight" to "Pick tonight's food fast",
    "quick_weeknights" to "20-min weeknight meals",
)

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
fun AdaptiveIntakeFlow(
    state: PocketChefUiState,
    onToggleGoal: (String) -> Unit,
    onUpdateRhythm: (Int?, Boolean?, Float?, Allergen?) -> Unit,
    onUpdateGuardrail: (Int?, Boolean?, Boolean?) -> Unit,
    onStepChange: (Int) -> Unit,
    onComplete: () -> Unit,
    onLoadPreset: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val tokens = LocalPocketChefColors.current
    val draft = state.onboardingDraft
    val effective = BayesianIntentEngine.effectiveIntent(state.intentState)
    val confidencePct = (state.intentState.confidence * 100).toInt()

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Live Confidence + Preset Skip Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Surface(
                color = tokens.primaryContainer,
                shape = RoundedCornerShape(999.dp),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AutoAwesome,
                        contentDescription = "Intent confidence",
                        tint = tokens.onPrimaryContainer,
                    )
                    Text(
                        text = "Intent Confidence: $confidencePct%",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        color = tokens.onPrimaryContainer,
                    )
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                TextButton(onClick = { onLoadPreset("maya") }) {
                    Text("Maya")
                }
                TextButton(onClick = { onLoadPreset("devon") }) {
                    Text("Devon")
                }
            }
        }

        // Live 6-Axis Intent Telemetry Card so the user sees how signals shape the compiler
        Card(
            colors = CardDefaults.cardColors(containerColor = tokens.surfaceVariant),
            shape = RoundedCornerShape(16.dp),
        ) {
            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = "Beat ${draft.stepIndex + 1} of 3 • Live Intent Vector",
                    style = MaterialTheme.typography.titleSmall,
                    color = tokens.onSurface,
                )
                LinearProgressIndicator(
                    progress = { state.intentState.confidence },
                    modifier = Modifier.fillMaxWidth().height(6.dp),
                    color = tokens.primary,
                    trackColor = tokens.border,
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    IntentAxis.entries.forEach { axis ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                text = "${(effective.get(axis) * 100).toInt()}%",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Bold,
                                color = tokens.primary,
                            )
                            Text(
                                text = axis.shortLabel,
                                style = MaterialTheme.typography.bodySmall,
                                color = tokens.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }

        AnimatedContent(
            targetState = draft.stepIndex,
            label = "OnboardingBeat",
        ) { step ->
            when (step) {
                0 -> BeatOneSituation(
                    selectedGoals = draft.selectedGoals,
                    onToggleGoal = onToggleGoal,
                )
                1 -> BeatTwoRhythm(
                    householdSize = draft.householdSize,
                    hasKids = draft.hasKids,
                    cookToDineRatio = draft.cookToDineRatio,
                    selectedAllergens = draft.selectedAllergens,
                    onUpdateRhythm = onUpdateRhythm,
                )
                else -> BeatThreeGuardrails(
                    weeklyBudgetCents = draft.weeklyBudgetCents,
                    seedFridge = draft.seedFridge,
                    seedFavoriteSpot = draft.seedFavoriteSpot,
                    onUpdateGuardrail = onUpdateGuardrail,
                )
            }
        }

        Spacer(modifier = Modifier.height(4.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (draft.stepIndex > 0) {
                OutlinedButton(
                    onClick = { onStepChange(draft.stepIndex - 1) },
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Back")
                }
            }
            if (draft.stepIndex < 2) {
                Button(
                    onClick = { onStepChange(draft.stepIndex + 1) },
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Next Beat")
                }
            } else {
                Button(
                    onClick = onComplete,
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Compile My App")
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BeatOneSituation(
    selectedGoals: Set<String>,
    onToggleGoal: (String) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        shape = RoundedCornerShape(16.dp),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                text = "What feels hardest about food right now?",
                style = MaterialTheme.typography.headlineSmall,
                color = tokens.onSurface,
            )
            Text(
                text = "Tap any goals that fit. Zero rigid templates — your selections weight our 6-axis Intent Vector immediately.",
                style = MaterialTheme.typography.bodyMedium,
                color = tokens.onSurfaceVariant,
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                SituationOptions.forEach { (id, label) ->
                    val selected = id in selectedGoals
                    FilterChip(
                        selected = selected,
                        onClick = { onToggleGoal(id) },
                        label = { Text(label) },
                        leadingIcon = if (selected) {
                            { Icon(Icons.Rounded.Check, contentDescription = null) }
                        } else null,
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BeatTwoRhythm(
    householdSize: Int,
    hasKids: Boolean,
    cookToDineRatio: Float,
    selectedAllergens: Set<Allergen>,
    onUpdateRhythm: (Int?, Boolean?, Float?, Allergen?) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        shape = RoundedCornerShape(16.dp),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = "Who are you feeding & how do you split nights?",
                style = MaterialTheme.typography.headlineSmall,
                color = tokens.onSurface,
            )
            Text(
                text = "Household Size",
                style = MaterialTheme.typography.titleSmall,
                color = tokens.onSurface,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(1, 2, 4, 5).forEach { count ->
                    FilterChip(
                        selected = householdSize == count,
                        onClick = { onUpdateRhythm(count, null, null, null) },
                        label = { Text(if (count == 5) "5+" else "$count") },
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text("Feeding Kids?", style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                    Text("Enables kid-friendly filters & time constraints", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                }
                Switch(
                    checked = hasKids,
                    onCheckedChange = { onUpdateRhythm(null, it, null, null) },
                )
            }
            Column {
                Text(
                    text = "Cook at Home ${(cookToDineRatio * 100).toInt()}% • Dine Out / Takeout ${100 - (cookToDineRatio * 100).toInt()}%",
                    style = MaterialTheme.typography.titleSmall,
                    color = tokens.primary,
                )
                Slider(
                    value = cookToDineRatio,
                    onValueChange = { onUpdateRhythm(null, null, it, null) },
                    valueRange = 0f..1f,
                )
            }
            Text(
                text = "Hard Allergen Firewall (FoodOn)",
                style = MaterialTheme.typography.titleSmall,
                color = tokens.onSurface,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Allergen.entries.forEach { allergen ->
                    FilterChip(
                        selected = allergen in selectedAllergens,
                        onClick = { onUpdateRhythm(null, null, null, allergen) },
                        label = { Text(allergen.label) },
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun BeatThreeGuardrails(
    weeklyBudgetCents: Int?,
    seedFridge: Boolean,
    seedFavoriteSpot: Boolean,
    onUpdateGuardrail: (Int?, Boolean?, Boolean?) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    Card(
        colors = CardDefaults.cardColors(containerColor = tokens.surface),
        shape = RoundedCornerShape(16.dp),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = "Set your guardrail & zero-typing seed",
                style = MaterialTheme.typography.headlineSmall,
                color = tokens.onSurface,
            )
            Text(
                text = "Weekly All-Food Target (Groceries + Dining Out)",
                style = MaterialTheme.typography.titleSmall,
                color = tokens.onSurface,
            )
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(15000 to "\$150", 22000 to "\$220", 28000 to "\$280", null to "No Cap").forEach { (cents, label) ->
                    FilterChip(
                        selected = weeklyBudgetCents == cents,
                        onClick = { onUpdateGuardrail(cents, null, null) },
                        label = { Text(label) },
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Seed Fridge Snapshot", style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                    Text("Tracks expiring spinach & chicken probabilistically", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                }
                Switch(
                    checked = seedFridge,
                    onCheckedChange = { onUpdateGuardrail(weeklyBudgetCents, it, null) },
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Seed Favorite Neighborhood Spots", style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                    Text("Pre-calibrates Mission tacos & ramen taste profile", style = MaterialTheme.typography.bodySmall, color = tokens.onSurfaceVariant)
                }
                Switch(
                    checked = seedFavoriteSpot,
                    onCheckedChange = { onUpdateGuardrail(weeklyBudgetCents, null, it) },
                )
            }
        }
    }
}
