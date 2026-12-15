package com.example.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.NorthWest
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.data.model.ItemRecord
import com.example.ui.theme.JetBrainsMonoFontFamily

@Composable
fun ItemSearchBarWithSuggestions(
    query: String,
    allItems: List<ItemRecord>,
    onQueryChanged: (String) -> Unit,
    onSuggestionOpenItem: (ItemRecord) -> Unit,
    inputTestTag: String,
    clearTestTag: String,
    modifier: Modifier = Modifier,
) {
    val focusManager = LocalFocusManager.current
    var isFocused by remember { mutableStateOf(false) }
    var suppressSuggestions by remember { mutableStateOf(false) }

    val suggestions = remember(query, allItems) {
        rankItemSuggestions(query = query, allItems = allItems)
    }
    val showSuggestions = isFocused && !suppressSuggestions && query.isNotBlank() && suggestions.isNotEmpty()

    Column(modifier = modifier.fillMaxWidth()) {
        OutlinedTextField(
            value = query,
            onValueChange = {
                suppressSuggestions = false
                onQueryChanged(it)
            },
            placeholder = { Text(stringResource(R.string.search_placeholder)) },
            leadingIcon = {
                Icon(
                    imageVector = Icons.Filled.Search,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            },
            trailingIcon = {
                if (query.isNotEmpty()) {
                    IconButton(
                        onClick = {
                            suppressSuggestions = false
                            onQueryChanged("")
                        },
                        modifier = Modifier.testTag(clearTestTag),
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Close,
                            contentDescription = stringResource(R.string.clear_search),
                        )
                    }
                }
            },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(
                onSearch = {
                    suppressSuggestions = true
                    focusManager.clearFocus()
                },
            ),
            shape = RoundedCornerShape(16.dp),
            colors = OutlinedTextFieldDefaults.colors(
                focusedContainerColor = MaterialTheme.colorScheme.surface,
                unfocusedContainerColor = MaterialTheme.colorScheme.surface,
                unfocusedBorderColor = MaterialTheme.colorScheme.outline,
            ),
            modifier = Modifier
                .fillMaxWidth()
                .onFocusChanged { focusState ->
                    isFocused = focusState.isFocused
                    if (!focusState.isFocused) {
                        suppressSuggestions = false
                    }
                }
                .testTag(inputTestTag),
        )

        AnimatedVisibility(visible = showSuggestions) {
            Surface(
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 4.dp,
                shadowElevation = 4.dp,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 6.dp)
                    .testTag("${inputTestTag}_suggestions"),
            ) {
                Column {
                    Text(
                        text = stringResource(R.string.matching_suggestions),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                    )
                    suggestions.forEachIndexed { index, item ->
                        if (index > 0) {
                            HorizontalDivider(
                                color = MaterialTheme.colorScheme.outline.copy(alpha = 0.45f),
                            )
                        }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 52.dp)
                                .clickable {
                                    suppressSuggestions = true
                                    onQueryChanged(item.itemCode)
                                    focusManager.clearFocus()
                                    onSuggestionOpenItem(item)
                                }
                                .padding(horizontal = 12.dp, vertical = 8.dp)
                                .testTag("${inputTestTag}_suggestion_${item.id}"),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            VaultItemImage(
                                localImagePath = item.localImagePath,
                                imageBase64 = item.imageBase64,
                                contentDescription = item.itemCode,
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(RoundedCornerShape(8.dp)),
                                contentScale = ContentScale.Crop,
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = item.itemCode,
                                    style = MaterialTheme.typography.bodyMedium.copy(
                                        fontFamily = JetBrainsMonoFontFamily,
                                        fontWeight = FontWeight.Bold,
                                    ),
                                    color = MaterialTheme.colorScheme.onSurface,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                val subtitle = if (item.label.isNotBlank()) {
                                    "${item.label} · ${item.category.label}"
                                } else {
                                    item.category.label
                                }
                                Text(
                                    text = subtitle,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            IconButton(
                                onClick = {
                                    suppressSuggestions = true
                                    onQueryChanged(item.itemCode)
                                    focusManager.clearFocus()
                                },
                                modifier = Modifier.minimumInteractiveComponentSize(),
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.NorthWest,
                                    contentDescription = stringResource(R.string.fill_search_query),
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun StoreSuggestionsDropdown(
    query: String,
    recentStores: List<String>,
    visible: Boolean,
    onSelectStore: (String) -> Unit,
    testTagPrefix: String,
    modifier: Modifier = Modifier,
) {
    val trimmed = query.trim().lowercase()
    val matches = remember(trimmed, recentStores) {
        recentStores
            .filter { trimmed.isEmpty() || it.lowercase().contains(trimmed) }
            .filterNot { it.equals(query.trim(), ignoreCase = true) }
            .take(5)
    }

    AnimatedVisibility(visible = visible && matches.isNotEmpty(), modifier = modifier) {
        Surface(
            shape = RoundedCornerShape(14.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 3.dp,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            modifier = Modifier
                .fillMaxWidth()
                .testTag("${testTagPrefix}_suggestions"),
        ) {
            Column {
                Text(
                    text = stringResource(R.string.recent_stores),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                )
                matches.forEachIndexed { index, storeName ->
                    if (index > 0) {
                        HorizontalDivider(color = MaterialTheme.colorScheme.outline.copy(alpha = 0.4f))
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clickable { onSelectStore(storeName) }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Filled.History,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(18.dp),
                        )
                        Text(
                            text = storeName,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
        }
    }
}

private fun rankItemSuggestions(query: String, allItems: List<ItemRecord>): List<ItemRecord> {
    if (allItems.isEmpty()) return emptyList()
    val q = query.trim().lowercase()
    if (q.isEmpty()) return emptyList()
    return allItems
        .mapNotNull { item ->
            val code = item.itemCode.lowercase()
            val label = item.label.lowercase()
            val notes = item.notes.lowercase()
            val cat = item.category.label.lowercase()
            val score = when {
                code == q -> 0
                code.startsWith(q) -> 1
                label.startsWith(q) -> 2
                code.contains(q) -> 3
                label.contains(q) -> 4
                cat.startsWith(q) -> 5
                notes.contains(q) || cat.contains(q) -> 6
                else -> return@mapNotNull null
            }
            score to item
        }
        .sortedBy { it.first }
        .map { it.second }
        .take(6)
}
