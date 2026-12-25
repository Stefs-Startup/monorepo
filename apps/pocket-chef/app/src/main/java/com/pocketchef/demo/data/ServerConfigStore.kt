package com.pocketchef.demo.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.pocketchef.demo.BuildConfig
import com.pocketchef.demo.domain.model.AgentBehaviorPolicy
import com.pocketchef.demo.domain.model.RelationshipMemory
import com.pocketchef.demo.domain.model.TransportMode
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import java.io.IOException
import java.util.UUID

private val Context.pocketChefDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "pocket_chef_prefs",
)

data class PersistedAppConfig(
    val serverUrl: String = "",
    val transportMode: TransportMode = TransportMode.AUTO_REMOTE,
    val sessionId: String = "",
    val relationshipMemory: RelationshipMemory = RelationshipMemory.empty(),
    val behaviorPolicy: AgentBehaviorPolicy = AgentBehaviorPolicy(),
    val memoryRestoredFromDisk: Boolean = false,
    val corruptMemoryRecovered: Boolean = false,
)

interface ServerConfigRepository {
    suspend fun loadConfig(): PersistedAppConfig
    suspend fun saveServerUrl(url: String)
    suspend fun saveTransportMode(mode: TransportMode)
    suspend fun saveSessionId(sessionId: String)
    suspend fun saveMemory(memory: RelationshipMemory)
    suspend fun saveBehaviorPolicy(policy: AgentBehaviorPolicy)
    suspend fun clearSessionAndMemory(): String
}

