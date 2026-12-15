package com.example.ui.vault

import android.net.Uri
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.data.local.ImageStorageManager
import com.example.data.model.ItemCategory
import com.example.data.model.ItemRecord
import com.example.data.model.StoreProfile
import com.example.data.repository.VaultRepository
import com.google.firebase.firestore.FirebaseFirestoreException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

sealed interface UiState<out T> {
    data object Loading : UiState<Nothing>
    data class Success<T>(val data: T) : UiState<T>
    data class Error(val message: String) : UiState<Nothing>
}

data class VaultDashboardState(
    val items: List<ItemRecord> = emptyList(),
    val allItems: List<ItemRecord> = emptyList(),
    val totalCount: Int = 0,
    val isInitialLoading: Boolean = true,
    val isSyncingCloud: Boolean = true,
    val syncErrorMessage: String? = null,
    val searchQuery: String = "",
    val selectedCategory: ItemCategory? = null,
    val isGridView: Boolean = true,
    val ownerStore: StoreProfile? = null,
)

class VaultViewModel(
    private val repository: VaultRepository,
    private val imageStorage: ImageStorageManager,
    private val currentUserId: String,
) : ViewModel() {

    private val _searchQuery = MutableStateFlow("")
    private val _selectedCategory = MutableStateFlow<ItemCategory?>(null)
    private val _isGridView = MutableStateFlow(true)
    private val _isSaving = MutableStateFlow(false)
    val isSaving: StateFlow<Boolean> = _isSaving.asStateFlow()

    private val _actionError = MutableStateFlow<String?>(null)
    val actionError: StateFlow<String?> = _actionError.asStateFlow()

    private val ownerStoreState: StateFlow<StoreProfile?> = repository
        .observeOwnerStore(currentUserId)
        .catch { error ->
            val firestoreError = generateSequence(error) { it.cause }
                .filterIsInstance<FirebaseFirestoreException>()
                .firstOrNull()
            if (firestoreError == null && error is CancellationException) throw error
            Log.w(TAG, "Error observing owner store", firestoreError ?: error)
            emit(null)
        }
        .stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
            initialValue = null,
        )

    private val cloudSyncState: StateFlow<UiState<List<ItemRecord>>> = repository
        .observeCloudSync(currentUserId)
        .map<List<ItemRecord>, UiState<List<ItemRecord>>> { UiState.Success(it) }
        .catch { error ->
            val firestoreError = generateSequence(error) { it.cause }
                .filterIsInstance<FirebaseFirestoreException>()
                .firstOrNull()
            if (firestoreError == null && error is CancellationException) throw error
            val rootError = firestoreError ?: error
            Log.w(TAG, "Error observing cloud items", rootError)
            emit(UiState.Error(rootError.localizedMessage ?: "Failed to sync with Firebase"))
        }
        .stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
            initialValue = UiState.Loading,
        )

    private val deviceItems: StateFlow<List<ItemRecord>> = repository
        .observeDeviceItems(currentUserId)
        .stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
            initialValue = emptyList(),
        )

    private val filterParams = combine(_searchQuery, _selectedCategory, _isGridView) { q, cat, grid ->
        Triple(q, cat, grid)
    }

    val dashboardState: StateFlow<VaultDashboardState> = combine(
        cloudSyncState,
        deviceItems,
        filterParams,
        ownerStoreState,
    ) { cloud, localItems, filters, store ->
        val (query, category, isGrid) = filters
        val sourceItems = when {
            localItems.isNotEmpty() -> localItems
            cloud is UiState.Success -> cloud.data
            else -> emptyList()
        }

        val normalizedQuery = query.trim().lowercase()
        val filtered = sourceItems.filter { item ->
            val matchesCategory = category == null || item.category == category
            val matchesQuery = normalizedQuery.isBlank() ||
                item.itemCode.lowercase().contains(normalizedQuery) ||
                item.label.lowercase().contains(normalizedQuery) ||
                item.notes.lowercase().contains(normalizedQuery) ||
                item.category.label.lowercase().contains(normalizedQuery)
            matchesCategory && matchesQuery
        }

        VaultDashboardState(
            items = filtered,
            allItems = sourceItems,
            totalCount = sourceItems.size,
            isInitialLoading = cloud is UiState.Loading && localItems.isEmpty(),
            isSyncingCloud = cloud is UiState.Loading,
            syncErrorMessage = (cloud as? UiState.Error)?.message,
            searchQuery = query,
            selectedCategory = category,
            isGridView = isGrid,
            ownerStore = store,
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
        initialValue = VaultDashboardState(),
    )

    fun onSearchQueryChanged(query: String) {
        _searchQuery.value = query
    }

    fun onCategorySelected(category: ItemCategory?) {
        _selectedCategory.value = category
    }

    fun onToggleViewMode() {
        _isGridView.value = !_isGridView.value
    }

    fun clearActionError() {
        _actionError.value = null
    }

    fun createCameraUri(): Uri = imageStorage.createCameraCaptureUri()

    fun saveItem(
        editingItem: ItemRecord?,
        itemCode: String,
        label: String,
        category: ItemCategory,
        notes: String,
        newImageUri: Uri?,
        removeExistingImage: Boolean,
        onComplete: () -> Unit,
    ) {
        if (_isSaving.value) return
        val activeSlug = ownerStoreState.value?.storeSlug
        viewModelScope.launch {
            _isSaving.value = true
            _actionError.value = null
            val result = if (editingItem == null) {
                repository.createItem(
                    itemCode = itemCode,
                    label = label,
                    category = category,
                    notes = notes,
                    imageUri = newImageUri,
                    activeStoreSlug = activeSlug,
                )
            } else {
                repository.updateItem(
                    existing = editingItem,
                    itemCode = itemCode,
                    label = label,
                    category = category,
                    notes = notes,
                    newImageUri = newImageUri,
                    removeExistingImage = removeExistingImage,
                    activeStoreSlug = activeSlug,
                )
            }
            _isSaving.value = false
            result.fold(
                onSuccess = { onComplete() },
                onFailure = { error ->
                    _actionError.value = error.localizedMessage ?: "Failed to save item."
                },
            )
        }
    }

    fun deleteItem(itemId: String, onComplete: () -> Unit) {
        if (_isSaving.value) return
        val activeSlug = ownerStoreState.value?.storeSlug
        viewModelScope.launch {
            _isSaving.value = true
            _actionError.value = null
            val result = repository.deleteItem(itemId, activeStoreSlug = activeSlug)
            _isSaving.value = false
            result.fold(
                onSuccess = { onComplete() },
                onFailure = { error ->
                    _actionError.value = error.localizedMessage ?: "Failed to delete item."
                },
            )
        }
    }

    fun saveStoreName(storeName: String, onSuccess: (StoreProfile) -> Unit) {
        if (_isSaving.value) return
        viewModelScope.launch {
            _isSaving.value = true
            _actionError.value = null
            val result = repository.claimOrUpdateStoreName(storeName)
            _isSaving.value = false
            result.fold(
                onSuccess = { profile -> onSuccess(profile) },
                onFailure = { error ->
                    _actionError.value = error.localizedMessage ?: "Unable to publish store name."
                },
            )
        }
    }

    fun unpublishStore(onSuccess: () -> Unit) {
        val currentSlug = ownerStoreState.value?.storeSlug ?: return
        if (_isSaving.value) return
        viewModelScope.launch {
            _isSaving.value = true
            _actionError.value = null
            val result = repository.unpublishStore(currentSlug)
            _isSaving.value = false
            result.fold(
                onSuccess = { onSuccess() },
                onFailure = { error ->
                    _actionError.value = error.localizedMessage ?: "Unable to stop store sharing."
                },
            )
        }
    }

    private companion object {
        const val TAG = "VaultViewModel"
        const val STOP_TIMEOUT_MILLIS = 5000L
    }
}
