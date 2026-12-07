package com.pocketchef.demo.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Kitchen
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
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
import com.pocketchef.demo.domain.a2ui.A2UiClientActionEnvelope
import com.pocketchef.demo.domain.a2ui.MY_KITCHEN_SURFACE_ID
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
    onStartSpeedDate: () -> Unit,
    onPlayStory: (String) -> Unit,
    onForgetFact: (String) -> Unit,
    onResetDayOne: () -> Unit,
    onToggleMemorySheet: (Boolean) -> Unit,
    onToggleXraySheet: (Boolean) -> Unit,
) {
    val tokens = LocalPocketChefColors.current
    var menuExpanded by remember { mutableStateOf(false) }
    var draftMessage by remember { mutableStateOf("") }

    val subtitle = when {
        state.isPlayingStory -> "Speed Date story running..."
        state.memory.learnedFacts.isEmpty() -> "Day 1 • Getting to know you"
        else -> "Knows ${state.memory.learnedFacts.size} things • ${state.memory.graduatedModules.size} on My Kitchen"
    }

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
                            color = tokens.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                },
                actions = {
                    if (state.memory.learnedFacts.size < 3 && !state.isPlayingStory) {
                        TextButton(onClick = onStartSpeedDate) {
                            Icon(Icons.Rounded.AutoAwesome, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Speed Date")
                        }
                    }
                    IconButton(onClick = { onToggleMemorySheet(true) }) {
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
                        IconButton(onClick = { menuExpanded = true }) {
                            Icon(Icons.Rounded.MoreVert, contentDescription = "More options", tint = tokens.onSurface)
                        }
                        DropdownMenu(
                            expanded = menuExpanded,
                            onDismissRequest = { menuExpanded = false },
                        ) {
                            DropdownMenuItem(
                                text = { Text("Start Speed Date (60s)") },
                                onClick = {
                                    menuExpanded = false
                                    onStartSpeedDate()
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Watch Speed Date: Busy Parent") },
                                onClick = {
                                    menuExpanded = false
                                    onPlayStory("parent_story")
                                },
                            )
                            DropdownMenuItem(
                                text = { Text("Watch Speed Date: Social Diner") },
                                onClick = {
                                    menuExpanded = false
                                    onPlayStory("diner_story")
                                },
                            )
                            HorizontalDivider()
                            DropdownMenuItem(
                                text = { Text("A2UI Stream X-Ray (Dev)") },
                                onClick = {
                                    menuExpanded = false
                                    onToggleXraySheet(true)
                                },
                            )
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
}

@Composable
private fun ChefConversationPane(
    state: PocketChefUiState,
    contentPadding: PaddingValues,
    onAction: (A2UiClientActionEnvelope) -> Unit,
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
                        A2UiSurfaceView(
                            surface = surface,
                            onAction = onAction,
                        )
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
                modifier = Modifier.fillMaxWidth(),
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
                placeholder = { Text("Talk to Chef — e.g. what's in your fridge?") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { onSend() }),
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(999.dp),
            )
            IconButton(
                onClick = onSend,
                enabled = text.isNotBlank(),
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
            TextButton(onClick = onClose) { Text("Close") }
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
                    text = "I don't know anything about your kitchen yet — zero prefilled guesses. Chat for a moment or try the 60-second Speed Date.",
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
                        IconButton(onClick = { onForgetFact(fact.id) }) {
                            Icon(Icons.Rounded.DeleteOutline, contentDescription = "Forget ${fact.summary}", tint = tokens.onSurfaceVariant)
                        }
                    }
                }
            }
            OutlinedButton(
                onClick = onResetDayOne,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("Reset to Day 1 Blank Slate")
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
            TextButton(onClick = onClose) { Text("Close") }
        }

        TabRow(selectedTabIndex = tab) {
            Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text("Wire Frames (${state.storeState.wireLog.size})") })
            Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text("Surfaces (${state.storeState.surfaces.size})") })
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .height(380.dp)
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
