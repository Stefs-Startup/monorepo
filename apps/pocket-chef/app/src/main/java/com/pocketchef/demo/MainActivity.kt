package com.pocketchef.demo

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.pocketchef.demo.ui.PocketChefViewModel
import com.pocketchef.demo.ui.onboarding.AdaptiveIntakeFlow
import com.pocketchef.demo.ui.renderer.A2UiSurfaceRenderer
import com.pocketchef.demo.ui.theme.LocalPocketChefColors
import com.pocketchef.demo.ui.theme.PocketChefTheme

class MainActivity : ComponentActivity() {

    private val viewModel: PocketChefViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            PocketChefTheme {
                val state by viewModel.uiState.collectAsStateWithLifecycle()
                val tokens = LocalPocketChefColors.current

                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = tokens.background,
                ) {
                    if (!state.onboardingComplete) {
                        AdaptiveIntakeFlow(
                            state = state,
                            onToggleGoal = viewModel::toggleOnboardingGoal,
                            onUpdateRhythm = viewModel::updateOnboardingRhythm,
                            onUpdateGuardrail = viewModel::updateOnboardingGuardrail,
                            onStepChange = viewModel::setOnboardingStep,
                            onComplete = viewModel::completeOnboarding,
                            onLoadPreset = viewModel::loadPreset,
                            modifier = Modifier.safeDrawingPadding(),
                        )
                    } else {
                        A2UiSurfaceRenderer(
                            state = state,
                            onLoadPreset = viewModel::loadPreset,
                            onSetContextWindow = viewModel::setContextWindow,
                            onSetAutoMorph = viewModel::setAutoMorph,
                            onTogglePin = viewModel::toggleCardPin,
                            onAcceptProposal = viewModel::acceptLayoutProposal,
                            onDismissProposal = viewModel::dismissLayoutProposal,
                            onToggleGrocery = viewModel::toggleGroceryItem,
                            onMarkPantryUsed = viewModel::markPantryItemUsed,
                            onAdjustBudget = viewModel::adjustWeeklyBudget,
                            onVetoVenue = viewModel::vetoVenue,
                            onCycleMealSlot = viewModel::cycleMealSlotMode,
                            onAcceptNudge = viewModel::acceptTradeoffNudge,
                            onDismissNudge = viewModel::dismissTradeoffNudge,
                            onSubmitPrompt = viewModel::submitChefPrompt,
                            onCommitDiff = viewModel::commitDiff,
                            onSelectCandidate = viewModel::selectDecisionCandidate,
                            onDismissEphemeral = viewModel::dismissEphemeral,
                            onUndoProvenance = viewModel::undoIntentLearning,
                            onToggleInspector = viewModel::setInspectorOpen,
                        )
                    }
                }
            }
        }
    }
}
