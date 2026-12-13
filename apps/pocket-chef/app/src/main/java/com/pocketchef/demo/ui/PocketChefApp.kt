package com.pocketchef.demo.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.CheckCircleOutline
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Kitchen
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.ThumbDownOffAlt
import androidx.compose.material.icons.rounded.ThumbUpOffAlt
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.pocketchef.demo.BuildConfig
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
import com.pocketchef.demo.domain.model.ConnectionState
import com.pocketchef.demo.domain.model.EvalRating
import com.pocketchef.demo.domain.model.EvalTag
import com.pocketchef.demo.domain.model.TransportMode
import com.pocketchef.demo.ui.renderer.A2UiSurfaceView
import com.pocketchef.demo.ui.theme.LocalPocketChefColors
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PocketChefApp(
    state: PocketChefUiState,
    onSelectTab: (AppTab) -> Unit,
    onSendMessage: (String) -> Unit,
    onAction: (A2UiClientActionEnvelope) -> Unit,
    onForgetFact: (String) -> Unit,
    onResetDayOne: () -> Unit,
    onToggleMemorySheet: (Boolean) -> Unit,
    onToggleXraySheet: (Boolean) -> Unit,
    onToggleServerSettingsSheet: (Boolean) -> Unit,
    onUpdateServerConfig: (String, TransportMode) -> Unit,
    onTestServerConnection: (String) -> Unit,
    onFlushEvalQueue: () -> Unit,
    onSelectTurnRating: (String, EvalRating) -> Unit,
    onToggleFeedbackTag: (String, EvalTag) -> Unit,
    onUpdateFeedbackComment: (String, String) -> Unit,
    onSubmitTurnFeedback: (String) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    var menuExpanded by remember { mutableStateOf(false) }
    var draftMessage by remember { mutableStateOf("") }

    val memoryCountText = if (state.memory.learnedFacts.isEmpty()) {
        "Day 1"
    } else {
        "${state.memory.learnedFacts.size} facts • ${state.memory.graduatedModules.size} on My Kitchen"
    }
    val subtitle = "${state.connectionState.label} • $memoryCountText"

    Scaffold(
        modifier = Modifier
            .fillMaxSize()
            .imePadding(),
        containerColor = tokens.background,
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(
                            text = "Pocket Chef",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold,
                            color = tokens.onSurface,
                        )
                        Text(
                            text = subtitle,
                            style = MaterialTheme.typography.bodySmall,
                            color = when (state.connectionState) {
                                ConnectionState.LIVE_SERVER -> tokens.primary
                                ConnectionState.OFFLINE_FALLBACK -> tokens.onWarningContainer
                                ConnectionState.LOCAL_ONLY -> tokens.onSurfaceVariant
                            },
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                },
                actions = {
                    IconButton(
                        onClick = { onToggleServerSettingsSheet(true) },
                        modifier = Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp),
                    ) {
                        Icon(
                            imageVector = when (state.connectionState) {
                                ConnectionState.LIVE_SERVER -> Icons.Rounded.CloudDone
                                ConnectionState.OFFLINE_FALLBACK -> Icons.Rounded.CloudOff
                                ConnectionState.LOCAL_ONLY -> Icons.Rounded.Settings
                            },
                            contentDescription = "Server & Eval Loop settings",
                            tint = when (state.connectionState) {
                                ConnectionState.LIVE_SERVER -> tokens.primary
                                ConnectionState.OFFLINE_FALLBACK -> tokens.onWarningContainer
                                ConnectionState.LOCAL_ONLY -> tokens.onSurfaceVariant
                            },
                        )
                    }
                    IconButton(
                        onClick = { onToggleMemorySheet(true) },
                        modifier = Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp),
                    ) {
                        if (state.memory.learnedFacts.isNotEmpty()) {
                            BadgedBox(
                                badge = {
                                    Badge { Text("${state.memory.learnedFacts.size}") }
                                },
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Psychology,
                                    contentDescription = "What Chef knows about you",
                                    tint = tokens.primary,
                                )
                            }
                        } else {
                            Icon(
                                imageVector = Icons.Rounded.Psychology,
                                contentDescription = "What Chef knows about you",
                                tint = tokens.onSurfaceVariant,
                            )
                        }
                    }
                    Box {
                        IconButton(
                            onClick = { menuExpanded = true },
                            modifier = Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp),
                        ) {
                            Icon(Icons.Rounded.MoreVert, contentDescription = "More options", tint = tokens.onSurface)
                        }
                        DropdownMenu(
                            expanded = menuExpanded,
                            onDismissRequest = { menuExpanded = false },
                        ) {
                            DropdownMenuItem(
                                text = { Text("Server & Eval Loop") },
                                onClick = {
                                    menuExpanded = false
                                    onToggleServerSettingsSheet(true)
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("A2UI Stream X-Ray (Dev)") },
                                onClick = {
                                    menuExpanded = false
                                    onToggleXraySheet(true)
                                },
                            )
                            HorizontalDivider()
                            DropdownMenuItem(
                                text = { Text("Start Fresh (Day 1)") },
                                onClick = {
                                    menuExpanded = false
                                    onResetDayOne()
                                },
                            )
                        }
                    }
                },
            )
        },
        bottomBar = {
            Column {
                if (state.activeTab == AppTab.CHEF) {
                    ChefComposerBar(
                        text = draftMessage,
                        onTextChange = { draftMessage = it },
                        onSend = {
                            if (draftMessage.isNotBlank()) {
                                onSendMessage(draftMessage)
                                draftMessage = ""
                            }
                        },
                    )
                }
                NavigationBar(containerColor = tokens.surface) {
                    NavigationBarItem(
                        selected = state.activeTab == AppTab.CHEF,
                        onClick = { onSelectTab(AppTab.CHEF) },
                        icon = { Icon(Icons.Rounded.ChatBubbleOutline, contentDescription = "Chef conversation") },
                        label = { Text(AppTab.CHEF.label) },
                    )
                    NavigationBarItem(
                        selected = state.activeTab == AppTab.MY_KITCHEN,
                        onClick = { onSelectTab(AppTab.MY_KITCHEN) },
                        icon = {
                            if (state.unseenKitchenCount > 0) {
                                BadgedBox(badge = { Badge { Text("${state.unseenKitchenCount}") } }) {
                                    Icon(Icons.Rounded.Kitchen, contentDescription = "My Kitchen")
                                }
                            } else {
                                Icon(Icons.Rounded.Kitchen, contentDescription = "My Kitchen")
                            }
                        },
                        label = { Text(AppTab.MY_KITCHEN.label) },
                    )
                }
            }
        },
    ) { innerPadding ->
        when (state.activeTab) {
            AppTab.CHEF -> ChefConversationPane(
                state = state,
                contentPadding = innerPadding,
                onAction = onAction,
                onSelectTurnRating = onSelectTurnRating,
                onToggleFeedbackTag = onToggleFeedbackTag,
                onUpdateFeedbackComment = onUpdateFeedbackComment,
                onSubmitTurnFeedback = onSubmitTurnFeedback,
            )

            AppTab.MY_KITCHEN -> MyKitchenPane(
                state = state,
                contentPadding = innerPadding,
                onAction = onAction,
                onBackToChef = { onSelectTab(AppTab.CHEF) },
            )
        }
    }

    if (state.memorySheetOpen) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { onToggleMemorySheet(false) },
            sheetState = sheetState,
        ) {
            RelationshipMemorySheet(
                state = state,
                onForgetFact = onForgetFact,
                onResetDayOne = onResetDayOne,
                onClose = { onToggleMemorySheet(false) },
            )
        }
    }

    if (state.xraySheetOpen) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { onToggleXraySheet(false) },
            sheetState = sheetState,
        ) {
            A2UiStreamXRaySheet(
                state = state,
                onClose = { onToggleXraySheet(false) },
            )
        }
    }

    if (state.serverSettingsOpen) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { onToggleServerSettingsSheet(false) },
            sheetState = sheetState,
        ) {
            ServerAndEvalSettingsSheet(
                state = state,
                onUpdateServerConfig = onUpdateServerConfig,
                onTestConnection = onTestServerConnection,
                onFlushQueue = onFlushEvalQueue,
                onClose = { onToggleServerSettingsSheet(false) },
            )
        }
    }
}

