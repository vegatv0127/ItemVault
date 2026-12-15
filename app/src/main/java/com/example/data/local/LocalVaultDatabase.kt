package com.example.data.local

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "local_items")
data class LocalItemEntity(
    @PrimaryKey val id: String,
    val userId: String,
    val itemCode: String,
    val label: String,
    val category: String,
    val notes: String,
    val localImagePath: String,
    val imageBase64: String,
    val createdAtMillis: Long,
    val updatedAtMillis: Long,
    val syncedToCloud: Boolean,
)

@Dao
interface LocalItemDao {
    @Query("SELECT * FROM local_items WHERE userId = :userId ORDER BY updatedAtMillis DESC")
    fun observeItemsForUser(userId: String): Flow<List<LocalItemEntity>>

    @Query("SELECT * FROM local_items WHERE userId = :userId")
    suspend fun getItemsForUserOnce(userId: String): List<LocalItemEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertItem(item: LocalItemEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertItems(items: List<LocalItemEntity>)

    @Query("DELETE FROM local_items WHERE userId = :userId AND id = :itemId")
    suspend fun deleteItemById(userId: String, itemId: String)

    @Query("DELETE FROM local_items WHERE userId = :userId AND syncedToCloud = 1 AND id NOT IN (:activeCloudIds)")
    suspend fun deleteRemovedCloudItems(userId: String, activeCloudIds: List<String>)

    @Query("DELETE FROM local_items WHERE userId = :userId AND syncedToCloud = 1")
    suspend fun deleteAllSyncedItemsForUser(userId: String)
}

@Database(entities = [LocalItemEntity::class], version = 1, exportSchema = false)
abstract class VaultDatabase : RoomDatabase() {
    abstract fun localItemDao(): LocalItemDao

    companion object {
        @Volatile
        private var INSTANCE: VaultDatabase? = null

        fun getInstance(context: Context): VaultDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    VaultDatabase::class.java,
                    "item_vault_local.db",
                ).build().also { INSTANCE = it }
            }
        }
    }
}
