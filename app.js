// --- STATE ỨNG DỤNG ---
let scriptUrl = "";
let tabsData = {}; // { tabId: { title, content, updatedAt, order } }
let activeTabId = null;
let currentFontSize = 14;
let isLightTheme = false;
let searchQuery = "";
let saveTimeout = null;
let syncInterval = null;
let isTyping = false;
let isSyncing = false;
let customBgColor = "#141414";
let lastLocalMutationAt = 0;

// State cho Context Menu, Confirm Modal, Drag & Drop
let contextTabId = null;
let draggedTabId = null;
let confirmResolve = null;

// --- DOM ELEMENTS ---
const loginScreen = document.getElementById("login-screen");
const appScreen = document.getElementById("app-screen");
const scriptUrlInput = document.getElementById("script-url-input");
const googleLoginBtn = document.getElementById("google-login-btn");
const loginError = document.getElementById("login-error");

const tabsContainer = document.getElementById("tabs-container");
const addTabBtn = document.getElementById("add-tab-btn");
const searchInput = document.getElementById("search-input");
const searchCount = document.getElementById("search-count");
const clearSearchBtn = document.getElementById("clear-search-btn");

const noteEditor = document.getElementById("note-editor");
const syncStatus = document.getElementById("sync-status");

const strikeBtn = document.getElementById("strike-btn");
const boldBtn = document.getElementById("bold-btn");
const italicBtn = document.getElementById("italic-btn");
const bgPickerBtn = document.getElementById("bg-picker-btn");
const bgSwatchPreview = document.getElementById("bg-swatch-preview");
const bgColorPalette = document.getElementById("bg-color-palette");
const themeToggleBtn = document.getElementById("theme-toggle-btn");
const fontDecBtn = document.getElementById("font-dec-btn");
const fontIncBtn = document.getElementById("font-inc-btn");
const fontSizeLabel = document.getElementById("font-size-label");
const logoutBtn = document.getElementById("logout-btn");

// Context Menu & Modal elements
const tabContextMenu = document.getElementById("tab-context-menu");
const ctxRenameBtn = document.getElementById("ctx-rename-btn");
const ctxDeleteBtn = document.getElementById("ctx-delete-btn");

const confirmModal = document.getElementById("confirm-modal");
const confirmMessage = document.getElementById("confirm-message");
const confirmCancelBtn = document.getElementById("confirm-cancel-btn");
const confirmOkBtn = document.getElementById("confirm-ok-btn");

// --- KHỞI ĐỘNG EXTENSION ---
document.addEventListener("DOMContentLoaded", async () => {
  const stored = await chrome.storage.local.get([
    "scriptUrl",
    "fontSize",
    "isLightTheme",
    "customBgColor",
    "lastActiveTab"
  ]);

  if (stored.fontSize) currentFontSize = stored.fontSize;
  applyFontSize();

  if (stored.customBgColor) customBgColor = stored.customBgColor;
  if (stored.isLightTheme) isLightTheme = stored.isLightTheme;
  applyTheme();

  if (stored.scriptUrl) {
    scriptUrl = stored.scriptUrl;
    await showApp(stored.lastActiveTab);
  }
});

// --- CUỘN NGANG THANH TAB BẰNG CON LĂN CHUỘT (MOUSE WHEEL) ---
tabsContainer.addEventListener(
  "wheel",
  (e) => {
    if (tabsContainer.scrollWidth > tabsContainer.clientWidth) {
      if (e.deltaY !== 0) {
        e.preventDefault();
        tabsContainer.scrollLeft += e.deltaY;
      }
    }
  },
  { passive: false }
);

// --- HTML CONFIRM MODAL ---
function showConfirmModal(message) {
  return new Promise((resolve) => {
    confirmResolve = resolve;
    confirmMessage.textContent = message;
    confirmModal.classList.remove("hidden");
    confirmOkBtn.focus();
  });
}

function closeConfirmModal(result) {
  confirmModal.classList.add("hidden");
  if (confirmResolve) {
    confirmResolve(result);
    confirmResolve = null;
  }
}