@Composable
private fun ChefConversationPane(
    state: PocketChefUiState,
    contentPadding: PaddingValues,
    onAction: (A2UiClientActionEnvelope) -> Unit,
    onSelectTurnRating: (String, EvalRating) -> Unit,
    onToggleFeedbackTag: (String, EvalTag) -> Unit,
    onUpdateFeedbackComment: (String, String) -> Unit,
    onSubmitTurnFeedback: (String) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    val listState = rememberLazyListState()

    LaunchedEffect(state.chatTimeline.size, state.isStreaming) {
        if (state.chatTimeline.isNotEmpty()) {
            listState.animateScrollToItem(state.chatTimeline.lastIndex)
        }
    }

    LazyColumn(
        state = listState,
        modifier = Modifier
            .fillMaxSize()
            .padding(contentPadding),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (!state.fallbackNotice.isNullOrBlank()) {
            item(key = "fallback_notice") {
                Surface(
                    color = tokens.warningContainer,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = state.fallbackNotice,
                        style = MaterialTheme.typography.bodySmall,
                        color = tokens.onWarningContainer,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
            }
        }

        items(state.chatTimeline, key = { it.id }) { item ->
            when (item) {
                is ChatTimelineItem.UserMessage -> {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                    ) {
                        Surface(
                            color = tokens.primary,
                            shape = RoundedCornerShape(topStart = 18.dp, topEnd = 4.dp, bottomEnd = 18.dp, bottomStart = 18.dp),
                            modifier = Modifier.fillMaxWidth(0.84f),
                        ) {
                            Text(
                                text = item.text,
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                                style = MaterialTheme.typography.bodyMedium,
                                color = tokens.onPrimary,
                            )
                        }
                    }
                }

                is ChatTimelineItem.AgentSurface -> {
                    val surface = state.storeState.surfaces[item.surfaceId]
                    if (surface != null) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            A2UiSurfaceView(
                                surface = surface,
                                onAction = onAction,
                            )
                            if (item.surfaceId != "turn_1") {
                                TurnMicroFeedbackBar(
                                    feedback = state.turnFeedback[item.surfaceId] ?: TurnFeedbackUiState(),
                                    onSelectRating = { rating -> onSelectTurnRating(item.surfaceId, rating) },
                                    onToggleTag = { tag -> onToggleFeedbackTag(item.surfaceId, tag) },
                                    onUpdateComment = { note -> onUpdateFeedbackComment(item.surfaceId, note) },
                                    onSubmit = { onSubmitTurnFeedback(item.surfaceId) },
                                )
                            }
                        }
                    }
                }
            }
        }

        if (state.isStreaming) {
            item(key = "streaming_indicator") {
                Text(
                    text = "Chef is streaming UI...",
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.primary,
                    modifier = Modifier.padding(start = 4.dp, bottom = 4.dp),
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TurnMicroFeedbackBar(
    feedback: TurnFeedbackUiState,
    onSelectRating: (EvalRating) -> Unit,
    onToggleTag: (EvalTag) -> Unit,
    onUpdateComment: (String) -> Unit,
    onSubmit: () -> Unit,
) {
    val tokens = LocalPocketChefColors.current

    if (feedback.submitted) {
        Surface(
            color = tokens.primaryContainer,
            shape = RoundedCornerShape(10.dp),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.CheckCircleOutline,
                    contentDescription = null,
                    tint = tokens.onPrimaryContainer,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    text = if (feedback.queuedOffline) "Queued offline — Chef calibrated" else "Thanks — Chef calibrated",
                    style = MaterialTheme.typography.labelMedium,
                    color = tokens.onPrimaryContainer,
                )
            }
        }
        return
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedButton(
                onClick = { onSelectRating(EvalRating.HELPFUL) },
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.ThumbUpOffAlt,
                    contentDescription = "Helpful response",
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(6.dp))
                Text("Helpful", style = MaterialTheme.typography.labelMedium)
            }
            OutlinedButton(
                onClick = { onSelectRating(EvalRating.COACH) },
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Icon(
                    imageVector = Icons.Rounded.ThumbDownOffAlt,
                    contentDescription = "Coach Chef response",
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(6.dp))
                Text("Coach", style = MaterialTheme.typography.labelMedium)
            }
        }

        AnimatedVisibility(visible = feedback.rating == EvalRating.COACH) {
            Surface(
                color = tokens.surfaceVariant,
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = "What should Chef adjust right away?",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = tokens.onSurface,
                    )
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        EvalTag.entries.forEach { tag ->
                            val selected = tag in feedback.selectedTags
                            FilterChip(
                                selected = selected,
                                onClick = { onToggleTag(tag) },
                                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
                                label = {
                                    Text(
                                        text = tag.label,
                                        style = MaterialTheme.typography.labelMedium,
                                        color = if (selected) tokens.onPrimaryContainer else tokens.onSurface,
                                    )
                                },
                            )
                        }
                    }
                    OutlinedTextField(
                        value = feedback.comment,
                        onValueChange = onUpdateComment,
                        placeholder = { Text("Optional coaching note (max 240 chars)") },
                        supportingText = { Text("${feedback.comment.length}/240") },
                        maxLines = 2,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Button(
                        onClick = onSubmit,
                        modifier = Modifier
                            .fillMaxWidth()
                            .defaultMinSize(minHeight = 48.dp),
                    ) {
                        Text("Submit & Calibrate Chef")
                    }
                }
            }
        }
    }
}

