package com.cmp.geotimer.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface LocationTimerDao {

    @Query("SELECT * FROM location_timers WHERE isDeleted = 0 ORDER BY updatedAtEpochMs DESC")
    fun observeVisibleTimers(): Flow<List<LocationTimerEntity>>

    @Query("SELECT * FROM location_timers")
    suspend fun getAllIncludingDeleted(): List<LocationTimerEntity>

    @Query("SELECT * FROM location_timers WHERE id = :id LIMIT 1")
    suspend fun getById(id: String): LocationTimerEntity?

    @Query("SELECT * FROM location_timers WHERE status = :status AND isDeleted = 0")
    suspend fun getByStatus(status: String): List<LocationTimerEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: LocationTimerEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(entities: List<LocationTimerEntity>)

    @Query("UPDATE location_timers SET isDeleted = 1, isDirty = 1, updatedAtEpochMs = :updatedAtEpochMs WHERE id = :id")
    suspend fun markDeleted(id: String, updatedAtEpochMs: Long)

    @Query("DELETE FROM location_timers WHERE id = :id")
    suspend fun hardDeleteById(id: String)
}