confirmCancelBtn.addEventListener("click", () => closeConfirmModal(false));
confirmOkBtn.addEventListener("click", () => closeConfirmModal(true));
confirmModal.addEventListener("click", (e) => {
  if (e.target === confirmModal) closeConfirmModal(false);
});

// --- MENU CHUỘT PHẢI CHO TAB ---
function hideContextMenu() {
  tabContextMenu.classList.add("hidden");
  contextTabId = null;
}

document.addEventListener("click", () => hideContextMenu());
document.addEventListener("contextmenu", (e) => {
  if (!e.target.closest(".tab-item")) {
    hideContextMenu();
  }
});

ctxRenameBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const id = contextTabId;
  hideContextMenu();
  if (id) renameTab(id);
});

ctxDeleteBtn.addEventListener("click", async (e) => {
  e.stopPropagation();
  const id = contextTabId;
  hideContextMenu();
  if (id) await handleDeleteTab(id);
});

function renameTab(id) {
  const tab = tabsData[id];
  if (!tab) return;
  const newName = prompt("Nhập tên tab mới:", tab.title);
  if (newName && newName.trim()) {
    tabsData[id].title = newName.trim();
    tabsData[id].updatedAt = Date.now();
    renderTabs();
    saveNotesToDrive();
  }
}

// --- KẾT NỐI APPS SCRIPT ---
googleLoginBtn.addEventListener("click", handleConnect);
scriptUrlInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleConnect();
});