@Composable
private fun MyKitchenPane(
    state: PocketChefUiState,
    contentPadding: PaddingValues,
    onAction: (A2UiClientActionEnvelope) -> Unit,
    onBackToChef: () -> Unit,
) {
    val surface = state.storeState.surfaces[MY_KITCHEN_SURFACE_ID]
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(contentPadding)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 14.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (surface != null) {
            A2UiSurfaceView(
                surface = surface,
                onAction = onAction,
            )
        }
        if (state.memory.graduatedModules.isNotEmpty()) {
            OutlinedButton(
                onClick = onBackToChef,
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = 48.dp),
            ) {
                Text("Talk to Chef")
            }
        }
    }
}

@Composable
private fun ChefComposerBar(
    text: String,
    onTextChange: (String) -> Unit,
    onSend: () -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    Surface(
        color = tokens.surface,
        tonalElevation = 2.dp,
        border = BorderStroke(1.dp, tokens.border),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = text,
                onValueChange = onTextChange,
                placeholder = { Text("Ask Chef anything about dinner, craft, or spots...") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { onSend() }),
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(999.dp),
            )
            IconButton(
                onClick = onSend,
                enabled = text.isNotBlank(),
                modifier = Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp),
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Rounded.Send,
                    contentDescription = "Send to Chef",
                    tint = if (text.isNotBlank()) tokens.primary else tokens.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun RelationshipMemorySheet(
    state: PocketChefUiState,
    onForgetFact: (String) -> Unit,
    onResetDayOne: () -> Unit,
    onClose: () -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("What Chef Knows About You", style = MaterialTheme.typography.headlineSmall, color = tokens.onSurface)
            TextButton(
                onClick = onClose,
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
            ) { Text("Close") }
        }
        Text(
            text = "Only things you've actually told me in conversation live here. You can remove anything anytime.",
            style = MaterialTheme.typography.bodySmall,
            color = tokens.onSurfaceVariant,
        )

        if (state.memory.learnedFacts.isEmpty()) {
            Card(
                colors = CardDefaults.cardColors(containerColor = tokens.surfaceVariant),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = "I don't know anything about your kitchen yet — zero prefilled guesses. Chat naturally about dinner, cooking technique, or dining out.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = tokens.onSurface,
                    modifier = Modifier.padding(14.dp),
                )
            }
        } else {
            state.memory.learnedFacts.forEach { fact ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = tokens.surfaceVariant),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(fact.category, style = MaterialTheme.typography.labelMedium, color = tokens.primary, fontWeight = FontWeight.Bold)
                            Text(fact.summary, style = MaterialTheme.typography.bodyMedium, color = tokens.onSurface)
                        }
                        IconButton(
                            onClick = { onForgetFact(fact.id) },
                            modifier = Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp),
                        ) {
                            Icon(Icons.Rounded.DeleteOutline, contentDescription = "Forget ${fact.summary}", tint = tokens.onSurfaceVariant)
                        }
                    }
                }
            }
            OutlinedButton(
                onClick = onResetDayOne,
                modifier = Modifier
                    .fillMaxWidth()
                    .defaultMinSize(minHeight = 48.dp),
            ) {
                Text("Reset to Day 1 Blank Slate")
            }
        }
        Spacer(modifier = Modifier.height(16.dp))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ServerAndEvalSettingsSheet(
    state: PocketChefUiState,
    onUpdateServerConfig: (String, TransportMode) -> Unit,
    onTestConnection: (String) -> Unit,
    onFlushQueue: () -> Unit,
    onClose: () -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    var draftUrl by remember(state.serverUrl) { mutableStateOf(state.serverUrl) }
    var draftMode by remember(state.transportMode) { mutableStateOf(state.transportMode) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Server & Eval Loop", style = MaterialTheme.typography.headlineSmall, color = tokens.onSurface)
            TextButton(
                onClick = onClose,
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
            ) { Text("Close") }
        }

        Surface(
            color = when (state.connectionState) {
                ConnectionState.LIVE_SERVER -> tokens.primaryContainer
                ConnectionState.OFFLINE_FALLBACK -> tokens.warningContainer
                ConnectionState.LOCAL_ONLY -> tokens.surfaceVariant
            },
            shape = RoundedCornerShape(12.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(
                text = "Active status: ${state.connectionState.label}",
                style = MaterialTheme.typography.titleSmall,
                color = when (state.connectionState) {
                    ConnectionState.LIVE_SERVER -> tokens.onPrimaryContainer
                    ConnectionState.OFFLINE_FALLBACK -> tokens.onWarningContainer
                    ConnectionState.LOCAL_ONLY -> tokens.onSurface
                },
                modifier = Modifier.padding(12.dp),
            )
        }

        val defaultHomelabUrl = BuildConfig.DEFAULT_POCKET_CHEF_SERVER_URL
            .ifBlank { "https://raspberrypi.tail9b71e5.ts.net:8787" }

        OutlinedTextField(
            value = draftUrl,
            onValueChange = { draftUrl = it },
            label = { Text("Pocket Chef API URL") },
            placeholder = { Text(defaultHomelabUrl) },
            supportingText = {
                Text("Use Tailscale HTTPS (*.ts.net) on physical devices so Android TLS trusts the connection and eval_queue.jsonl flushes automatically.")
            },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )

        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            OutlinedButton(
                onClick = { draftUrl = defaultHomelabUrl },
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
            ) {
                Text("Homelab (Tailscale)")
            }
            OutlinedButton(
                onClick = { draftUrl = "http://10.0.2.2:8787" },
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
            ) {
                Text("Emulator (10.0.2.2:8787)")
            }
            OutlinedButton(
                onClick = { draftUrl = "" },
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
            ) {
                Text("Clear URL")
            }
        }

        Text("Transport Mode", style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            TransportMode.entries.forEach { mode ->
                FilterChip(
                    selected = draftMode == mode,
                    onClick = { draftMode = mode },
                    modifier = Modifier.defaultMinSize(minHeight = 48.dp),
                    label = { Text(mode.label, color = tokens.onSurface) },
                )
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Button(
                onClick = { onUpdateServerConfig(draftUrl, draftMode) },
                modifier = Modifier
                    .weight(1f)
                    .defaultMinSize(minHeight = 48.dp),
            ) {
                Text("Save Config")
            }
            OutlinedButton(
                onClick = { onTestConnection(draftUrl) },
                enabled = !state.isCheckingHealth && draftUrl.isNotBlank(),
                modifier = Modifier
                    .weight(1f)
                    .defaultMinSize(minHeight = 48.dp),
            ) {
                Text(if (state.isCheckingHealth) "Testing..." else "Test Connection")
            }
        }

        if (!state.healthCheckStatus.isNullOrBlank()) {
            Text(
                text = state.healthCheckStatus,
                style = MaterialTheme.typography.bodySmall,
                color = tokens.onSurfaceVariant,
            )
        }

        HorizontalDivider(color = tokens.border)

        Text(
            text = "Active <eval_loop_calibration> (rev ${state.activePolicy.revision})",
            style = MaterialTheme.typography.titleSmall,
            color = tokens.onSurface,
        )
        if (state.activePolicy.activeDirectives.isEmpty()) {
            Text(
                text = "Baseline calm culinary coaching (no coaching overrides active yet).",
                style = MaterialTheme.typography.bodySmall,
                color = tokens.onSurfaceVariant,
            )
        } else {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                state.activePolicy.activeDirectives.forEach { directive ->
                    Surface(
                        color = tokens.secondaryContainer,
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Text(
                            text = directive,
                            style = MaterialTheme.typography.labelMedium,
                            color = tokens.onSecondaryContainer,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }
                }
            }
        }

        HorizontalDivider(color = tokens.border)

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Zero-PII Offline Queue", style = MaterialTheme.typography.titleSmall, color = tokens.onSurface)
                Text(
                    text = "Pending eval_queue.jsonl records: ${state.pendingEvalCount}",
                    style = MaterialTheme.typography.bodySmall,
                    color = tokens.onSurfaceVariant,
                )
            }
            OutlinedButton(
                onClick = onFlushQueue,
                enabled = !state.isFlushingEvals && state.pendingEvalCount > 0 && state.serverUrl.isNotBlank(),
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
            ) {
                Text(if (state.isFlushingEvals) "Flushing..." else "Flush Now")
            }
        }

        Spacer(modifier = Modifier.height(16.dp))
    }
}

