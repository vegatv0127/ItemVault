package com.example.data.model

import androidx.annotation.Keep
import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.IgnoreExtraProperties
import com.google.firebase.firestore.ServerTimestamp

enum class ItemCategory(val label: String) {
    GENERAL("General"),
    PARTS("Parts"),
    ELECTRONICS("Electronics"),
    TOOLS("Tools"),
    STOCK("Stock"),
    OTHER("Other");

    companion object {
        fun fromRaw(raw: String?): ItemCategory =
            entries.firstOrNull { it.label.equals(raw, ignoreCase = true) || it.name.equals(raw, ignoreCase = true) }
                ?: GENERAL
    }
}

@Keep
@IgnoreExtraProperties
data class VaultItem(
    @DocumentId val id: String = "",
    val userId: String = "",
    val itemCode: String = "",
    val label: String = "",
    val category: String = ItemCategory.GENERAL.label,
    val notes: String = "",
    val imageBase64: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null,
)

data class ItemRecord(
    val id: String,
    val userId: String,
    val itemCode: String,
    val label: String,
    val category: ItemCategory,
    val notes: String,
    val localImagePath: String,
    val imageBase64: String,
    val createdAtMillis: Long,
    val updatedAtMillis: Long,
    val syncedToCloud: Boolean,
) {
    val hasImage: Boolean
        get() = localImagePath.isNotBlank() || imageBase64.isNotBlank()
}