async function handleConnect() {
  const url = scriptUrlInput.value.trim();
  loginError.textContent = "";

  if (!url.startsWith("https://script.google.com/macros/s/")) {
    loginError.textContent = "Link không hợp lệ (phải bắt đầu bằng https://script.google.com/macros/s/...).";
    return;
  }

  googleLoginBtn.disabled = true;
  googleLoginBtn.querySelector("span").textContent = "ĐANG KIỂM TRA KẾT NỐI...";

  try {
    const res = await fetch(`${url}?t=${Date.now()}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    await res.json();

    scriptUrl = url;
    await chrome.storage.local.set({ scriptUrl: url });
    scriptUrlInput.value = "";
    await showApp();
  } catch (err) {
    console.error("Apps Script Error:", err);
    loginError.textContent = "Không kết nối được. Kiểm tra quyền truy cập 'Anyone' khi Deploy Apps Script.";
  } finally {
    googleLoginBtn.disabled = false;
    googleLoginBtn.querySelector("span").textContent = "KẾT NỐI GOOGLE DRIVE";
  }
}

// --- ĐĂNG XUẤT / ĐỔI LINK ---
logoutBtn.addEventListener("click", async () => {
  stopAutoSync();
  await chrome.storage.local.remove(["scriptUrl", "lastActiveTab"]);
  scriptUrl = "";
  tabsData = {};
  activeTabId = null;
  searchQuery = "";
  searchInput.value = "";
  clearHighlights();

  appScreen.classList.add("hidden");
  loginScreen.classList.remove("hidden");
});

// --- VÀO MÀN HÌNH CHÍNH & ĐỒNG BỘ 2 CHIỀU ---
async function showApp(preferredTabId = null) {
  loginScreen.classList.add("hidden");
  appScreen.classList.remove("hidden");
  await loadNotesFromDrive(preferredTabId);
  startAutoSync();
}

function startAutoSync() {
  stopAutoSync();
  syncInterval = setInterval(() => {
    pullUpdatesInBackground();
  }, 3000);
}

function stopAutoSync() {
  if (syncInterval) {
    clearInterval(syncInterval);
    syncInterval = null;
  }
}

window.addEventListener("focus", () => {
  if (scriptUrl && !appScreen.classList.contains("hidden")) {
    pullUpdatesInBackground();
  }
});

// Sắp xếp danh sách tab theo thuộc tính order
function getSortedTabIds() {
  return Object.keys(tabsData).sort((a, b) => {
    const orderA = typeof tabsData[a].order === "number" ? tabsData[a].order : Number.MAX_SAFE_INTEGER;
    const orderB = typeof tabsData[b].order === "number" ? tabsData[b].order : Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return a.localeCompare(b);
  });
}

function normalizeTabOrders(sortedIds) {
  const now = Date.now();
  sortedIds.forEach((id, idx) => {
    if (tabsData[id]) {
      tabsData[id].order = idx;
      tabsData[id].updatedAt = now;
    }
  });
}

async function pullUpdatesInBackground() {
  if (
    !scriptUrl ||
    isTyping ||
    isSyncing ||
    draggedTabId ||
    document.hidden ||
    Date.now() - lastLocalMutationAt < 4000
  ) {
    return;
  }

  try {
    const res = await fetch(`${scriptUrl}?t=${Date.now()}`);
    if (!res.ok) return;
    const remoteData = await res.json();

    if (!remoteData || typeof remoteData !== "object" || Object.keys(remoteData).length === 0) return;

    let hasChanges = false;
    let activeTabUpdated = false;

    for (const id of Object.keys(remoteData)) {
      const remoteTab = remoteData[id];
      const localTab = tabsData[id];

      if (!localTab) {
        tabsData[id] = remoteTab;
        hasChanges = true;
      } else if ((remoteTab.updatedAt || 0) > (localTab.updatedAt || 0)) {
        const contentChanged = remoteTab.content !== localTab.content;
        tabsData[id] = remoteTab;
        hasChanges = true;
        if (id === activeTabId && contentChanged) {
          activeTabUpdated = true;
        }
      }
    }

    for (const id of Object.keys(tabsData)) {
      if (!remoteData[id]) {
        delete tabsData[id];
        hasChanges = true;
      }
    }

    if (hasChanges) {
      const keys = getSortedTabIds();
      if (keys.length === 0) return;

      if (!tabsData[activeTabId]) {
        activeTabId = keys[0];
        activeTabUpdated = true;
      }

      renderTabs();

      if (activeTabUpdated) {
        const scrollTop = noteEditor.scrollTop;
        noteEditor.innerHTML = tabsData[activeTabId].content || "";
        noteEditor.scrollTop = scrollTop;
        updateHighlights();
      }

      setStatus("Đã cập nhật từ Drive", false);
    }
  } catch (err) {
    // Bỏ qua lỗi mạng thoáng qua khi đồng bộ ngầm
  }
}

async function loadNotesFromDrive(preferredTabId = null) {
  setStatus("Đang tải từ Drive...", true);
  try {
    const res = await fetch(`${scriptUrl}?t=${Date.now()}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const parsed = await res.json();

    if (parsed && typeof parsed === "object" && Object.keys(parsed).length > 0) {
      tabsData = parsed;
    } else {
      const defaultId = "tab_" + Date.now();
      tabsData = {
        [defaultId]: {
          title: "Ghi chú 1",
          content: "",
          updatedAt: Date.now(),
          order: 0
        }
      };
      await saveNotesToDrive();
    }

    const keys = getSortedTabIds();
    activeTabId = (preferredTabId && tabsData[preferredTabId]) ? preferredTabId : keys[0];

    renderTabs();
    loadActiveTabContent();
    setStatus("Đã đồng bộ Drive", false);
  } catch (err) {
    console.error("Load Error:", err);
    setStatus("Lỗi tải từ Drive!", true);
  }
}

async function saveNotesToDrive() {
  if (!scriptUrl) return;
  lastLocalMutationAt = Date.now();
  isSyncing = true;
  setStatus("Đang lưu lên Drive...", true);
  try {
    const res = await fetch(scriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(tabsData)
    });
    const data = await res.json();
    if (data.status === "ok") {
      lastLocalMutationAt = Date.now();
      setStatus("Đã tự động lưu", false);
    } else {
      throw new Error(data.message || "Lỗi server");
    }
  } catch (err) {
    console.error("Save Error:", err);
    setStatus("Lỗi lưu lên Drive!", true);
  } finally {
    isSyncing = false;
    isTyping = false;
  }
}

