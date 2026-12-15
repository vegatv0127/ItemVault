package com.example.data.repository

import android.net.Uri
import com.example.data.local.ImageStorageManager
import com.example.data.local.LocalItemDao
import com.example.data.local.LocalItemEntity
import com.example.data.model.ItemCategory
import com.example.data.model.ItemRecord
import com.example.data.model.StoreProfile
import com.example.data.model.VaultItem
import com.example.data.model.isValidStoreSlug
import com.example.data.model.normalizeStoreSlug
import com.example.data.remote.OperationType
import com.example.data.remote.handleFirestoreError
import com.google.firebase.Firebase
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.auth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.snapshots
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

class StoreNameTakenException(message: String) : IllegalStateException(message)

class VaultRepository(
    private val db: FirebaseFirestore,
    private val localDao: LocalItemDao,
    private val imageStorage: ImageStorageManager,
    private val auth: FirebaseAuth = Firebase.auth,
) {
    private val syncScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private fun requireUserId(): String {
        return auth.currentUser?.uid
            ?: throw IllegalStateException("User must be signed in with Google before accessing ItemVault.")
    }

    fun observeDeviceItems(userId: String): Flow<List<ItemRecord>> =
        localDao.observeItemsForUser(userId).map { entities ->
            entities.map { entity -> entity.toDomain() }
        }

    fun observeOwnerStore(userId: String): Flow<StoreProfile?> = flow {
        val uid = requireUserId()
        check(uid == userId) { "Signed-in user changed; refusing cross-user query." }
        val path = "stores"
        emitAll(
            db.collection("stores")
                .whereEqualTo("ownerId", uid)
                .snapshots()
                .map { snapshot ->
                    snapshot.documents.firstOrNull()?.toObject(
                        StoreProfile::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
                    )
                }
                .catch { error ->
                    val firestoreError = generateSequence(error) { it.cause }
                        .filterIsInstance<FirebaseFirestoreException>()
                        .firstOrNull()
                    if (firestoreError == null && error is CancellationException) throw error
                    val exceptionToLog = firestoreError ?: (error as? Exception)
                    if (exceptionToLog != null && auth.currentUser?.uid == uid) {
                        handleFirestoreError(exceptionToLog, OperationType.LIST, path)
                    }
                    throw error
                }
        )
    }

    fun observeCloudSync(userId: String): Flow<List<ItemRecord>> = flow {
        val uid = requireUserId()
        check(uid == userId) { "Signed-in user changed; refusing cross-user query." }
        val path = "users/$uid/items"
        emitAll(
            db.collection("users")
                .document(uid)
                .collection("items")
                .snapshots()
                .map { snapshot ->
                    val cloudItems = snapshot.toObjects(
                        VaultItem::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
                    )
                    syncCloudToDevice(uid, cloudItems)
                    cloudItems.map { item ->
                        val localPath = imageStorage.getLocalFileIfExists(item.id)
                        ItemRecord(
                            id = item.id,
                            userId = item.userId,
                            itemCode = item.itemCode,
                            label = item.label,
                            category = ItemCategory.fromRaw(item.category),
                            notes = item.notes,
                            localImagePath = localPath,
                            imageBase64 = item.imageBase64,
                            createdAtMillis = item.createdAt?.toDate()?.time ?: System.currentTimeMillis(),
                            updatedAtMillis = item.updatedAt?.toDate()?.time ?: System.currentTimeMillis(),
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
                    if (exceptionToLog != null && auth.currentUser?.uid == uid) {
                        handleFirestoreError(exceptionToLog, OperationType.LIST, path)
                    }
                    throw error
                }
        )
    }

    private suspend fun syncCloudToDevice(userId: String, cloudItems: List<VaultItem>) {
        val existingById = localDao.getItemsForUserOnce(userId).associateBy { it.id }
        val entities = cloudItems.map { item ->
            val existingLocalPath = existingById[item.id]?.localImagePath.orEmpty()
            val resolvedPath = if (existingLocalPath.isNotBlank() && java.io.File(existingLocalPath).exists()) {
                existingLocalPath
            } else {
                imageStorage.getLocalFileIfExists(item.id)
            }
            if (resolvedPath.isBlank() && item.imageBase64.isNotBlank()) {
                syncScope.launch {
                    val materialized = imageStorage.materializeFromBase64IfMissing(item.id, item.imageBase64)
                    if (materialized.isNotBlank()) {
                        localDao.upsertItem(
                            LocalItemEntity(
                                id = item.id,
                                userId = userId,
                                itemCode = item.itemCode,
                                label = item.label,
                                category = ItemCategory.fromRaw(item.category).label,
                                notes = item.notes,
                                localImagePath = materialized,
                                imageBase64 = item.imageBase64,
                                createdAtMillis = item.createdAt?.toDate()?.time ?: System.currentTimeMillis(),
                                updatedAtMillis = item.updatedAt?.toDate()?.time ?: System.currentTimeMillis(),
                                syncedToCloud = true,
                            )
                        )
                    }
                }
            }
            LocalItemEntity(
                id = item.id,
                userId = userId,
                itemCode = item.itemCode,
                label = item.label,
                category = ItemCategory.fromRaw(item.category).label,
                notes = item.notes,
                localImagePath = resolvedPath,
                imageBase64 = item.imageBase64,
                createdAtMillis = item.createdAt?.toDate()?.time ?: System.currentTimeMillis(),
                updatedAtMillis = item.updatedAt?.toDate()?.time ?: System.currentTimeMillis(),
                syncedToCloud = true,
            )
        }
        if (entities.isNotEmpty()) {
            localDao.upsertItems(entities)
            localDao.deleteRemovedCloudItems(userId, entities.map { it.id })
        } else {
            localDao.deleteAllSyncedItemsForUser(userId)
        }
    }

    suspend fun claimOrUpdateStoreName(rawStoreName: String): Result<StoreProfile> {
        val trimmedName = rawStoreName.trim()
        val newSlug = normalizeStoreSlug(trimmedName)
        var docPath = "stores/$newSlug"
        return try {
            require(trimmedName.length in 2..50) { "Store name must be 2 to 50 characters." }
            require(isValidStoreSlug(newSlug)) { "Enter at least 2 letters or numbers for the store name." }
            val uid = requireUserId()

            val currentOwnerStore = db.collection("stores")
                .whereEqualTo("ownerId", uid)
                .get()
                .await()
                .documents
                .firstOrNull()

            val targetRef = db.collection("stores").document(newSlug)
            docPath = targetRef.path

            if (currentOwnerStore != null && currentOwnerStore.id == newSlug) {
                targetRef.update(
                    mapOf(
                        "storeName" to trimmedName,
                        "updatedAt" to FieldValue.serverTimestamp(),
                    )
                ).await()
                val updated = targetRef.get().await().toObject(
                    StoreProfile::class.java,
                    DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
                ) ?: StoreProfile(id = newSlug, ownerId = uid, storeSlug = newSlug, storeName = trimmedName)
                return Result.success(updated)
            }

            val existingTarget = targetRef.get().await()
            if (existingTarget.exists() && existingTarget.getString("ownerId") != uid) {
                return Result.failure(
                    StoreNameTakenException("That store name is already taken. Try a different name.")
                )
            }

            targetRef.set(
                mapOf(
                    "ownerId" to uid,
                    "storeSlug" to newSlug,
                    "storeName" to trimmedName,
                    "createdAt" to FieldValue.serverTimestamp(),
                    "updatedAt" to FieldValue.serverTimestamp(),
                )
            ).await()

            // Mirror all existing user items to the newly claimed public store
            val userItemsSnap = db.collection("users").document(uid).collection("items").get().await()
            val storeItemsRef = targetRef.collection("items")
            for (chunk in userItemsSnap.documents.chunked(250)) {
                val batch = db.batch()
                for (doc in chunk) {
                    val item = doc.toObject(VaultItem::class.java) ?: continue
                    val storeItemPayload = mapOf(
                        "itemCode" to item.itemCode,
                        "label" to item.label,
                        "category" to ItemCategory.fromRaw(item.category).label,
                        "notes" to item.notes,
                        "imageBase64" to item.imageBase64,
                        "createdAt" to FieldValue.serverTimestamp(),
                        "updatedAt" to FieldValue.serverTimestamp(),
                    )
                    batch.set(storeItemsRef.document(doc.id), storeItemPayload)
                }
                batch.commit().await()
            }

            // Clean up previous store slug if owner renamed their store slug
            if (currentOwnerStore != null && currentOwnerStore.id != newSlug) {
                deleteStoreWithItems(currentOwnerStore.id)
            }

            val createdProfile = targetRef.get().await().toObject(
                StoreProfile::class.java,
                DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
            ) ?: StoreProfile(id = newSlug, ownerId = uid, storeSlug = newSlug, storeName = trimmedName)
            Result.success(createdProfile)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.WRITE, docPath)
            Result.failure(e)
        }
    }

    suspend fun unpublishStore(storeSlug: String): Result<Unit> {
        var docPath = "stores/$storeSlug"
        return try {
            require(isValidStoreSlug(storeSlug)) { "Invalid store code." }
            requireUserId()
            docPath = "stores/$storeSlug"
            deleteStoreWithItems(storeSlug)
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.DELETE, docPath)
            Result.failure(e)
        }
    }

    private suspend fun deleteStoreWithItems(storeSlug: String) {
        val storeRef = db.collection("stores").document(storeSlug)
        val itemsSnap = storeRef.collection("items").get().await()
        for (chunk in itemsSnap.documents.chunked(250)) {
            val batch = db.batch()
            for (doc in chunk) {
                batch.delete(doc.reference)
            }
            batch.commit().await()
        }
        storeRef.delete().await()
    }

    suspend fun createItem(
        itemCode: String,
        label: String,
        category: ItemCategory,
        notes: String,
        imageUri: Uri?,
        activeStoreSlug: String?,
    ): Result<Unit> {
        val trimmedCode = itemCode.trim()
        val trimmedLabel = label.trim()
        val trimmedNotes = notes.trim()
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}/items"
        return try {
            require(trimmedCode.length in 1..64) { "Item code must be 1 to 64 characters." }
            require(trimmedLabel.length <= 80) { "Label must be 80 characters or fewer." }
            require(trimmedNotes.length <= 300) { "Notes must be 300 characters or fewer." }

            val uid = requireUserId()
            val docRef = db.collection("users").document(uid).collection("items").document()
            docPath = docRef.path

            val processedImage = if (imageUri != null) {
                imageStorage.saveImageFromUri(docRef.id, imageUri)
            } else {
                null
            }
            val base64 = processedImage?.imageBase64.orEmpty()
            val localPath = processedImage?.localPath.orEmpty()
            require(base64.length <= 450_000) { "Compressed image exceeds cloud size limit." }

            val nowMillis = System.currentTimeMillis()
            localDao.upsertItem(
                LocalItemEntity(
                    id = docRef.id,
                    userId = uid,
                    itemCode = trimmedCode,
                    label = trimmedLabel,
                    category = category.label,
                    notes = trimmedNotes,
                    localImagePath = localPath,
                    imageBase64 = base64,
                    createdAtMillis = nowMillis,
                    updatedAtMillis = nowMillis,
                    syncedToCloud = false,
                )
            )

            val payload = mapOf(
                "userId" to uid,
                "itemCode" to trimmedCode,
                "label" to trimmedLabel,
                "category" to category.label,
                "notes" to trimmedNotes,
                "imageBase64" to base64,
                "createdAt" to FieldValue.serverTimestamp(),
                "updatedAt" to FieldValue.serverTimestamp(),
            )
            docRef.set(payload).await()

            if (!activeStoreSlug.isNullOrBlank()) {
                val storeItemRef = db.collection("stores")
                    .document(activeStoreSlug)
                    .collection("items")
                    .document(docRef.id)
                docPath = storeItemRef.path
                storeItemRef.set(
                    mapOf(
                        "itemCode" to trimmedCode,
                        "label" to trimmedLabel,
                        "category" to category.label,
                        "notes" to trimmedNotes,
                        "imageBase64" to base64,
                        "createdAt" to FieldValue.serverTimestamp(),
                        "updatedAt" to FieldValue.serverTimestamp(),
                    )
                ).await()
            }

            localDao.upsertItem(
                LocalItemEntity(
                    id = docRef.id,
                    userId = uid,
                    itemCode = trimmedCode,
                    label = trimmedLabel,
                    category = category.label,
                    notes = trimmedNotes,
                    localImagePath = localPath,
                    imageBase64 = base64,
                    createdAtMillis = nowMillis,
                    updatedAtMillis = nowMillis,
                    syncedToCloud = true,
                )
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.CREATE, docPath)
            Result.failure(e)
        }
    }

    suspend fun updateItem(
        existing: ItemRecord,
        itemCode: String,
        label: String,
        category: ItemCategory,
        notes: String,
        newImageUri: Uri?,
        removeExistingImage: Boolean,
        activeStoreSlug: String?,
    ): Result<Unit> {
        val trimmedCode = itemCode.trim()
        val trimmedLabel = label.trim()
        val trimmedNotes = notes.trim()
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}/items/${existing.id}"
        return try {
            require(existing.id.isNotBlank()) { "Item ID must not be blank for update." }
            require(trimmedCode.length in 1..64) { "Item code must be 1 to 64 characters." }
            require(trimmedLabel.length <= 80) { "Label must be 80 characters or fewer." }
            require(trimmedNotes.length <= 300) { "Notes must be 300 characters or fewer." }

            val uid = requireUserId()
            check(uid == existing.userId) { "Signed-in user changed; refusing cross-user update." }
            val docRef = db.collection("users").document(uid).collection("items").document(existing.id)
            docPath = docRef.path

            val (resolvedLocalPath, resolvedBase64) = when {
                newImageUri != null -> {
                    val processed = imageStorage.saveImageFromUri(existing.id, newImageUri)
                    processed.localPath to processed.imageBase64
                }
                removeExistingImage -> {
                    imageStorage.deleteLocalImage(existing.id)
                    "" to ""
                }
                else -> existing.localImagePath to existing.imageBase64
            }
            require(resolvedBase64.length <= 450_000) { "Compressed image exceeds cloud size limit." }

            val nowMillis = System.currentTimeMillis()
            localDao.upsertItem(
                LocalItemEntity(
                    id = existing.id,
                    userId = uid,
                    itemCode = trimmedCode,
                    label = trimmedLabel,
                    category = category.label,
                    notes = trimmedNotes,
                    localImagePath = resolvedLocalPath,
                    imageBase64 = resolvedBase64,
                    createdAtMillis = existing.createdAtMillis,
                    updatedAtMillis = nowMillis,
                    syncedToCloud = false,
                )
            )

            docRef.update(
                mapOf(
                    "itemCode" to trimmedCode,
                    "label" to trimmedLabel,
                    "category" to category.label,
                    "notes" to trimmedNotes,
                    "imageBase64" to resolvedBase64,
                    "updatedAt" to FieldValue.serverTimestamp(),
                )
            ).await()

            if (!activeStoreSlug.isNullOrBlank()) {
                val storeItemRef = db.collection("stores")
                    .document(activeStoreSlug)
                    .collection("items")
                    .document(existing.id)
                docPath = storeItemRef.path
                val existingStoreDoc = storeItemRef.get().await()
                if (existingStoreDoc.exists()) {
                    storeItemRef.update(
                        mapOf(
                            "itemCode" to trimmedCode,
                            "label" to trimmedLabel,
                            "category" to category.label,
                            "notes" to trimmedNotes,
                            "imageBase64" to resolvedBase64,
                            "updatedAt" to FieldValue.serverTimestamp(),
                        )
                    ).await()
                } else {
                    storeItemRef.set(
                        mapOf(
                            "itemCode" to trimmedCode,
                            "label" to trimmedLabel,
                            "category" to category.label,
                            "notes" to trimmedNotes,
                            "imageBase64" to resolvedBase64,
                            "createdAt" to FieldValue.serverTimestamp(),
                            "updatedAt" to FieldValue.serverTimestamp(),
                        )
                    ).await()
                }
            }

            localDao.upsertItem(
                LocalItemEntity(
                    id = existing.id,
                    userId = uid,
                    itemCode = trimmedCode,
                    label = trimmedLabel,
                    category = category.label,
                    notes = trimmedNotes,
                    localImagePath = resolvedLocalPath,
                    imageBase64 = resolvedBase64,
                    createdAtMillis = existing.createdAtMillis,
                    updatedAtMillis = nowMillis,
                    syncedToCloud = true,
                )
            )
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.UPDATE, docPath)
            Result.failure(e)
        }
    }

    suspend fun deleteItem(itemId: String, activeStoreSlug: String?): Result<Unit> {
        var docPath = "users/${auth.currentUser?.uid ?: "unauthenticated"}/items/$itemId"
        return try {
            require(itemId.isNotBlank()) { "Item ID must not be blank for delete." }
            val uid = requireUserId()
            val docRef = db.collection("users").document(uid).collection("items").document(itemId)
            docPath = docRef.path

            docRef.delete().await()
            if (!activeStoreSlug.isNullOrBlank()) {
                val storeItemRef = db.collection("stores")
                    .document(activeStoreSlug)
                    .collection("items")
                    .document(itemId)
                docPath = storeItemRef.path
                storeItemRef.delete().await()
            }
            localDao.deleteItemById(uid, itemId)
            imageStorage.deleteLocalImage(itemId)
            Result.success(Unit)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            handleFirestoreError(e, OperationType.DELETE, docPath)
            Result.failure(e)
        }
    }

    private fun LocalItemEntity.toDomain(): ItemRecord = ItemRecord(
        id = id,
        userId = userId,
        itemCode = itemCode,
        label = label,
        category = ItemCategory.fromRaw(category),
        notes = notes,
        localImagePath = localImagePath,
        imageBase64 = imageBase64,
        createdAtMillis = createdAtMillis,
        updatedAtMillis = updatedAtMillis,
        syncedToCloud = syncedToCloud,
    )
}
