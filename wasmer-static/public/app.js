import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyAoLZreBh7uG8I-rFxBNwgt7rGt97lDXUU",
  authDomain: "gen-lang-client-0000494107.firebaseapp.com",
  projectId: "gen-lang-client-0000494107",
  storageBucket: "gen-lang-client-0000494107.firebasestorage.app",
  messagingSenderId: "1072836761748",
  appId: "1:1072836761748:android:ca11aecfcccdafad91bc81",
};

const FIRESTORE_DATABASE_ID =
  "ai-studio-android-itemvaul-cab42a9c-70af-446f-962a-1599b81be152";
const GOOGLE_WEB_CLIENT_ID =
  "1072836761748-59n4del71vc7onjl2a8k3r4jfdfa5r3m.apps.googleusercontent.com";

const CATEGORIES = ["All", "General", "Parts", "Electronics", "Tools", "Stock", "Other"];
const LOCAL_GUEST_UID = "local_browser_vault";
const IDB_NAME = "ItemVaultWebDB";
const IDB_STORE = "items";
const THEME_KEY = "itemvault_theme";
const LOCAL_MODE_KEY = "itemvault_local_mode";
const RECENT_STORES_KEY = "itemvault_recent_stores";

const app = initializeApp(FIREBASE_CONFIG);
const auth = getAuth(app);
const db = getFirestore(app, FIRESTORE_DATABASE_ID);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });
let gisInitialized = false;

// -------------------- Helpers --------------------

function normalizeStoreSlug(raw) {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isValidStoreSlug(slug) {
  return slug.length >= 2 && slug.length <= 40 && /^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(slug);
}

function normalizeCategory(raw) {
  const valid = ["General", "Parts", "Electronics", "Tools", "Stock", "Other"];
  const found = valid.find((c) => c.toLowerCase() === String(raw || "").trim().toLowerCase());
  return found || "General";
}

function createId(prefix = "iv") {
  if (crypto && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "").slice(0, 20);
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function toDisplaySrc(localImageDataUrl, imageBase64) {
  if (localImageDataUrl && localImageDataUrl.startsWith("data:")) return localImageDataUrl;
  if (!imageBase64) return "";
  if (imageBase64.startsWith("data:")) return imageBase64;
  return `data:image/jpeg;base64,${imageBase64}`;
}

function stripDataUrlPrefix(dataUrl) {
  return String(dataUrl || "").replace(/^data:image\/[^;]+;base64,/, "");
}

function formatStoreShareUrl(storeSlug) {
  const url = new URL(window.location.href);
  url.searchParams.set("store", storeSlug);
  url.hash = "";
  return url.toString();
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.remove("hidden");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.add("hidden");
  }, 2800);
}

async function copyText(value, successMsg) {
  try {
    await navigator.clipboard.writeText(value);
    showToast(successMsg);
  } catch {
    showToast("Could not copy automatically. Please copy manually.");
  }
}

// -------------------- IndexedDB Local Storage --------------------

function openLocalDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) {
        const store = idb.createObjectStore(IDB_STORE, { keyPath: "id" });
        store.createIndex("by_user", "userId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetItemsForUser(userId) {
  const idb = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readonly");
    const idx = tx.objectStore(IDB_STORE).index("by_user");
    const req = idx.getAll(userId);
    req.onsuccess = () => {
      const list = (req.result || []).sort((a, b) => (b.updatedAtMillis || 0) - (a.updatedAtMillis || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

async function idbPutItem(item) {
  const idb = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDeleteItem(itemId) {
  const idb = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).delete(itemId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbReplaceSyncedItems(userId, cloudItems) {
  const existing = await idbGetItemsForUser(userId);
  const existingMap = new Map(existing.map((i) => [i.id, i]));
  const cloudIds = new Set(cloudItems.map((i) => i.id));
  const idb = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, "readwrite");
    const store = tx.objectStore(IDB_STORE);
    for (const oldItem of existing) {
      if (oldItem.syncedToCloud && !cloudIds.has(oldItem.id)) {
        store.delete(oldItem.id);
      }
    }
    for (const item of cloudItems) {
      const prev = existingMap.get(item.id);
      store.put({
        ...item,
        localImageDataUrl: (prev && prev.localImageDataUrl) || "",
      });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// -------------------- Image Compression --------------------

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not decode image file."));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("Could not read selected file."));
    reader.readAsDataURL(file);
  });
}

function renderScaledJpeg(img, maxEdge, quality) {
  const largest = Math.max(img.width, img.height);
  const scale = largest > maxEdge ? maxEdge / largest : 1;
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL("image/jpeg", quality);
}

async function compressImageForVault(file) {
  const img = await loadImageElement(file);
  const localDataUrl = renderScaledJpeg(img, 1600, 0.88);

  let maxDim = 640;
  let quality = 0.78;
  let cloudBase64 = "";
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = renderScaledJpeg(img, maxDim, quality);
    const raw = stripDataUrlPrefix(candidate);
    if (raw.length <= 320000) {
      cloudBase64 = raw;
      break;
    }
    if (quality > 0.42) {
      quality -= 0.12;
    } else {
      maxDim = Math.max(160, Math.round(maxDim * 0.75));
      quality = 0.65;
    }
  }
  if (!cloudBase64) {
    cloudBase64 = stripDataUrlPrefix(renderScaledJpeg(img, 240, 0.5)).slice(0, 320000);
  }
  return { localDataUrl, imageBase64: cloudBase64 };
}

// -------------------- App State --------------------

const state = {
  user: null,
  isLocalMode: sessionStorage.getItem(LOCAL_MODE_KEY) === "1",
  vaultItems: [],
  ownerStore: null,
  vaultSearch: "",
  vaultCategory: "All",
  vaultGrid: true,
  vaultLoading: false,
  viewingStore: null,
  storeItems: [],
  storeSearch: "",
  storeCategory: "All",
  storeGrid: true,
  storeLoading: false,
  storeError: "",
  editingItem: null,
  detailItem: null,
  detailReadOnly: false,
  pendingImageLocalUrl: "",
  pendingImageBase64: "",
  removeExistingImage: false,
};

let unsubCloudItems = null;
let unsubOwnerStore = null;
let unsubPublicStore = null;

// -------------------- DOM References --------------------

const authView = document.getElementById("auth-view");
const vaultView = document.getElementById("vault-view");
const storeView = document.getElementById("store-view");

const modalBackdrop = document.getElementById("modal-backdrop");
const itemEditorModal = document.getElementById("item-editor-modal");
const itemDetailModal = document.getElementById("item-detail-modal");
const storeSettingsModal = document.getElementById("store-settings-modal");
const browseStoreModal = document.getElementById("browse-store-modal");

// -------------------- Theme --------------------

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(THEME_KEY, theme);
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "dark" || saved === "light") {
    applyTheme(saved);
  } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
    applyTheme("dark");
  } else {
    applyTheme("light");
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme");
  applyTheme(current === "dark" ? "light" : "dark");
}

// -------------------- Navigation & Rendering --------------------

function renderActiveScreen() {
  if (state.viewingStore) {
    authView.classList.add("hidden");
    vaultView.classList.add("hidden");
    storeView.classList.remove("hidden");
    renderStoreViewer();
    return;
  }

  if (state.user || state.isLocalMode) {
    authView.classList.add("hidden");
    storeView.classList.add("hidden");
    vaultView.classList.remove("hidden");
    renderVaultScreen();
    return;
  }

  vaultView.classList.add("hidden");
  storeView.classList.add("hidden");
  authView.classList.remove("hidden");
}

function iconGridSvg() {
  return `<svg viewBox="0 0 24 24" class="icon"><path fill="currentColor" d="M3 3h8v8H3V3zm0 10h8v8H3v-8zM13 3h8v8h-8V3zm0 10h8v8h-8v-8z"/></svg>`;
}

function iconListSvg() {
  return `<svg viewBox="0 0 24 24" class="icon"><path fill="currentColor" d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/></svg>`;
}

function renderCategoryChips(containerEl, selectedCategory, onSelect) {
  containerEl.replaceChildren();
  for (const cat of CATEGORIES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `chip${selectedCategory === cat ? " selected" : ""}`;
    btn.textContent = cat;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", selectedCategory === cat ? "true" : "false");
    btn.addEventListener("click", () => onSelect(cat));
    containerEl.appendChild(btn);
  }
}

function getRecentStores() {
  try {
    const raw = localStorage.getItem(RECENT_STORES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === "string" && s.trim().length > 0) : [];
  } catch {
    return [];
  }
}

function recordRecentStore(storeName) {
  const clean = String(storeName || "").trim();
  if (!clean) return;
  const current = getRecentStores().filter((s) => s.toLowerCase() !== clean.toLowerCase());
  current.unshift(clean);
  try {
    localStorage.setItem(RECENT_STORES_KEY, JSON.stringify(current.slice(0, 8)));
  } catch {
    // Ignore storage quota issues
  }
}

function rankItemSuggestions(queryText, items) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const q = String(queryText || "").trim().toLowerCase();
  if (!q) return [];

  const scored = [];
  for (const item of items) {
    const code = String(item.itemCode || "").toLowerCase();
    const label = String(item.label || "").toLowerCase();
    const notes = String(item.notes || "").toLowerCase();
    const cat = String(item.category || "").toLowerCase();
    let score = -1;
    if (code === q) score = 0;
    else if (code.startsWith(q)) score = 1;
    else if (label.startsWith(q)) score = 2;
    else if (code.includes(q)) score = 3;
    else if (label.includes(q)) score = 4;
    else if (cat.startsWith(q)) score = 5;
    else if (notes.includes(q) || cat.includes(q)) score = 6;
    if (score >= 0) {
      scored.push({ score, item });
    }
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, 6).map((entry) => entry.item);
}

function filterItems(items, queryText, category) {
  const q = queryText.trim().toLowerCase();
  return items.filter((item) => {
    const catOk = category === "All" || item.category === category;
    if (!catOk) return false;
    if (!q) return true;
    return (
      (item.itemCode || "").toLowerCase().includes(q) ||
      (item.label || "").toLowerCase().includes(q) ||
      (item.notes || "").toLowerCase().includes(q) ||
      (item.category || "").toLowerCase().includes(q)
    );
  });
}

function renderItemCollection(containerEl, items, isGrid, isReadOnly, onItemClick) {
  containerEl.className = isGrid ? "items-grid" : "items-list";
  containerEl.replaceChildren();

  for (const item of items) {
    const src = toDisplaySrc(item.localImageDataUrl, item.imageBase64);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = isGrid ? "item-card" : "item-row";
    btn.addEventListener("click", () => onItemClick(item));

    if (isGrid) {
      const thumbWrap = document.createElement("div");
      thumbWrap.className = "item-thumb-wrap";
      if (src) {
        const img = document.createElement("img");
        img.className = "item-thumb";
        img.src = src;
        img.alt = item.itemCode;
        img.loading = "lazy";
        thumbWrap.appendChild(img);
      } else {
        const empty = document.createElement("span");
        empty.className = "item-thumb-empty";
        empty.textContent = "No Image";
        thumbWrap.appendChild(empty);
      }

      const catBadge = document.createElement("span");
      catBadge.className = "card-cat-badge";
      catBadge.textContent = item.category;
      thumbWrap.appendChild(catBadge);

      if (!isReadOnly) {
        const dot = document.createElement("span");
        dot.className = `card-sync-dot${item.syncedToCloud ? "" : " local"}`;
        dot.title = item.syncedToCloud ? "Synced to Firestore + Device" : "Saved in Browser Storage";
        dot.textContent = item.syncedToCloud ? "✓" : "L";
        thumbWrap.appendChild(dot);
      }

      const body = document.createElement("div");
      body.className = "item-card-body";
      const code = document.createElement("div");
      code.className = "item-code";
      code.textContent = item.itemCode;
      body.appendChild(code);

      if (item.label) {
        const label = document.createElement("div");
        label.className = "item-label";
        label.textContent = item.label;
        body.appendChild(label);
      }

      btn.appendChild(thumbWrap);
      btn.appendChild(body);
    } else {
      const thumbWrap = document.createElement("div");
      thumbWrap.className = "row-thumb-wrap";
      if (src) {
        const img = document.createElement("img");
        img.className = "item-thumb";
        img.src = src;
        img.alt = item.itemCode;
        img.loading = "lazy";
        thumbWrap.appendChild(img);
      } else {
        const empty = document.createElement("span");
        empty.className = "item-thumb-empty";
        empty.textContent = "No Img";
        thumbWrap.appendChild(empty);
      }

      const body = document.createElement("div");
      body.className = "row-body";
      const code = document.createElement("div");
      code.className = "item-code";
      code.textContent = item.itemCode;
      body.appendChild(code);

      if (item.label) {
        const label = document.createElement("div");
        label.className = "item-label";
        label.textContent = item.label;
        body.appendChild(label);
      }

      const meta = document.createElement("div");
      meta.className = "row-meta";
      const pill = document.createElement("span");
      pill.className = "category-pill";
      pill.textContent = item.category;
      meta.appendChild(pill);
      if (!isReadOnly) {
        const syncPill = document.createElement("span");
        syncPill.className = "storage-pill";
        syncPill.textContent = item.syncedToCloud ? "Cloud + Device" : "Browser Local";
        meta.appendChild(syncPill);
      }
      body.appendChild(meta);

      btn.appendChild(thumbWrap);
      btn.appendChild(body);
    }

    containerEl.appendChild(btn);
  }
}

function renderVaultScreen() {
  const isCloud = Boolean(state.user);
  const countBadge = document.getElementById("vault-count-badge");
  const modeSub = document.getElementById("vault-mode-subtitle");
  const avatarLetter = document.getElementById("vault-avatar-letter");
  const menuIdentity = document.getElementById("vault-account-identity");
  const menuManageStore = document.getElementById("menu-manage-store");
  const menuSwitchGoogle = document.getElementById("menu-switch-google");
  const viewToggle = document.getElementById("vault-view-toggle");
  const banner = document.getElementById("store-sharing-banner");
  const bannerText = document.getElementById("store-banner-text");
  const copyStoreChip = document.getElementById("copy-store-chip");

  countBadge.textContent = String(state.vaultItems.length);
  modeSub.textContent = isCloud ? "Cloud & Device Catalog" : "Browser Local Storage (No Login)";

  const identityText = isCloud
    ? state.user.email || state.user.displayName || "Google Account"
    : "Browser Local Vault";
  avatarLetter.textContent = identityText.slice(0, 1).toUpperCase();
  menuIdentity.textContent = isCloud ? `Signed in as ${identityText}` : "Mode: Browser Local Storage";
  menuManageStore.classList.toggle("hidden", !isCloud);
  menuSwitchGoogle.classList.toggle("hidden", isCloud);

  viewToggle.innerHTML = state.vaultGrid ? iconListSvg() : iconGridSvg();

  if (isCloud && state.ownerStore) {
    banner.classList.add("live");
    bannerText.textContent = `Live for viewers as "${state.ownerStore.storeName}"`;
    copyStoreChip.classList.remove("hidden");
  } else if (isCloud) {
    banner.classList.remove("live");
    bannerText.textContent = "Private vault · Click to set a public store name";
    copyStoreChip.classList.add("hidden");
  } else {
    banner.classList.remove("live");
    bannerText.textContent = "Local browser storage only · Sign in with Google to publish a public store";
    copyStoreChip.classList.add("hidden");
  }

  document.getElementById("vault-clear-search").classList.toggle("hidden", !state.vaultSearch);

  renderCategoryChips(
    document.getElementById("vault-category-chips"),
    state.vaultCategory,
    (cat) => {
      state.vaultCategory = state.vaultCategory === cat && cat !== "All" ? "All" : cat;
      renderVaultScreen();
    }
  );

  const loadingEl = document.getElementById("vault-loading");
  const emptyEl = document.getElementById("vault-empty");
  const emptyTitle = document.getElementById("vault-empty-title");
  const emptySubtitle = document.getElementById("vault-empty-subtitle");
  const gridEl = document.getElementById("vault-items-container");

  const filtered = filterItems(state.vaultItems, state.vaultSearch, state.vaultCategory);

  if (state.vaultLoading && state.vaultItems.length === 0) {
    loadingEl.classList.remove("hidden");
    emptyEl.classList.add("hidden");
    gridEl.classList.add("hidden");
    return;
  }
  loadingEl.classList.add("hidden");

  if (state.vaultItems.length === 0) {
    emptyTitle.textContent = "Your vault is empty";
    emptySubtitle.textContent = "Click + Add Item to save an item code and image from your files or camera.";
    emptyEl.classList.remove("hidden");
    gridEl.classList.add("hidden");
  } else if (filtered.length === 0) {
    emptyTitle.textContent = "No matching items";
    emptySubtitle.textContent = "Try another item code, keyword, or category filter.";
    emptyEl.classList.remove("hidden");
    gridEl.classList.add("hidden");
  } else {
    emptyEl.classList.add("hidden");
    gridEl.classList.remove("hidden");
    renderItemCollection(gridEl, filtered, state.vaultGrid, false, (item) => openDetailModal(item, false));
  }
}

function renderStoreViewer() {
  const store = state.viewingStore;
  if (!store) return;

  document.getElementById("store-viewer-title").textContent = store.storeName;
  document.getElementById("store-viewer-count").textContent = String(state.storeItems.length);
  document.getElementById("store-view-toggle").innerHTML = state.storeGrid ? iconListSvg() : iconGridSvg();
  document.getElementById("store-clear-search").classList.toggle("hidden", !state.storeSearch);

  const errEl = document.getElementById("store-viewer-error");
  if (state.storeError) {
    errEl.textContent = state.storeError;
    errEl.classList.remove("hidden");
  } else {
    errEl.classList.add("hidden");
  }

  renderCategoryChips(
    document.getElementById("store-category-chips"),
    state.storeCategory,
    (cat) => {
      state.storeCategory = state.storeCategory === cat && cat !== "All" ? "All" : cat;
      renderStoreViewer();
    }
  );

  const loadingEl = document.getElementById("store-loading");
  const emptyEl = document.getElementById("store-empty");
  const emptyTitle = document.getElementById("store-empty-title");
  const emptySub = document.getElementById("store-empty-subtitle");
  const gridEl = document.getElementById("store-items-container");

  if (state.storeLoading) {
    loadingEl.classList.remove("hidden");
    emptyEl.classList.add("hidden");
    gridEl.classList.add("hidden");
    return;
  }
  loadingEl.classList.add("hidden");

  const filtered = filterItems(state.storeItems, state.storeSearch, state.storeCategory);
  if (state.storeItems.length === 0) {
    emptyTitle.textContent = "No items in this store yet";
    emptySub.textContent = "The store owner hasn't published any item codes or images yet.";
    emptyEl.classList.remove("hidden");
    gridEl.classList.add("hidden");
  } else if (filtered.length === 0) {
    emptyTitle.textContent = "No matching items";
    emptySub.textContent = "Try another item code, keyword, or category filter.";
    emptyEl.classList.remove("hidden");
    gridEl.classList.add("hidden");
  } else {
    emptyEl.classList.add("hidden");
    gridEl.classList.remove("hidden");
    renderItemCollection(gridEl, filtered, state.storeGrid, true, (item) => openDetailModal(item, true));
  }
}

// -------------------- Modals --------------------

function closeAllModals() {
  modalBackdrop.classList.add("hidden");
  itemEditorModal.classList.add("hidden");
  itemDetailModal.classList.add("hidden");
  storeSettingsModal.classList.add("hidden");
  browseStoreModal.classList.add("hidden");
}

function openModal(modalEl) {
  closeAllModals();
  modalBackdrop.classList.remove("hidden");
  modalEl.classList.remove("hidden");
}

function updateEditorImagePreview() {
  const preview = document.getElementById("editor-image-preview");
  const placeholder = document.getElementById("editor-image-placeholder");
  const removeBtn = document.getElementById("editor-remove-image");

  let src = "";
  if (!state.removeExistingImage) {
    if (state.pendingImageLocalUrl || state.pendingImageBase64) {
      src = toDisplaySrc(state.pendingImageLocalUrl, state.pendingImageBase64);
    } else if (state.editingItem) {
      src = toDisplaySrc(state.editingItem.localImageDataUrl, state.editingItem.imageBase64);
    }
  }

  if (src) {
    preview.src = src;
    preview.classList.remove("hidden");
    placeholder.classList.add("hidden");
    removeBtn.classList.remove("hidden");
  } else {
    preview.src = "";
    preview.classList.add("hidden");
    placeholder.classList.remove("hidden");
    removeBtn.classList.add("hidden");
  }
}

function openEditorModal(editingItem = null) {
  state.editingItem = editingItem;
  state.pendingImageLocalUrl = "";
  state.pendingImageBase64 = "";
  state.removeExistingImage = false;

  document.getElementById("editor-modal-title").textContent = editingItem ? "Edit Item" : "Add Item";
  document.getElementById("editor-save-btn").textContent = editingItem ? "Update Item" : "Save Item";
  document.getElementById("editor-item-code").value = editingItem ? editingItem.itemCode : "";
  document.getElementById("editor-item-label").value = editingItem ? editingItem.label : "";
  document.getElementById("editor-item-category").value = editingItem ? editingItem.category : "General";
  document.getElementById("editor-item-notes").value = editingItem ? editingItem.notes : "";
  document.getElementById("editor-file-input").value = "";
  document.getElementById("editor-camera-input").value = "";

  const errEl = document.getElementById("editor-error");
  errEl.classList.add("hidden");
  errEl.textContent = "";

  updateEditorImagePreview();
  openModal(itemEditorModal);
  document.getElementById("editor-item-code").focus();
}

function openDetailModal(item, readOnly) {
  state.detailItem = item;
  state.detailReadOnly = readOnly;

  document.getElementById("detail-category-badge").textContent = item.category;
  const storageBadge = document.getElementById("detail-storage-badge");
  if (readOnly) {
    storageBadge.classList.add("hidden");
  } else {
    storageBadge.classList.remove("hidden");
    storageBadge.textContent = item.syncedToCloud ? "Cloud + Device" : "Browser Local";
  }

  const src = toDisplaySrc(item.localImageDataUrl, item.imageBase64);
  const img = document.getElementById("detail-image");
  const noImg = document.getElementById("detail-no-image");
  if (src) {
    img.src = src;
    img.classList.remove("hidden");
    noImg.classList.add("hidden");
  } else {
    img.src = "";
    img.classList.add("hidden");
    noImg.classList.remove("hidden");
  }

  document.getElementById("detail-item-code").textContent = item.itemCode;
  const labelWrap = document.getElementById("detail-label-wrap");
  if (item.label) {
    document.getElementById("detail-label").textContent = item.label;
    labelWrap.classList.remove("hidden");
  } else {
    labelWrap.classList.add("hidden");
  }

  const notesWrap = document.getElementById("detail-notes-wrap");
  if (item.notes) {
    document.getElementById("detail-notes").textContent = item.notes;
    notesWrap.classList.remove("hidden");
  } else {
    notesWrap.classList.add("hidden");
  }

  document.getElementById("detail-owner-actions").classList.toggle("hidden", readOnly);
  openModal(itemDetailModal);
}

function openStoreSettingsModal() {
  if (!state.user) {
    showToast("Sign in with Google to publish your store for viewers.");
    return;
  }
  const input = document.getElementById("settings-store-name");
  const slugPreview = document.getElementById("settings-slug-preview");
  const unpublishBtn = document.getElementById("settings-unpublish-btn");
  const shareBox = document.getElementById("settings-share-link-box");
  const shareText = document.getElementById("settings-share-link-text");
  const errEl = document.getElementById("settings-error");

  errEl.classList.add("hidden");
  input.value = state.ownerStore ? state.ownerStore.storeName : "";
  const slug = normalizeStoreSlug(input.value);
  slugPreview.textContent = `Lookup slug: ${slug || "—"}`;

  if (state.ownerStore) {
    unpublishBtn.classList.remove("hidden");
    shareBox.classList.remove("hidden");
    shareText.textContent = formatStoreShareUrl(state.ownerStore.storeSlug);
  } else {
    unpublishBtn.classList.add("hidden");
    shareBox.classList.add("hidden");
  }

  openModal(storeSettingsModal);
  input.focus();
}

function openBrowseStoreModal() {
  document.getElementById("browse-store-input").value = "";
  const errEl = document.getElementById("browse-store-error");
  errEl.classList.add("hidden");
  errEl.textContent = "";
  document.getElementById("browse-store-suggestions").classList.add("hidden");
  openModal(browseStoreModal);
  document.getElementById("browse-store-input").focus();
}

// -------------------- Data Operations --------------------

function stopVaultListeners() {
  if (unsubCloudItems) {
    unsubCloudItems();
    unsubCloudItems = null;
  }
  if (unsubOwnerStore) {
    unsubOwnerStore();
    unsubOwnerStore = null;
  }
}

function stopPublicStoreListener() {
  if (unsubPublicStore) {
    unsubPublicStore();
    unsubPublicStore = null;
  }
}

async function startLocalVaultSession() {
  stopVaultListeners();
  state.isLocalMode = true;
  sessionStorage.setItem(LOCAL_MODE_KEY, "1");
  state.ownerStore = null;
  state.vaultLoading = true;
  renderActiveScreen();
  try {
    state.vaultItems = await idbGetItemsForUser(LOCAL_GUEST_UID);
  } catch (err) {
    showToast("Could not load browser storage.");
  } finally {
    state.vaultLoading = false;
    renderActiveScreen();
  }
}

async function startCloudVaultSession(user) {
  stopVaultListeners();
  state.vaultLoading = true;
  const warnEl = document.getElementById("vault-sync-warning");
  warnEl.classList.add("hidden");

  try {
    state.vaultItems = await idbGetItemsForUser(user.uid);
    renderActiveScreen();
  } catch {
    // Proceed with cloud snapshot
  }

  const itemsCol = collection(db, "users", user.uid, "items");
  unsubCloudItems = onSnapshot(
    itemsCol,
    async (snap) => {
      const cloudItems = snap.docs
        .map((d) => {
          const data = d.data();
          const createdMs = data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now();
          const updatedMs = data.updatedAt?.toMillis ? data.updatedAt.toMillis() : Date.now();
          return {
            id: d.id,
            userId: data.userId || user.uid,
            itemCode: data.itemCode || "",
            label: data.label || "",
            category: normalizeCategory(data.category),
            notes: data.notes || "",
            imageBase64: data.imageBase64 || "",
            localImageDataUrl: "",
            createdAtMillis: createdMs,
            updatedAtMillis: updatedMs,
            syncedToCloud: true,
          };
        })
        .sort((a, b) => b.updatedAtMillis - a.updatedAtMillis);

      await idbReplaceSyncedItems(user.uid, cloudItems).catch(() => {});
      const mergedLocal = await idbGetItemsForUser(user.uid).catch(() => cloudItems);
      state.vaultItems = mergedLocal.length ? mergedLocal : cloudItems;
      state.vaultLoading = false;
      warnEl.classList.add("hidden");
      renderActiveScreen();
    },
    (err) => {
      state.vaultLoading = false;
      warnEl.textContent = err.message || "Cloud sync warning — showing browser cache.";
      warnEl.classList.remove("hidden");
      renderActiveScreen();
    }
  );

  const storeQuery = query(collection(db, "stores"), where("ownerId", "==", user.uid));
  unsubOwnerStore = onSnapshot(
    storeQuery,
    (snap) => {
      const first = snap.docs[0];
      state.ownerStore = first
        ? {
            id: first.id,
            ownerId: first.data().ownerId,
            storeSlug: first.data().storeSlug || first.id,
            storeName: first.data().storeName || first.id,
          }
        : null;
      renderActiveScreen();
    },
    () => {}
  );
}

async function saveVaultItem({ itemCode, label, category, notes }) {
  const existing = state.editingItem;
  const trimmedCode = itemCode.trim();
  const trimmedLabel = label.trim();
  const trimmedNotes = notes.trim();
  const normalizedCat = normalizeCategory(category);

  let resolvedLocalUrl = "";
  let resolvedBase64 = "";
  if (state.removeExistingImage) {
    resolvedLocalUrl = "";
    resolvedBase64 = "";
  } else if (state.pendingImageLocalUrl || state.pendingImageBase64) {
    resolvedLocalUrl = state.pendingImageLocalUrl;
    resolvedBase64 = state.pendingImageBase64;
  } else if (existing) {
    resolvedLocalUrl = existing.localImageDataUrl || "";
    resolvedBase64 = existing.imageBase64 || "";
  }

  const now = Date.now();
  const isCloud = Boolean(state.user);

  if (!isCloud) {
    const id = existing ? existing.id : createId();
    const record = {
      id,
      userId: LOCAL_GUEST_UID,
      itemCode: trimmedCode,
      label: trimmedLabel,
      category: normalizedCat,
      notes: trimmedNotes,
      localImageDataUrl: resolvedLocalUrl,
      imageBase64: resolvedBase64,
      createdAtMillis: existing ? existing.createdAtMillis : now,
      updatedAtMillis: now,
      syncedToCloud: false,
    };
    await idbPutItem(record);
    state.vaultItems = await idbGetItemsForUser(LOCAL_GUEST_UID);
    closeAllModals();
    renderActiveScreen();
    showToast(existing ? "Item updated in browser storage" : "Item saved to browser storage");
    return;
  }

  const uid = state.user.uid;
  const itemRef = existing
    ? doc(db, "users", uid, "items", existing.id)
    : doc(collection(db, "users", uid, "items"));
  const itemId = itemRef.id;

  const localDraft = {
    id: itemId,
    userId: uid,
    itemCode: trimmedCode,
    label: trimmedLabel,
    category: normalizedCat,
    notes: trimmedNotes,
    localImageDataUrl: resolvedLocalUrl,
    imageBase64: resolvedBase64,
    createdAtMillis: existing ? existing.createdAtMillis : now,
    updatedAtMillis: now,
    syncedToCloud: false,
  };
  await idbPutItem(localDraft);

  if (existing) {
    await updateDoc(itemRef, {
      itemCode: trimmedCode,
      label: trimmedLabel,
      category: normalizedCat,
      notes: trimmedNotes,
      imageBase64: resolvedBase64,
      updatedAt: serverTimestamp(),
    });
  } else {
    await setDoc(itemRef, {
      userId: uid,
      itemCode: trimmedCode,
      label: trimmedLabel,
      category: normalizedCat,
      notes: trimmedNotes,
      imageBase64: resolvedBase64,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (state.ownerStore && state.ownerStore.storeSlug) {
    const storeItemRef = doc(db, "stores", state.ownerStore.storeSlug, "items", itemId);
    const snap = await getDoc(storeItemRef);
    if (snap.exists()) {
      await updateDoc(storeItemRef, {
        itemCode: trimmedCode,
        label: trimmedLabel,
        category: normalizedCat,
        notes: trimmedNotes,
        imageBase64: resolvedBase64,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(storeItemRef, {
        itemCode: trimmedCode,
        label: trimmedLabel,
        category: normalizedCat,
        notes: trimmedNotes,
        imageBase64: resolvedBase64,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  await idbPutItem({ ...localDraft, syncedToCloud: true });
  closeAllModals();
  showToast(existing ? "Item updated" : "Item saved to cloud & device");
}

async function deleteVaultItem(item) {
  if (!window.confirm(`Delete "${item.itemCode}"?`)) return;
  if (!state.user) {
    await idbDeleteItem(item.id);
    state.vaultItems = await idbGetItemsForUser(LOCAL_GUEST_UID);
    closeAllModals();
    renderActiveScreen();
    showToast("Item deleted");
    return;
  }

  const uid = state.user.uid;
  await deleteDoc(doc(db, "users", uid, "items", item.id));
  if (state.ownerStore && state.ownerStore.storeSlug) {
    await deleteDoc(doc(db, "stores", state.ownerStore.storeSlug, "items", item.id)).catch(() => {});
  }
  await idbDeleteItem(item.id);
  closeAllModals();
  showToast("Item deleted");
}

async function claimOrUpdateStore(rawName) {
  const trimmedName = rawName.trim();
  const newSlug = normalizeStoreSlug(trimmedName);
  if (trimmedName.length < 2 || trimmedName.length > 50 || !isValidStoreSlug(newSlug)) {
    throw new Error("Enter 2 to 50 characters with at least 2 letters or numbers.");
  }

  const uid = state.user.uid;
  const existingOwnerQuery = await getDocs(query(collection(db, "stores"), where("ownerId", "==", uid)));
  const currentOwnerDoc = existingOwnerQuery.docs[0] || null;
  const targetRef = doc(db, "stores", newSlug);

  if (currentOwnerDoc && currentOwnerDoc.id === newSlug) {
    await updateDoc(targetRef, {
      storeName: trimmedName,
      updatedAt: serverTimestamp(),
    });
    return { ownerId: uid, storeSlug: newSlug, storeName: trimmedName };
  }

  const existingTarget = await getDoc(targetRef);
  if (existingTarget.exists() && existingTarget.data().ownerId !== uid) {
    throw new Error("That store name is already taken. Try a different name.");
  }

  await setDoc(targetRef, {
    ownerId: uid,
    storeSlug: newSlug,
    storeName: trimmedName,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const userItemsSnap = await getDocs(collection(db, "users", uid, "items"));
  const docs = userItemsSnap.docs;
  for (let i = 0; i < docs.length; i += 250) {
    const batch = writeBatch(db);
    for (const d of docs.slice(i, i + 250)) {
      const data = d.data();
      batch.set(doc(db, "stores", newSlug, "items", d.id), {
        itemCode: data.itemCode,
        label: data.label || "",
        category: normalizeCategory(data.category),
        notes: data.notes || "",
        imageBase64: data.imageBase64 || "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }

  if (currentOwnerDoc && currentOwnerDoc.id !== newSlug) {
    await deleteStoreBySlug(currentOwnerDoc.id);
  }

  return { ownerId: uid, storeSlug: newSlug, storeName: trimmedName };
}

async function deleteStoreBySlug(storeSlug) {
  const itemsSnap = await getDocs(collection(db, "stores", storeSlug, "items"));
  const docs = itemsSnap.docs;
  for (let i = 0; i < docs.length; i += 250) {
    const batch = writeBatch(db);
    for (const d of docs.slice(i, i + 250)) {
      batch.delete(d.ref);
    }
    await batch.commit();
  }
  await deleteDoc(doc(db, "stores", storeSlug));
}

async function findPublicStore(rawName) {
  const slug = normalizeStoreSlug(rawName);
  if (!isValidStoreSlug(slug)) {
    throw new Error("Enter at least 2 letters or numbers for the store name.");
  }
  const snap = await getDoc(doc(db, "stores", slug));
  if (!snap.exists()) return null;
  const data = snap.data();
  return {
    id: snap.id,
    ownerId: data.ownerId || "",
    storeSlug: data.storeSlug || snap.id,
    storeName: data.storeName || snap.id,
  };
}

function openPublicStore(storeProfile) {
  stopPublicStoreListener();
  if (storeProfile && storeProfile.storeName) {
    recordRecentStore(storeProfile.storeName);
  }
  state.viewingStore = storeProfile;
  state.storeItems = [];
  state.storeSearch = "";
  state.storeCategory = "All";
  state.storeLoading = true;
  state.storeError = "";
  document.getElementById("store-search-input").value = "";
  document.getElementById("store-search-suggestions").classList.add("hidden");

  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.set("store", storeProfile.storeSlug);
  window.history.replaceState({}, "", nextUrl);

  renderActiveScreen();

  unsubPublicStore = onSnapshot(
    collection(db, "stores", storeProfile.storeSlug, "items"),
    (snap) => {
      state.storeItems = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            itemCode: data.itemCode || "",
            label: data.label || "",
            category: normalizeCategory(data.category),
            notes: data.notes || "",
            imageBase64: data.imageBase64 || "",
            localImageDataUrl: "",
            updatedAtMillis: data.updatedAt?.toMillis ? data.updatedAt.toMillis() : 0,
            syncedToCloud: true,
          };
        })
        .sort((a, b) => b.updatedAtMillis - a.updatedAtMillis);
      state.storeLoading = false;
      state.storeError = "";
      renderActiveScreen();
    },
    (err) => {
      state.storeLoading = false;
      state.storeError = err.message || "Could not load store items.";
      renderActiveScreen();
    }
  );
}

function closePublicStore() {
  stopPublicStoreListener();
  state.viewingStore = null;
  state.storeItems = [];
  const nextUrl = new URL(window.location.href);
  nextUrl.searchParams.delete("store");
  window.history.replaceState({}, "", nextUrl);
  renderActiveScreen();
}

// -------------------- Event Wiring --------------------

function bindEvents() {
  document.getElementById("auth-theme-toggle").addEventListener("click", toggleTheme);
  document.getElementById("vault-theme-toggle").addEventListener("click", toggleTheme);

  // Welcome store lookup + recent store auto-suggestions
  const lookupAuthStore = async (rawStoreName) => {
    const input = document.getElementById("auth-store-input");
    const errEl = document.getElementById("auth-store-error");
    const btn = document.getElementById("auth-store-submit");
    const targetName = typeof rawStoreName === "string" ? rawStoreName : input.value;
    errEl.classList.add("hidden");
    btn.disabled = true;
    try {
      const profile = await findPublicStore(targetName);
      if (!profile) {
        errEl.textContent = `No store found for "${targetName.trim()}". Check the store name and try again.`;
        errEl.classList.remove("hidden");
      } else {
        openPublicStore(profile);
      }
    } catch (err) {
      errEl.textContent = err.message || "Could not look up store.";
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false;
    }
  };

  document.getElementById("auth-store-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    document.getElementById("auth-store-suggestions").classList.add("hidden");
    await lookupAuthStore();
  });

  setupStoreAutocomplete({
    inputEl: document.getElementById("auth-store-input"),
    dropdownEl: document.getElementById("auth-store-suggestions"),
    onSelectStore: async (storeName) => {
      document.getElementById("auth-store-input").value = storeName;
      await lookupAuthStore(storeName);
    },
  });

  // Local browser vault button
  document.getElementById("open-local-vault-btn").addEventListener("click", () => {
    startLocalVaultSession();
  });

  // Google Identity Services + Firebase Popup Fallback
  const handleGisCredential = async (response) => {
    const errBanner = document.getElementById("auth-error-banner");
    errBanner.classList.add("hidden");
    try {
      const cred = GoogleAuthProvider.credential(response.credential);
      await signInWithCredential(auth, cred);
      state.isLocalMode = false;
      sessionStorage.removeItem(LOCAL_MODE_KEY);
    } catch (err) {
      const msg = err.message || "Google Sign-In failed.";
      errBanner.textContent = msg;
      errBanner.classList.remove("hidden");
      showToast(msg);
    }
  };

  const initGoogleIdentityServices = () => {
    if (gisInitialized || !window.google?.accounts?.id) return false;
    gisInitialized = true;
    window.google.accounts.id.initialize({
      client_id: GOOGLE_WEB_CLIENT_ID,
      callback: handleGisCredential,
      auto_select: false,
      ux_mode: "popup",
      context: "signin",
    });

    const wrap = document.getElementById("gis-button-wrap");
    const fallbackBtn = document.getElementById("google-signin-btn");
    if (wrap) {
      wrap.replaceChildren();
      window.google.accounts.id.renderButton(wrap, {
        theme: document.documentElement.getAttribute("data-theme") === "dark" ? "filled_black" : "outline",
        size: "large",
        shape: "pill",
        text: "continue_with",
        logo_alignment: "left",
        width: Math.min(400, Math.max(260, wrap.parentElement?.clientWidth || 360)),
      });
      wrap.classList.remove("hidden");
      fallbackBtn?.classList.add("hidden");
    }
    return true;
  };

  const triggerPopupSignIn = async () => {
    const errBanner = document.getElementById("auth-error-banner");
    const btn = document.getElementById("google-signin-btn");
    errBanner.classList.add("hidden");
    btn.disabled = true;
    try {
      await signInWithPopup(auth, googleProvider);
      state.isLocalMode = false;
      sessionStorage.removeItem(LOCAL_MODE_KEY);
    } catch (err) {
      let msg = err.message || "Google Sign-In failed.";
      if (err.code === "auth/unauthorized-domain") {
        msg = `Add "${window.location.hostname}" to Firebase Console -> Authentication -> Settings -> Authorized domains to enable Google Sign-In on this Wasmer URL. Public store viewing & Browser Local Vault work right now without setup.`;
      } else if (err.code === "auth/popup-closed-by-user") {
        msg = "";
      }
      if (msg) {
        errBanner.textContent = msg;
        errBanner.classList.remove("hidden");
        showToast(msg);
      }
    } finally {
      btn.disabled = false;
    }
  };

  if (!initGoogleIdentityServices()) {
    let attempts = 0;
    const gisTimer = setInterval(() => {
      attempts += 1;
      if (initGoogleIdentityServices() || attempts >= 25) {
        clearInterval(gisTimer);
      }
    }, 200);
  }

  document.getElementById("google-signin-btn").addEventListener("click", triggerPopupSignIn);
  document.getElementById("menu-switch-google").addEventListener("click", () => {
    document.getElementById("vault-account-menu").classList.add("hidden");
    if (window.google?.accounts?.id && gisInitialized) {
      window.google.accounts.id.prompt((notification) => {
        if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
          triggerPopupSignIn();
        }
      });
    } else {
      triggerPopupSignIn();
    }
  });

  // Vault topbar & menu
  document.getElementById("vault-view-toggle").addEventListener("click", () => {
    state.vaultGrid = !state.vaultGrid;
    renderVaultScreen();
  });
  document.getElementById("vault-browse-stores-top").addEventListener("click", openBrowseStoreModal);
  document.getElementById("vault-other-stores-btn").addEventListener("click", openBrowseStoreModal);
  document.getElementById("menu-browse-store").addEventListener("click", () => {
    document.getElementById("vault-account-menu").classList.add("hidden");
    openBrowseStoreModal();
  });

  const accountBtn = document.getElementById("vault-account-btn");
  const accountMenu = document.getElementById("vault-account-menu");
  accountBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isHidden = accountMenu.classList.toggle("hidden");
    accountBtn.setAttribute("aria-expanded", isHidden ? "false" : "true");
  });
  document.addEventListener("click", () => {
    accountMenu.classList.add("hidden");
    accountBtn.setAttribute("aria-expanded", "false");
  });

  document.getElementById("menu-manage-store").addEventListener("click", () => {
    accountMenu.classList.add("hidden");
    openStoreSettingsModal();
  });

  document.getElementById("menu-export-json").addEventListener("click", () => {
    accountMenu.classList.add("hidden");
    const blob = new Blob([JSON.stringify(state.vaultItems, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `itemvault-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Backup exported");
  });

  document.getElementById("menu-sign-out").addEventListener("click", async () => {
    accountMenu.classList.add("hidden");
    stopVaultListeners();
    state.isLocalMode = false;
    sessionStorage.removeItem(LOCAL_MODE_KEY);
    state.vaultItems = [];
    state.ownerStore = null;
    if (window.google?.accounts?.id) {
      window.google.accounts.id.disableAutoSelect();
    }
    if (state.user) {
      await signOut(auth);
    }
    renderActiveScreen();
  });

  // Vault banner & copy link
  document.getElementById("store-sharing-banner").addEventListener("click", (e) => {
    if (e.target.id === "copy-store-chip" && state.ownerStore) {
      e.stopPropagation();
      copyText(
        formatStoreShareUrl(state.ownerStore.storeSlug),
        `Copied share link for "${state.ownerStore.storeName}"`
      );
      return;
    }
    openStoreSettingsModal();
  });

  // Vault search + auto-suggestions
  const vaultSearchInput = document.getElementById("vault-search-input");
  const vaultSuggestionsEl = document.getElementById("vault-search-suggestions");
  const vaultSearchController = setupItemSearchAutocomplete({
    inputEl: vaultSearchInput,
    dropdownEl: vaultSuggestionsEl,
    getItems: () => state.vaultItems,
    onQueryChange: (val) => {
      state.vaultSearch = val;
      renderVaultScreen();
    },
    onOpenItem: (item) => openDetailModal(item, false),
  });
  document.getElementById("vault-clear-search").addEventListener("click", () => {
    state.vaultSearch = "";
    vaultSearchInput.value = "";
    renderVaultScreen();
    vaultSearchInput.focus();
    vaultSearchController.refresh();
  });

  // Add FAB
  document.getElementById("add-item-fab").addEventListener("click", () => openEditorModal(null));

  // Image inputs + drag & drop
  const handleImagePicked = async (file) => {
    if (!file) return;
    try {
      const processed = await compressImageForVault(file);
      state.pendingImageLocalUrl = processed.localDataUrl;
      state.pendingImageBase64 = processed.imageBase64;
      state.removeExistingImage = false;
      updateEditorImagePreview();
    } catch (err) {
      const errEl = document.getElementById("editor-error");
      errEl.textContent = err.message || "Could not process image.";
      errEl.classList.remove("hidden");
    }
  };
  document.getElementById("editor-file-input").addEventListener("change", (e) => {
    handleImagePicked(e.target.files?.[0]);
  });
  document.getElementById("editor-camera-input").addEventListener("change", (e) => {
    handleImagePicked(e.target.files?.[0]);
  });
  document.getElementById("editor-remove-image").addEventListener("click", () => {
    state.pendingImageLocalUrl = "";
    state.pendingImageBase64 = "";
    state.removeExistingImage = true;
    updateEditorImagePreview();
  });

  const dropzone = document.getElementById("editor-image-dropzone");
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("drag-over");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("drag-over");
    handleImagePicked(e.dataTransfer?.files?.[0]);
  });

  // Save item form
  document.getElementById("item-editor-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = document.getElementById("editor-item-code").value;
    const label = document.getElementById("editor-item-label").value;
    const category = document.getElementById("editor-item-category").value;
    const notes = document.getElementById("editor-item-notes").value;
    const errEl = document.getElementById("editor-error");
    const saveBtn = document.getElementById("editor-save-btn");

    if (!code.trim()) {
      errEl.textContent = "Please enter an item code.";
      errEl.classList.remove("hidden");
      return;
    }
    errEl.classList.add("hidden");
    saveBtn.disabled = true;
    try {
      await saveVaultItem({ itemCode: code, label, category, notes });
    } catch (err) {
      errEl.textContent = err.message || "Could not save item.";
      errEl.classList.remove("hidden");
    } finally {
      saveBtn.disabled = false;
    }
  });

  // Detail modal buttons
  document.getElementById("detail-copy-code-btn").addEventListener("click", () => {
    if (state.detailItem) {
      copyText(state.detailItem.itemCode, `Copied ${state.detailItem.itemCode}`);
    }
  });
  document.getElementById("detail-edit-btn").addEventListener("click", () => {
    if (state.detailItem) openEditorModal(state.detailItem);
  });
  document.getElementById("detail-delete-btn").addEventListener("click", async () => {
    if (!state.detailItem) return;
    try {
      await deleteVaultItem(state.detailItem);
    } catch (err) {
      showToast(err.message || "Could not delete item.");
    }
  });

  // Store settings modal
  const settingsNameInput = document.getElementById("settings-store-name");
  settingsNameInput.addEventListener("input", () => {
    const slug = normalizeStoreSlug(settingsNameInput.value);
    document.getElementById("settings-slug-preview").textContent = `Lookup slug: ${slug || "—"}`;
  });
  document.getElementById("settings-copy-link-btn").addEventListener("click", () => {
    if (state.ownerStore) {
      copyText(formatStoreShareUrl(state.ownerStore.storeSlug), "Share link copied");
    }
  });
  document.getElementById("store-settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = document.getElementById("settings-error");
    const btn = document.getElementById("settings-save-btn");
    errEl.classList.add("hidden");
    btn.disabled = true;
    try {
      const profile = await claimOrUpdateStore(settingsNameInput.value);
      closeAllModals();
      showToast(`Store "${profile.storeName}" published!`);
    } catch (err) {
      errEl.textContent = err.message || "Could not save store name.";
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false;
    }
  });
  document.getElementById("settings-unpublish-btn").addEventListener("click", async () => {
    if (!state.ownerStore) return;
    const btn = document.getElementById("settings-unpublish-btn");
    btn.disabled = true;
    try {
      await deleteStoreBySlug(state.ownerStore.storeSlug);
      closeAllModals();
      showToast("Public store sharing turned off.");
    } catch (err) {
      const errEl = document.getElementById("settings-error");
      errEl.textContent = err.message || "Could not stop sharing.";
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false;
    }
  });

  // Browse other store modal (while logged in / local) + recent store auto-suggestions
  const lookupBrowseStore = async (rawStoreName) => {
    const input = document.getElementById("browse-store-input");
    const errEl = document.getElementById("browse-store-error");
    const btn = document.getElementById("browse-store-submit");
    const targetName = typeof rawStoreName === "string" ? rawStoreName : input.value;
    errEl.classList.add("hidden");
    btn.disabled = true;
    try {
      const profile = await findPublicStore(targetName);
      if (!profile) {
        errEl.textContent = `No store found for "${targetName.trim()}". Check the store name and try again.`;
        errEl.classList.remove("hidden");
      } else {
        closeAllModals();
        openPublicStore(profile);
      }
    } catch (err) {
      errEl.textContent = err.message || "Could not look up store.";
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false;
    }
  };

  document.getElementById("browse-store-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    document.getElementById("browse-store-suggestions").classList.add("hidden");
    await lookupBrowseStore();
  });

  setupStoreAutocomplete({
    inputEl: document.getElementById("browse-store-input"),
    dropdownEl: document.getElementById("browse-store-suggestions"),
    onSelectStore: async (storeName) => {
      document.getElementById("browse-store-input").value = storeName;
      await lookupBrowseStore(storeName);
    },
  });

  // Public Store Viewer controls
  document.getElementById("store-back-btn").addEventListener("click", closePublicStore);
  document.getElementById("store-view-toggle").addEventListener("click", () => {
    state.storeGrid = !state.storeGrid;
    renderStoreViewer();
  });
  document.getElementById("store-copy-link-btn").addEventListener("click", () => {
    if (state.viewingStore) {
      copyText(formatStoreShareUrl(state.viewingStore.storeSlug), "Store link copied");
    }
  });
  const storeSearchInput = document.getElementById("store-search-input");
  const storeSuggestionsEl = document.getElementById("store-search-suggestions");
  const storeSearchController = setupItemSearchAutocomplete({
    inputEl: storeSearchInput,
    dropdownEl: storeSuggestionsEl,
    getItems: () => state.storeItems,
    onQueryChange: (val) => {
      state.storeSearch = val;
      renderStoreViewer();
    },
    onOpenItem: (item) => openDetailModal(item, true),
  });
  document.getElementById("store-clear-search").addEventListener("click", () => {
    state.storeSearch = "";
    storeSearchInput.value = "";
    renderStoreViewer();
    storeSearchInput.focus();
    storeSearchController.refresh();
  });

  // Modal close handlers
  modalBackdrop.addEventListener("click", closeAllModals);
  document.querySelectorAll(".modal-close-btn").forEach((btn) => {
    btn.addEventListener("click", closeAllModals);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllModals();
  });
}

function setupItemSearchAutocomplete({ inputEl, dropdownEl, getItems, onQueryChange, onOpenItem }) {
  let isOpen = false;
  let activeIndex = -1;
  let currentMatches = [];
  const containerEl = inputEl.closest(".search-field-container") || dropdownEl.parentElement;

  const hide = () => {
    isOpen = false;
    activeIndex = -1;
    dropdownEl.classList.add("hidden");
  };

  const highlightActive = () => {
    const rows = dropdownEl.querySelectorAll(".suggestion-item");
    rows.forEach((row, idx) => {
      row.classList.toggle("active", idx === activeIndex);
      row.setAttribute("aria-selected", idx === activeIndex ? "true" : "false");
    });
    if (activeIndex >= 0 && rows[activeIndex]) {
      rows[activeIndex].scrollIntoView({ block: "nearest" });
    }
  };

  const render = () => {
    const q = inputEl.value;
    if (!isOpen || !q.trim()) {
      currentMatches = [];
      dropdownEl.classList.add("hidden");
      dropdownEl.replaceChildren();
      return;
    }
    currentMatches = rankItemSuggestions(q, getItems());
    if (currentMatches.length === 0) {
      dropdownEl.classList.add("hidden");
      dropdownEl.replaceChildren();
      return;
    }

    dropdownEl.replaceChildren();
    const header = document.createElement("div");
    header.className = "suggestions-header";
    header.textContent = "Matching items";
    dropdownEl.appendChild(header);

    currentMatches.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = `suggestion-item${idx === activeIndex ? " active" : ""}`;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", idx === activeIndex ? "true" : "false");

      const src = toDisplaySrc(item.localImageDataUrl, item.imageBase64);
      if (src) {
        const img = document.createElement("img");
        img.className = "suggestion-thumb";
        img.src = src;
        img.alt = item.itemCode;
        row.appendChild(img);
      } else {
        const thumbEmpty = document.createElement("div");
        thumbEmpty.className = "suggestion-thumb-empty";
        thumbEmpty.textContent = "IMG";
        row.appendChild(thumbEmpty);
      }

      const body = document.createElement("div");
      body.className = "suggestion-body";
      const codeEl = document.createElement("div");
      codeEl.className = "suggestion-code";
      codeEl.textContent = item.itemCode;
      const metaEl = document.createElement("div");
      metaEl.className = "suggestion-meta";
      metaEl.textContent = item.label ? `${item.label} · ${item.category}` : item.category;
      body.appendChild(codeEl);
      body.appendChild(metaEl);
      row.appendChild(body);

      const fillBtn = document.createElement("button");
      fillBtn.type = "button";
      fillBtn.className = "suggestion-fill-btn";
      fillBtn.textContent = "Filter";
      fillBtn.title = "Fill search query without opening";
      fillBtn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        inputEl.value = item.itemCode;
        hide();
        onQueryChange(item.itemCode);
      });
      row.appendChild(fillBtn);

      row.addEventListener("mousedown", (e) => {
        if (e.target === fillBtn) return;
        e.preventDefault();
        inputEl.value = item.itemCode;
        hide();
        onQueryChange(item.itemCode);
        onOpenItem(item);
      });

      dropdownEl.appendChild(row);
    });

    dropdownEl.classList.remove("hidden");
  };

  inputEl.addEventListener("focus", () => {
    isOpen = true;
    activeIndex = -1;
    render();
  });

  inputEl.addEventListener("input", () => {
    isOpen = true;
    activeIndex = -1;
    onQueryChange(inputEl.value);
    render();
  });

  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      if (!isOpen) {
        isOpen = true;
        render();
      }
      if (currentMatches.length > 0) {
        e.preventDefault();
        activeIndex = (activeIndex + 1) % currentMatches.length;
        highlightActive();
      }
    } else if (e.key === "ArrowUp") {
      if (isOpen && currentMatches.length > 0) {
        e.preventDefault();
        activeIndex = activeIndex <= 0 ? currentMatches.length - 1 : activeIndex - 1;
        highlightActive();
      }
    } else if (e.key === "Enter") {
      if (isOpen && activeIndex >= 0 && currentMatches[activeIndex]) {
        e.preventDefault();
        const chosen = currentMatches[activeIndex];
        inputEl.value = chosen.itemCode;
        hide();
        onQueryChange(chosen.itemCode);
        onOpenItem(chosen);
      } else {
        hide();
      }
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      hide();
    }
  });

  document.addEventListener("click", (e) => {
    if (containerEl && !containerEl.contains(e.target)) {
      hide();
    }
  });

  return {
    refresh: () => {
      isOpen = true;
      activeIndex = -1;
      render();
    },
    hide,
  };
}

function setupStoreAutocomplete({ inputEl, dropdownEl, onSelectStore }) {
  let isOpen = false;
  let activeIndex = -1;
  let currentMatches = [];
  const containerEl = inputEl.closest(".search-field-container") || dropdownEl.parentElement;

  const hide = () => {
    isOpen = false;
    activeIndex = -1;
    dropdownEl.classList.add("hidden");
  };

  const highlightActive = () => {
    const rows = dropdownEl.querySelectorAll(".suggestion-item");
    rows.forEach((row, idx) => {
      row.classList.toggle("active", idx === activeIndex);
      row.setAttribute("aria-selected", idx === activeIndex ? "true" : "false");
    });
  };

  const render = () => {
    if (!isOpen) {
      dropdownEl.classList.add("hidden");
      return;
    }
    const q = inputEl.value.trim().toLowerCase();
    currentMatches = getRecentStores()
      .filter((name) => (!q || name.toLowerCase().includes(q)) && name.toLowerCase() !== q)
      .slice(0, 5);

    if (currentMatches.length === 0) {
      dropdownEl.classList.add("hidden");
      dropdownEl.replaceChildren();
      return;
    }

    dropdownEl.replaceChildren();
    const header = document.createElement("div");
    header.className = "suggestions-header";
    header.textContent = "Recent stores";
    dropdownEl.appendChild(header);

    currentMatches.forEach((storeName, idx) => {
      const row = document.createElement("div");
      row.className = `suggestion-item${idx === activeIndex ? " active" : ""}`;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", idx === activeIndex ? "true" : "false");
      row.innerHTML = `<svg viewBox="0 0 24 24" class="store-suggestion-icon" aria-hidden="true"><path fill="currentColor" d="M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z"/></svg>`;
      const nameSpan = document.createElement("span");
      nameSpan.className = "store-suggestion-name";
      nameSpan.textContent = storeName;
      row.appendChild(nameSpan);

      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        hide();
        onSelectStore(storeName);
      });

      dropdownEl.appendChild(row);
    });

    dropdownEl.classList.remove("hidden");
  };

  inputEl.addEventListener("focus", () => {
    isOpen = true;
    activeIndex = -1;
    render();
  });

  inputEl.addEventListener("input", () => {
    isOpen = true;
    activeIndex = -1;
    render();
  });

  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      if (!isOpen) {
        isOpen = true;
        render();
      }
      if (currentMatches.length > 0) {
        e.preventDefault();
        activeIndex = (activeIndex + 1) % currentMatches.length;
        highlightActive();
      }
    } else if (e.key === "ArrowUp") {
      if (isOpen && currentMatches.length > 0) {
        e.preventDefault();
        activeIndex = activeIndex <= 0 ? currentMatches.length - 1 : activeIndex - 1;
        highlightActive();
      }
    } else if (e.key === "Enter" && isOpen && activeIndex >= 0 && currentMatches[activeIndex]) {
      e.preventDefault();
      const chosen = currentMatches[activeIndex];
      hide();
      onSelectStore(chosen);
    } else if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      hide();
    }
  });

  document.addEventListener("click", (e) => {
    if (containerEl && !containerEl.contains(e.target)) {
      hide();
    }
  });
}

// -------------------- Startup --------------------

initTheme();
bindEvents();

onAuthStateChanged(auth, (user) => {
  state.user = user;
  if (user) {
    state.isLocalMode = false;
    startCloudVaultSession(user);
  } else if (state.isLocalMode) {
    startLocalVaultSession();
  } else {
    stopVaultListeners();
    renderActiveScreen();
  }
});

// Auto-open store if ?store=<slug> query param is present
const params = new URLSearchParams(window.location.search);
const initialStore = params.get("store");
if (initialStore && initialStore.trim().length >= 2) {
  findPublicStore(initialStore)
    .then((profile) => {
      if (profile) {
        openPublicStore(profile);
      } else {
        showToast(`No store found for "${initialStore}".`);
      }
    })
    .catch(() => {});
}