// --- QUẢN LÝ TAB, KÉO THẢ & TÌM KIẾM ---
function renderTabs() {
  tabsContainer.innerHTML = "";
  const allIds = getSortedTabIds();
  const queryLower = searchQuery.trim().toLowerCase();

  const filteredIds = queryLower
    ? allIds.filter((id) => {
        const t = tabsData[id];
        const plainContent = (t.content || "").replace(/<[^>]*>/g, " ").toLowerCase();
        return (
          (t.title && t.title.toLowerCase().includes(queryLower)) ||
          plainContent.includes(queryLower)
        );
      })
    : allIds;

  if (queryLower && filteredIds.length > 0 && !filteredIds.includes(activeTabId)) {
    activeTabId = filteredIds[0];
    loadActiveTabContent();
  }

  filteredIds.forEach((id) => {
    const tab = tabsData[id];
    const tabEl = document.createElement("div");
    tabEl.className = `tab-item ${id === activeTabId ? "active" : ""} ${queryLower ? "search-match" : ""}`;
    tabEl.dataset.id = id;
    tabEl.draggable = !queryLower;

    // --- KÉO THẢ ĐỔI VỊ TRÍ TAB (DRAG & DROP) ---
    tabEl.addEventListener("dragstart", (e) => {
      draggedTabId = id;
      tabEl.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", id);
    });

    tabEl.addEventListener("dragend", () => {
      draggedTabId = null;
      tabEl.classList.remove("dragging");
      document.querySelectorAll(".drag-over-left, .drag-over-right").forEach((el) => {
        el.classList.remove("drag-over-left", "drag-over-right");
      });
    });

    tabEl.addEventListener("dragover", (e) => {
      if (!draggedTabId || draggedTabId === id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";

      const rect = tabEl.getBoundingClientRect();
      const midX = rect.left + rect.width / 2;
      tabEl.classList.remove("drag-over-left", "drag-over-right");
      if (e.clientX < midX) {
        tabEl.classList.add("drag-over-left");
      } else {
        tabEl.classList.add("drag-over-right");
      }
    });

    tabEl.addEventListener("dragleave", () => {
      tabEl.classList.remove("drag-over-left", "drag-over-right");
    });

    tabEl.addEventListener("drop", async (e) => {
      e.preventDefault();
      tabEl.classList.remove("drag-over-left", "drag-over-right");
      if (!draggedTabId || draggedTabId === id) return;

      const sorted = getSortedTabIds();
      const fromIndex = sorted.indexOf(draggedTabId);
      const toIndex = sorted.indexOf(id);
      if (fromIndex === -1 || toIndex === -1) return;

      const rect = tabEl.getBoundingClientRect();
      const insertAfter = e.clientX >= rect.left + rect.width / 2;

      sorted.splice(fromIndex, 1);
      let newIndex = sorted.indexOf(id);
      if (insertAfter) newIndex += 1;
      sorted.splice(newIndex, 0, draggedTabId);

      normalizeTabOrders(sorted);
      draggedTabId = null;
      renderTabs();
      await saveNotesToDrive();
    });

    // --- CHUỘT PHẢI MỞ CONTEXT MENU ---
    tabEl.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      contextTabId = id;

      tabContextMenu.classList.remove("hidden");
      const menuW = tabContextMenu.offsetWidth || 165;
      const menuH = tabContextMenu.offsetHeight || 70;
      const maxX = window.innerWidth - menuW - 4;
      const maxY = window.innerHeight - menuH - 4;

      tabContextMenu.style.left = `${Math.min(e.clientX, Math.max(4, maxX))}px`;
      tabContextMenu.style.top = `${Math.min(e.clientY, Math.max(4, maxY))}px`;
    });

    const titleSpan = document.createElement("span");
    titleSpan.className = "tab-title";
    titleSpan.textContent = tab.title || "Không tiêu đề";
    titleSpan.title = "Double-click hoặc chuột phải để đổi tên • Kéo để đổi vị trí";

    titleSpan.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      renameTab(id);
    });

    const closeBtn = document.createElement("button");
    closeBtn.className = "tab-close";
    closeBtn.innerHTML = "&times;";
    closeBtn.title = "Xóa tab";

    closeBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await handleDeleteTab(id);
    });

    tabEl.addEventListener("click", () => {
      switchTab(id);
    });

    tabEl.appendChild(titleSpan);
    tabEl.appendChild(closeBtn);
    tabsContainer.appendChild(tabEl);
  });
}

