package com.example.ui.store

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.data.model.ItemCategory
import com.example.data.model.ItemRecord
import com.example.data.repository.StoreViewerRepository
import com.example.ui.vault.UiState
import com.google.firebase.firestore.FirebaseFirestoreException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn

data class StoreViewerUiState(
    val items: List<ItemRecord> = emptyList(),
    val allItems: List<ItemRecord> = emptyList(),
    val totalCount: Int = 0,
    val isLoading: Boolean = true,
    val errorMessage: String? = null,
    val searchQuery: String = "",
    val selectedCategory: ItemCategory? = null,
    val isGridView: Boolean = true,
)

class StoreViewerViewModel(
    repository: StoreViewerRepository,
    storeSlug: String,
) : ViewModel() {

    private val _searchQuery = MutableStateFlow("")
    private val _selectedCategory = MutableStateFlow<ItemCategory?>(null)
    private val _isGridView = MutableStateFlow(true)

    private val itemsState: StateFlow<UiState<List<ItemRecord>>> = repository
        .observeStoreItems(storeSlug)
        .map<List<ItemRecord>, UiState<List<ItemRecord>>> { UiState.Success(it) }
        .catch { error ->
            val firestoreError = generateSequence(error) { it.cause }
                .filterIsInstance<FirebaseFirestoreException>()
                .firstOrNull()
            if (firestoreError == null && error is CancellationException) throw error
            val rootError = firestoreError ?: error
            Log.w(TAG, "Error observing store items", rootError)
            emit(UiState.Error(rootError.localizedMessage ?: "Failed to load store items"))
        }
        .stateIn(
            scope = viewModelScope,
            started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
            initialValue = UiState.Loading,
        )

    val uiState: StateFlow<StoreViewerUiState> = combine(
        itemsState,
        _searchQuery,
        _selectedCategory,
        _isGridView,
    ) { state, query, category, isGrid ->
        val allItems = (state as? UiState.Success)?.data.orEmpty()
        val normalizedQuery = query.trim().lowercase()
        val filtered = allItems.filter { item ->
            val matchesCategory = category == null || item.category == category
            val matchesQuery = normalizedQuery.isBlank() ||
                item.itemCode.lowercase().contains(normalizedQuery) ||
                item.label.lowercase().contains(normalizedQuery) ||
                item.notes.lowercase().contains(normalizedQuery) ||
                item.category.label.lowercase().contains(normalizedQuery)
            matchesCategory && matchesQuery
        }

        StoreViewerUiState(
            items = filtered,
            allItems = allItems,
            totalCount = allItems.size,
            isLoading = state is UiState.Loading,
            errorMessage = (state as? UiState.Error)?.message,
            searchQuery = query,
            selectedCategory = category,
            isGridView = isGrid,
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
        initialValue = StoreViewerUiState(),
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

    private companion object {
        const val TAG = "StoreViewerVM"
        const val STOP_TIMEOUT_MILLIS = 5000L
    }
}
