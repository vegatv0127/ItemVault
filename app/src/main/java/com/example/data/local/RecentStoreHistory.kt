package com.example.data.local

import android.content.Context
import org.json.JSONArray

object RecentStoreHistory {
    private const val PREFS_NAME = "itemvault_recent_stores"
    private const val KEY_STORES = "stores_json"
    private const val MAX_ENTRIES = 8

    fun getRecentStoreNames(context: Context): List<String> {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val raw = prefs.getString(KEY_STORES, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val value = arr.optString(i).trim()
                    if (value.isNotEmpty()) add(value)
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun recordStoreName(context: Context, storeName: String) {
        val clean = storeName.trim()
        if (clean.length < 2) return
        val updated = buildList {
            add(clean)
            for (existing in getRecentStoreNames(context)) {
                if (!existing.equals(clean, ignoreCase = true)) {
                    add(existing)
                }
            }
        }.take(MAX_ENTRIES)

        val arr = JSONArray()
        updated.forEach { arr.put(it) }
        context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_STORES, arr.toString())
            .apply()
    }
}