function switchTab(tabId) {
  if (activeTabId === tabId) return;
  activeTabId = tabId;
  chrome.storage.local.set({ lastActiveTab: activeTabId });
  renderTabs();
  loadActiveTabContent();
}

function loadActiveTabContent() {
  noteEditor.innerHTML = (activeTabId && tabsData[activeTabId]) ? (tabsData[activeTabId].content || "") : "";
  updateHighlights();
}

addTabBtn.addEventListener("click", async () => {
  if (searchQuery) {
    searchQuery = "";
    searchInput.value = "";
    clearSearchBtn.classList.add("hidden");
    searchCount.textContent = "";
  }

  const sorted = getSortedTabIds();
  const newId = "tab_" + Date.now();
  const tabNumber = sorted.length + 1;
  tabsData[newId] = {
    title: `Ghi chú ${tabNumber}`,
    content: "",
    updatedAt: Date.now(),
    order: sorted.length
  };

  activeTabId = newId;
  chrome.storage.local.set({ lastActiveTab: activeTabId });
  renderTabs();
  loadActiveTabContent();

  tabsContainer.scrollLeft = tabsContainer.scrollWidth;
  noteEditor.focus();
  await saveNotesToDrive();
});

async function handleDeleteTab(tabId) {
  const tab = tabsData[tabId];
  if (!tab) return;

  const keys = getSortedTabIds();
  const msg =
    keys.length <= 1
      ? `Xóa toàn bộ nội dung trong "${tab.title || "Ghi chú 1"}"?`
      : `Bạn có chắc chắn muốn xóa tab "${tab.title || "Không tiêu đề"}" không?`;

  const confirmed = await showConfirmModal(msg);
  if (!confirmed) return;

  if (keys.length <= 1) {
    tabsData[tabId].content = "";
    tabsData[tabId].title = "Ghi chú 1";
    tabsData[tabId].updatedAt = Date.now();
    renderTabs();
    loadActiveTabContent();
    await saveNotesToDrive();
    return;
  }

  delete tabsData[tabId];
  const remainingKeys = getSortedTabIds();
  normalizeTabOrders(remainingKeys);

  if (activeTabId === tabId) {
    activeTabId = remainingKeys[remainingKeys.length - 1];
    chrome.storage.local.set({ lastActiveTab: activeTabId });
  }

  renderTabs();
  loadActiveTabContent();
  await saveNotesToDrive();
}

// --- XỬ LÝ Ô TÌM KIẾM ---
searchInput.addEventListener("input", () => {
  searchQuery = searchInput.value;
  if (searchQuery.trim().length > 0) {
    clearSearchBtn.classList.remove("hidden");
  } else {
    clearSearchBtn.classList.add("hidden");
    searchCount.textContent = "";
  }
  renderTabs();
  updateHighlights();
});

clearSearchBtn.addEventListener("click", () => {
  searchQuery = "";
  searchInput.value = "";
  searchCount.textContent = "";
  clearSearchBtn.classList.add("hidden");
  renderTabs();
  updateHighlights();
  noteEditor.focus();
});

// --- RICH TEXT & HIGHLIGHT ---
function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getCleanEditorHtml() {
  const clone = noteEditor.cloneNode(true);
  clone.querySelectorAll("mark.search-hl").forEach((m) => {
    const parent = m.parentNode;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    parent.removeChild(m);
  });
  return clone.innerHTML;
}

function clearHighlights() {
  const marks = noteEditor.querySelectorAll("mark.search-hl");
  if (!marks.length) return;
  marks.forEach((m) => {
    const parent = m.parentNode;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    parent.removeChild(m);
  });
  noteEditor.normalize();
}

