package com.pocketchef.demo

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.pocketchef.demo.ui.PocketChefApp
import com.pocketchef.demo.ui.PocketChefViewModel
import com.pocketchef.demo.ui.theme.LocalPocketChefColors
import com.pocketchef.demo.ui.theme.PocketChefTheme

class MainActivity : ComponentActivity() {

    private val viewModel: PocketChefViewModel by viewModels {
        PocketChefViewModel.factory(applicationContext)
    }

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
                    PocketChefApp(
                        state = state,
                        onSelectTab = viewModel::selectTab,
                        onSendMessage = viewModel::sendUserMessage,
                        onAction = viewModel::onA2UiAction,
                        onForgetFact = viewModel::forgetFact,
                        onResetDayOne = viewModel::resetToDayOne,
                        onToggleMemorySheet = viewModel::setMemorySheetOpen,
                        onToggleXraySheet = viewModel::setXraySheetOpen,
                        onToggleServerSettingsSheet = viewModel::setServerSettingsOpen,
                        onUpdateServerConfig = viewModel::updateServerConfig,
                        onTestServerConnection = viewModel::testServerConnection,
                        onFlushEvalQueue = viewModel::flushEvalQueueNow,
                        onSelectTurnRating = viewModel::selectTurnRating,
                        onToggleFeedbackTag = viewModel::toggleTurnFeedbackTag,
                        onUpdateFeedbackComment = viewModel::updateTurnFeedbackComment,
                        onSubmitTurnFeedback = viewModel::submitTurnFeedback,
                    )
                }
            }
        }
    }
}