@Composable
private fun A2UiStreamXRaySheet(
    state: PocketChefUiState,
    onClose: () -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    var tab by remember { mutableIntStateOf(0) }
    val prettyJson = remember { Json { prettyPrint = true } }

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
            Text("A2UI v1.0 Stream X-Ray", style = MaterialTheme.typography.headlineSmall, color = tokens.onSurface)
            TextButton(
                onClick = onClose,
                modifier = Modifier.defaultMinSize(minHeight = 48.dp),
            ) { Text("Close") }
        }

        state.latestTurnMeta?.let { meta ->
            Surface(
                color = tokens.secondaryContainer,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = "mode=${meta.agentMode} • cal=v${meta.calibrationVersion} • fallback=${meta.fallbackUsed}",
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                        color = tokens.onSecondaryContainer,
                    )
                    Text(
                        text = "traceId=${meta.traceId.ifBlank { "-" }} • turn=${meta.turnId}",
                        style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                        color = tokens.onSecondaryContainer,
                    )
                }
            }
        }

        TabRow(selectedTabIndex = tab) {
            Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text("Wire Frames (${state.storeState.wireLog.size})") })
            Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text("Surfaces (${state.storeState.surfaces.size})") })
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .height(360.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (tab == 0) {
                state.storeState.wireLog.take(20).forEach { frame ->
                    Card(
                        colors = CardDefaults.cardColors(
                            containerColor = if (frame.error != null) tokens.errorContainer else tokens.surfaceVariant,
                        ),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Column(
                            modifier = Modifier.padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                text = "#${frame.seq} [${frame.direction.badge}] ${frame.messageType} • ${frame.surfaceId}",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Bold,
                                color = if (frame.error != null) tokens.onErrorContainer else tokens.primary,
                            )
                            Text(
                                text = frame.summary,
                                style = MaterialTheme.typography.bodySmall,
                                color = if (frame.error != null) tokens.onErrorContainer else tokens.onSurface,
                            )
                            Text(
                                text = frame.rawJson,
                                style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                                color = if (frame.error != null) tokens.onErrorContainer else tokens.onSurfaceVariant,
                                maxLines = 12,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            } else {
                state.storeState.surfaceOrder.forEach { sid ->
                    val surface = state.storeState.surfaces[sid] ?: return@forEach
                    Card(
                        colors = CardDefaults.cardColors(containerColor = tokens.surfaceVariant),
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        Column(
                            modifier = Modifier.padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                text = "$sid (${surface.components.size} components • ${surface.catalogId})",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Bold,
                                color = tokens.primary,
                            )
                            val dmString = prettyJson.encodeToString(JsonObject.serializer(), surface.dataModel)
                            Text(
                                text = dmString,
                                style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                                color = tokens.onSurface,
                                maxLines = 16,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
        Spacer(modifier = Modifier.height(12.dp))
    }
}