function highlightTextInEditor(keyword, caseInsensitive = true) {
  clearHighlights();
  if (!keyword) return 0;

  const flags = caseInsensitive ? "gi" : "g";
  const regex = new RegExp(escapeRegExp(keyword), flags);
  let count = 0;

  const walker = document.createTreeWalker(noteEditor, NodeFilter.SHOW_TEXT, null, false);
  const textNodes = [];
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeValue && node.nodeValue.trim().length > 0) {
      textNodes.push(node);
    }
  }

  textNodes.forEach((textNode) => {
    const val = textNode.nodeValue;
    if (!regex.test(val)) return;
    regex.lastIndex = 0;

    const frag = document.createDocumentFragment();
    let lastIndex = 0;
    let match;

    while ((match = regex.exec(val)) !== null) {
      count++;
      if (match.index > lastIndex) {
        frag.appendChild(document.createTextNode(val.slice(lastIndex, match.index)));
      }
      const mark = document.createElement("mark");
      mark.className = "search-hl";
      mark.textContent = match[0];
      frag.appendChild(mark);
      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < val.length) {
      frag.appendChild(document.createTextNode(val.slice(lastIndex)));
    }
    textNode.parentNode.replaceChild(frag, textNode);
  });

  return count;
}

function updateHighlights() {
  const trimmedSearch = searchQuery.trim();
  if (trimmedSearch.length > 0) {
    const count = highlightTextInEditor(trimmedSearch, true);
    searchCount.textContent = `${count}`;
    return;
  }

  // Không còn tự động highlight khi bôi đen -> xóa mark cũ (nếu có) để giữ nguyên vùng chọn
  clearHighlights();
}

// --- TỰ ĐỘNG LƯU ---
noteEditor.addEventListener("input", () => {
  if (!activeTabId || !tabsData[activeTabId]) return;

  isTyping = true;
  tabsData[activeTabId].content = getCleanEditorHtml();
  tabsData[activeTabId].updatedAt = Date.now();
  setStatus("Đang nhập...", true);

  clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    saveNotesToDrive();
  }, 600);
});

// --- ĐỊNH DẠNG CHỮ (DÙNG CHUNG CHO NÚT BẤM & PHÍM TẮT) ---
function applyTextFormat(command) {
  noteEditor.focus();
  document.execCommand(command, false, null);

  if (activeTabId && tabsData[activeTabId]) {
    isTyping = true;
    tabsData[activeTabId].content = getCleanEditorHtml();
    tabsData[activeTabId].updatedAt = Date.now();
    setStatus("Đang nhập...", true);

    clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
      saveNotesToDrive();
    }, 600);
  }
}

// Dùng mousedown + preventDefault() để không làm mất vùng chữ đang bôi đen
if (strikeBtn) {
  strikeBtn.addEventListener("mousedown", (e) => {
    e.preventDefault();
    applyTextFormat("strikeThrough");
  });
}
if (boldBtn) {
  boldBtn.addEventListener("mousedown", (e) => {
    e.preventDefault();
    applyTextFormat("bold");
  });
}

if (italicBtn) {
  italicBtn.addEventListener("mousedown", (e) => {
    e.preventDefault();
    applyTextFormat("italic");
  });
}

// --- CHUYỂN ĐỔI GIAO DIỆN SÁNG / TỐI ---
function applyTheme() {
  if (isLightTheme) {
    document.body.classList.add("light-theme");
    themeToggleBtn.textContent = "Sáng";
  } else {
    document.body.classList.remove("light-theme");
    themeToggleBtn.textContent = "Tối";
  }
  chrome.storage.local.set({ isLightTheme });
  applyCustomBgColor();
}

function applyCustomBgColor(color) {
  if (color) customBgColor = color;
  if (bgSwatchPreview) bgSwatchPreview.style.backgroundColor = customBgColor;

  if (!isLightTheme) {
    document.documentElement.style.setProperty("--bg-main", customBgColor);
  } else {
    document.documentElement.style.removeProperty("--bg-main");
  }

  document.querySelectorAll(".bg-swatch").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.color === customBgColor);
  });

  chrome.storage.local.set({ customBgColor });
}

if (bgPickerBtn && bgColorPalette) {
  bgPickerBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    bgColorPalette.classList.toggle("hidden");
  });

  bgColorPalette.querySelectorAll(".bg-swatch").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const chosen = btn.dataset.color;
      isLightTheme = false; // Tự động chuyển về Dark mode khi chọn màu nền tối
      applyTheme();
      applyCustomBgColor(chosen);
      bgColorPalette.classList.add("hidden");
    });
  });

  document.addEventListener("click", () => {
    bgColorPalette.classList.add("hidden");
  });
}

