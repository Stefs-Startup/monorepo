package com.cmp.geotimer.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [LocationTimerEntity::class],
    version = 1,
    exportSchema = false
)
abstract class GeoTimerDatabase : RoomDatabase() {
    abstract fun locationTimerDao(): LocationTimerDao

    companion object {
        fun create(context: Context): GeoTimerDatabase =
            Room.databaseBuilder(
                context.applicationContext,
                GeoTimerDatabase::class.java,
                "geotimer.db"
            ).fallbackToDestructiveMigration().build()
    }
}