class DataStoreServerConfigRepository(
    private val dataStore: DataStore<Preferences>,
    private val defaultServerUrl: String = BuildConfig.DEFAULT_POCKET_CHEF_SERVER_URL,
) : ServerConfigRepository {

    constructor(
        context: Context,
        defaultServerUrl: String = BuildConfig.DEFAULT_POCKET_CHEF_SERVER_URL,
    ) : this(context.pocketChefDataStore, defaultServerUrl)

    private object Keys {
        val SERVER_URL = stringPreferencesKey("server_url")
        val TRANSPORT_MODE = stringPreferencesKey("transport_mode")
        val ACTIVE_SESSION_ID = stringPreferencesKey("active_session_id")
        val RELATIONSHIP_MEMORY_JSON = stringPreferencesKey("relationship_memory_json")
        val BEHAVIOR_POLICY_JSON = stringPreferencesKey("behavior_policy_json")
    }

    override suspend fun loadConfig(): PersistedAppConfig {
        val prefs = dataStore.data
            .catch { err ->
                if (err is IOException) emit(emptyPreferences()) else throw err
            }
            .first()

        val serverUrl = if (prefs.contains(Keys.SERVER_URL)) {
            prefs[Keys.SERVER_URL]?.trim().orEmpty()
        } else {
            normalizeServerUrl(defaultServerUrl)
        }
        val transportMode = prefs[Keys.TRANSPORT_MODE]
            ?.let { raw -> TransportMode.entries.firstOrNull { it.name == raw } }
            ?: TransportMode.AUTO_REMOTE

        var sessionId = prefs[Keys.ACTIVE_SESSION_ID]?.trim().orEmpty()
        if (sessionId.isEmpty()) {
            sessionId = UUID.randomUUID().toString()
            dataStore.edit { it[Keys.ACTIVE_SESSION_ID] = sessionId }
        }

        val rawMemory = prefs[Keys.RELATIONSHIP_MEMORY_JSON]
        var corruptRecovered = false
        val memory = if (rawMemory.isNullOrBlank()) {
            RelationshipMemory.empty()
        } else {
            RemoteMemoryCodec.decodeMemorySafe(rawMemory).getOrElse {
                corruptRecovered = true
                dataStore.edit { it.remove(Keys.RELATIONSHIP_MEMORY_JSON) }
                RelationshipMemory.empty()
            }
        }

        val rawPolicy = prefs[Keys.BEHAVIOR_POLICY_JSON]
        val policy = if (rawPolicy.isNullOrBlank()) {
            AgentBehaviorPolicy()
        } else {
            RemoteMemoryCodec.decodePolicySafe(rawPolicy).getOrDefault(AgentBehaviorPolicy())
        }

        val restored = !corruptRecovered && (
            memory.learnedFacts.isNotEmpty() ||
                memory.culinaryNotes.isNotEmpty() ||
                memory.graduatedModules.isNotEmpty() ||
                memory.userTurnCount > 0
            )

        return PersistedAppConfig(
            serverUrl = serverUrl,
            transportMode = transportMode,
            sessionId = sessionId,
            relationshipMemory = memory,
            behaviorPolicy = policy,
            memoryRestoredFromDisk = restored,
            corruptMemoryRecovered = corruptRecovered,
        )
    }

    override suspend fun saveServerUrl(url: String) {
        val normalized = normalizeServerUrl(url)
        dataStore.edit { it[Keys.SERVER_URL] = normalized }
    }

    override suspend fun saveTransportMode(mode: TransportMode) {
        dataStore.edit { it[Keys.TRANSPORT_MODE] = mode.name }
    }

    override suspend fun saveSessionId(sessionId: String) {
        dataStore.edit { it[Keys.ACTIVE_SESSION_ID] = sessionId }
    }

    override suspend fun saveMemory(memory: RelationshipMemory) {
        val encoded = RemoteMemoryCodec.encodeMemory(memory)
        dataStore.edit { it[Keys.RELATIONSHIP_MEMORY_JSON] = encoded }
    }

    override suspend fun saveBehaviorPolicy(policy: AgentBehaviorPolicy) {
        val encoded = RemoteMemoryCodec.encodePolicy(policy)
        dataStore.edit { it[Keys.BEHAVIOR_POLICY_JSON] = encoded }
    }

    override suspend fun clearSessionAndMemory(): String {
        val newSessionId = UUID.randomUUID().toString()
        dataStore.edit { prefs ->
            prefs[Keys.ACTIVE_SESSION_ID] = newSessionId
            prefs.remove(Keys.RELATIONSHIP_MEMORY_JSON)
        }
        return newSessionId
    }

    companion object {
        fun normalizeServerUrl(raw: String): String {
            val trimmed = raw.trim().trimEnd('/')
            if (trimmed.isEmpty()) return ""
            return if (trimmed.startsWith("http://", ignoreCase = true) ||
                trimmed.startsWith("https://", ignoreCase = true)
            ) {
                trimmed
            } else {
                "http://$trimmed"
            }
        }
    }
}

class InMemoryServerConfigRepository(
    initial: PersistedAppConfig = PersistedAppConfig(sessionId = UUID.randomUUID().toString()),
) : ServerConfigRepository {

    private var config: PersistedAppConfig = initial

    override suspend fun loadConfig(): PersistedAppConfig = config

    override suspend fun saveServerUrl(url: String) {
        config = config.copy(serverUrl = DataStoreServerConfigRepository.normalizeServerUrl(url))
    }

    override suspend fun saveTransportMode(mode: TransportMode) {
        config = config.copy(transportMode = mode)
    }

    override suspend fun saveSessionId(sessionId: String) {
        config = config.copy(sessionId = sessionId)
    }

    override suspend fun saveMemory(memory: RelationshipMemory) {
        config = config.copy(relationshipMemory = memory, memoryRestoredFromDisk = true)
    }

    override suspend fun saveBehaviorPolicy(policy: AgentBehaviorPolicy) {
        config = config.copy(behaviorPolicy = policy)
    }

    override suspend fun clearSessionAndMemory(): String {
        val nextId = UUID.randomUUID().toString()
        config = config.copy(
            sessionId = nextId,
            relationshipMemory = RelationshipMemory.empty(),
            memoryRestoredFromDisk = false,
            corruptMemoryRecovered = false,
        )
        return nextId
    }
}