themeToggleBtn.addEventListener("click", () => {
  isLightTheme = !isLightTheme;
  applyTheme();
});

// --- TĂNG / GIẢM CỠ CHỮ ---
function applyFontSize() {
  noteEditor.style.fontSize = `${currentFontSize}px`;
  fontSizeLabel.textContent = `${currentFontSize}px`;
  chrome.storage.local.set({ fontSize: currentFontSize });
}

fontIncBtn.addEventListener("click", () => {
  if (currentFontSize < 32) {
    currentFontSize += 2;
    applyFontSize();
  }
});

fontDecBtn.addEventListener("click", () => {
  if (currentFontSize > 10) {
    currentFontSize -= 2;
    applyFontSize();
  }
});

function setStatus(text, isBusy) {
  syncStatus.textContent = text;
  if (isBusy) {
    syncStatus.classList.add("saving");
  } else {
    syncStatus.classList.remove("saving");
  }
}

// --- PHÍM TẮT (ESC, CTRL + S, CTRL + F, CTRL + SHIFT + X, CTRL + B/I/U) ---
document.addEventListener("keydown", async (e) => {
  if (e.key === "Escape") {
    hideContextMenu();
    if (!confirmModal.classList.contains("hidden")) {
      closeConfirmModal(false);
    }
  }

  if ((e.ctrlKey || e.metaKey) && !appScreen.classList.contains("hidden")) {
    const key = e.key.toLowerCase();

    // Ctrl + S: Force lưu ngay lập tức
    if (key === "s") {
      e.preventDefault();
      e.stopPropagation();

      if (activeTabId && tabsData[activeTabId]) {
        clearTimeout(saveTimeout);
        tabsData[activeTabId].content = getCleanEditorHtml();
        tabsData[activeTabId].updatedAt = Date.now();
        await saveNotesToDrive();
        setStatus("Đã tự động lưu", false);
      }
      return;
    }

    // Ctrl + F: Focus ô tìm kiếm
    if (key === "f") {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }

    // Ctrl + Shift + X: Gạch ngang chữ (thay cho Ctrl+T bị Chrome chặn)
    if (document.activeElement === noteEditor && e.shiftKey && key === "x") {
      e.preventDefault();
      e.stopPropagation();
      applyTextFormat("strikeThrough");
      return;
    }

    // Ctrl + B / I / U: Định dạng chữ
    if (document.activeElement === noteEditor && ["b", "i", "u"].includes(key)) {
      e.preventDefault();
      e.stopPropagation();

      const cmdMap = {
        b: "bold",
        i: "italic",
        u: "underline"
      };

      applyTextFormat(cmdMap[key]);
    }
  }
});
// --- MÁY TÍNH NHANH (QUICK CALCULATOR) ---
const calcInput = document.getElementById("calc-input");
const calcResult = document.getElementById("calc-result");
const calcClearBtn = document.getElementById("calc-clear-btn");

function clearCalc() {
  if (!calcInput || !calcResult) return;
  calcInput.value = "";
  calcResult.textContent = "0";
}

function sanitizeCalcInput(raw) {
  // 1. Chỉ giữ lại số 0-9, dấu chấm, dấu phẩy và 4 phép toán + - * /
  let cleaned = raw.replace(/[^0-9.,+\-*/]/g, "");

  // 2. Nếu nhập 2 dấu phép toán sát nhau -> xóa dấu cũ, giữ dấu MỚI NHẤT vừa nhập (vd: 5-+ -> 5+, 1+* -> 1*)
  cleaned = cleaned.replace(/[+\-*/]+([+\-*/])/g, "$1");

  return cleaned;
}

