package com.example

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import com.example.data.local.ImageStorageManager
import com.example.data.local.VaultDatabase
import com.example.data.model.StoreProfile
import com.example.data.repository.StoreViewerRepository
import com.example.data.repository.VaultRepository
import com.example.ui.auth.AuthScreen
import com.example.ui.store.StoreViewerScreen
import com.example.ui.store.StoreViewerViewModel
import com.example.ui.theme.ItemVaultTheme
import com.example.ui.vault.VaultScreen
import com.example.ui.vault.VaultViewModel
import com.google.firebase.Firebase
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FirebaseFirestore

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ItemVaultTheme {
                AppNavigation()
            }
        }
    }
}

@Composable
fun AppNavigation() {
    val context = LocalContext.current
    val appContext = context.applicationContext
    val storeViewerRepository = remember(appContext) {
        val databaseId = appContext.getString(R.string.firestore_database_id)
        StoreViewerRepository(FirebaseFirestore.getInstance(databaseId))
    }

    var currentUser by remember { mutableStateOf(Firebase.auth.currentUser) }
    var activeViewingStore by remember { mutableStateOf<StoreProfile?>(null) }

    DisposableEffect(Unit) {
        val listener = FirebaseAuth.AuthStateListener { auth ->
            currentUser = auth.currentUser
        }
        Firebase.auth.addAuthStateListener(listener)
        onDispose {
            Firebase.auth.removeAuthStateListener(listener)
        }
    }

    val viewingStore = activeViewingStore
    val user = currentUser

    when {
        viewingStore != null -> {
            key(viewingStore.storeSlug) {
                val storeViewModel: StoreViewerViewModel = viewModel(
                    key = "store_${viewingStore.storeSlug}",
                    factory = viewModelFactory {
                        initializer {
                            val app = checkNotNull(this[APPLICATION_KEY]) {
                                "APPLICATION_KEY missing from CreationExtras"
                            }
                            val databaseId = app.getString(R.string.firestore_database_id)
                            StoreViewerViewModel(
                                repository = StoreViewerRepository(FirebaseFirestore.getInstance(databaseId)),
                                storeSlug = viewingStore.storeSlug,
                            )
                        }
                    },
                )

                StoreViewerScreen(
                    storeProfile = viewingStore,
                    viewModel = storeViewModel,
                    onBack = { activeViewingStore = null },
                )
            }
        }

        user == null -> {
            AuthScreen(
                storeViewerRepository = storeViewerRepository,
                onStoreFound = { profile -> activeViewingStore = profile },
                onAuthSuccess = { currentUser = Firebase.auth.currentUser },
            )
        }

        else -> {
            val uid = user.uid
            key(uid) {
                val vaultViewModel: VaultViewModel = viewModel(
                    key = uid,
                    factory = viewModelFactory {
                        initializer {
                            val app = checkNotNull(this[APPLICATION_KEY]) {
                                "APPLICATION_KEY missing from CreationExtras"
                            }
                            val databaseId = app.getString(R.string.firestore_database_id)
                            val firestore = FirebaseFirestore.getInstance(databaseId)
                            val localDao = VaultDatabase.getInstance(app).localItemDao()
                            val imageStorage = ImageStorageManager(app)
                            val repository = VaultRepository(
                                db = firestore,
                                localDao = localDao,
                                imageStorage = imageStorage,
                            )
                            VaultViewModel(
                                repository = repository,
                                imageStorage = imageStorage,
                                currentUserId = uid,
                            )
                        }
                    },
                )

                VaultScreen(
                    viewModel = vaultViewModel,
                    storeViewerRepository = storeViewerRepository,
                    onOpenPublicStore = { profile -> activeViewingStore = profile },
                    onSignedOut = {
                        activeViewingStore = null
                        currentUser = Firebase.auth.currentUser
                    },
                )
            }
        }
    }
}
