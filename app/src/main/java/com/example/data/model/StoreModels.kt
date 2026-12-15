package com.example.data.model

import androidx.annotation.Keep
import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.IgnoreExtraProperties
import com.google.firebase.firestore.ServerTimestamp

fun normalizeStoreSlug(raw: String): String =
    raw.trim()
        .lowercase()
        .replace(Regex("[^a-z0-9]+"), "-")
        .trim('-')

fun isValidStoreSlug(slug: String): Boolean =
    slug.length in 2..40 && slug.matches(Regex("^[a-z0-9][a-z0-9\\-]*[a-z0-9]$"))

@Keep
@IgnoreExtraProperties
data class StoreProfile(
    @DocumentId val id: String = "",
    val ownerId: String = "",
    val storeSlug: String = "",
    val storeName: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null,
)

@Keep
@IgnoreExtraProperties
data class StoreItemDoc(
    @DocumentId val id: String = "",
    val itemCode: String = "",
    val label: String = "",
    val category: String = ItemCategory.GENERAL.label,
    val notes: String = "",
    val imageBase64: String = "",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null,
)
