package com.example.data.repository

import com.example.data.model.ItemCategory
import com.example.data.model.ItemRecord
import com.example.data.model.StoreItemDoc
import com.example.data.model.StoreProfile
import com.example.data.model.isValidStoreSlug
import com.example.data.model.normalizeStoreSlug
import com.example.data.remote.OperationType
import com.example.data.remote.handleFirestoreError
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.snapshots
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.tasks.await

class StoreViewerRepository(
    private val db: FirebaseFirestore,
) {
    suspend fun findStore(rawStoreName: String): Result<StoreProfile?> {
        val slug = normalizeStoreSlug(rawStoreName)
        if (!isValidStoreSlug(slug)) {
            return Result.failure(
                IllegalArgumentException("Enter at least 2 letters or numbers for the store name.")
            )
        }
        val docPath = "stores/$slug"
        return try {
            val snapshot = db.collection("stores").document(slug).get().await()
            if (!snapshot.exists()) {
                Result.success(null)
            } else {
                val profile = snapshot.toObject(
                    StoreProfile::class.java,
                    DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
                )
                Result.success(profile)
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.GET, docPath)
            Result.failure(e)
        }
    }

    fun observeStoreItems(storeSlug: String): Flow<List<ItemRecord>> {
        val path = "stores/$storeSlug/items"
        return db.collection("stores")
            .document(storeSlug)
            .collection("items")
            .snapshots()
            .map { snapshot ->
                snapshot.toObjects(
                    StoreItemDoc::class.java,
                    DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
                ).map { doc ->
                    ItemRecord(
                        id = doc.id,
                        userId = "",
                        itemCode = doc.itemCode,
                        label = doc.label,
                        category = ItemCategory.fromRaw(doc.category),
                        notes = doc.notes,
                        localImagePath = "",
                        imageBase64 = doc.imageBase64,
                        createdAtMillis = doc.createdAt?.toDate()?.time ?: System.currentTimeMillis(),
                        updatedAtMillis = doc.updatedAt?.toDate()?.time ?: System.currentTimeMillis(),
                        syncedToCloud = true,
                    )
                }.sortedByDescending { it.updatedAtMillis }
            }
            .catch { error ->
                val firestoreError = generateSequence(error) { it.cause }
                    .filterIsInstance<FirebaseFirestoreException>()
                    .firstOrNull()
                if (firestoreError == null && error is CancellationException) throw error
                val exceptionToLog = firestoreError ?: (error as? Exception)
                if (exceptionToLog != null) {
                    handleFirestoreError(exceptionToLog, OperationType.LIST, path)
                }
                throw error
            }
    }
}