function evaluateCalcExpression(rawExpr) {
  if (!rawExpr) return "0";

  // Loại bỏ dấu phép toán còn dư ở cuối khi đang nhập dở (vd: "1+1+" -> "1+1")
  let expr = rawExpr.replace(/[+\-*/.,]+$/, "");
  if (!expr) return "0";

  const hasComma = expr.includes(",");
  const hasDot = expr.includes(".");
  // Nếu chỉ có dấu phẩy mà không có dấu chấm -> kết quả sẽ hiển thị bằng dấu phẩy
  const useCommaAsDecimal = hasComma && !hasDot;

  if (hasComma && hasDot) {
    // Có cả 2: "," là phân tách hàng nghìn (xóa bỏ), "." là phần thập phân
    expr = expr.replace(/,/g, "");
  } else if (useCommaAsDecimal) {
    // Chỉ có ",": đổi tạm thành "." để tính toán
    expr = expr.replace(/,/g, ".");
  }

  // Nếu đầu chuỗi là "+" hoặc "*" hoặc "/" thì bỏ qua để tránh lỗi
  if (/^[*/+]/.test(expr)) {
    expr = expr.replace(/^[*/+]+/, "");
  }
  if (!expr) return "0";

  try {
    // Tách thành mảng token số & toán tử để tính đúng thứ tự nhân/chia trước, cộng/trừ sau
    const tokens = expr.match(/-?\d*\.?\d+|[+\-*/]/g);
    if (!tokens || tokens.length === 0) return "0";

    // Xử lý dấu trừ dính vào số sau một số khác (vd: "5-2" -> ["5", "-", "2"])
    const normalized = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (
        t.startsWith("-") &&
        t.length > 1 &&
        i > 0 &&
        !/^[+\-*/]$/.test(tokens[i - 1])
      ) {
        normalized.push("-");
        normalized.push(t.slice(1));
      } else {
        normalized.push(t);
      }
    }

    // Bước 1: Nhân (*) và Chia (/)
    let pass1 = [];
    for (let i = 0; i < normalized.length; i++) {
      const t = normalized[i];
      if ((t === "*" || t === "/") && pass1.length > 0 && i + 1 < normalized.length) {
        const left = parseFloat(pass1.pop());
        const right = parseFloat(normalized[++i]);
        if (isNaN(left) || isNaN(right)) continue;
        if (t === "/" && right === 0) return "Lỗi chia 0";
        pass1.push(t === "*" ? left * right : left / right);
      } else {
        pass1.push(t);
      }
    }

    // Bước 2: Cộng (+) và Trừ (-)
    let result = parseFloat(pass1[0]);
    if (isNaN(result)) return "0";

    for (let i = 1; i < pass1.length; i += 2) {
      const op = pass1[i];
      const next = parseFloat(pass1[i + 1]);
      if (isNaN(next)) break;
      if (op === "+") result += next;
      else if (op === "-") result -= next;
    }

    if (!isFinite(result)) return "Lỗi";

    // Làm tròn khử sai số dấu phẩy động của JS (vd: 0.1+0.2 = 0.30000000000000004 -> 0.3)
    const rounded = Math.round(result * 1e10) / 1e10;
    let formatted = "";

    if (hasComma && hasDot) {
      // Nếu input có cả 2 -> định dạng phân tách hàng nghìn bằng "," và lẻ bằng "."
      const parts = rounded.toString().split(".");
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      formatted = parts.join(".");
    } else if (useCommaAsDecimal) {
      // Trả kết quả theo đúng input dùng dấu phẩy
      formatted = rounded.toString().replace(".", ",");
    } else {
      formatted = rounded.toString();
    }

    return formatted;
  } catch (err) {
    return "0";
  }
}

if (calcInput && calcResult && calcClearBtn) {
  calcInput.addEventListener("input", () => {
    const start = calcInput.selectionStart;
    const oldVal = calcInput.value;
    const newVal = sanitizeCalcInput(oldVal);

    if (newVal !== oldVal) {
      calcInput.value = newVal;
      const diff = oldVal.length - newVal.length;
      const nextPos = Math.max(0, start - diff);
      calcInput.setSelectionRange(nextPos, nextPos);
    }

    calcResult.textContent = evaluateCalcExpression(newVal);
  });

  calcClearBtn.addEventListener("click", () => {
    clearCalc();
    calcInput.focus();
  });

  // Bấm Esc ngay trong ô máy tính để xóa nhanh
  calcInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      clearCalc();
    }
  });
}
