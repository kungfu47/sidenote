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
  const stored = await chrome.storage.local.get(["scriptUrl", "fontSize", "isLightTheme", "lastActiveTab"]);

  if (stored.fontSize) currentFontSize = stored.fontSize;
  applyFontSize();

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
    const res = await fetch(url);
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
  if (!scriptUrl || isTyping || isSyncing || draggedTabId || document.hidden) return;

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
        return (
          (t.title && t.title.toLowerCase().includes(queryLower)) ||
          (t.content && t.content.toLowerCase().includes(queryLower))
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
    tabEl.draggable = !queryLower; // Tạm tắt kéo thả khi đang lọc tìm kiếm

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
  if (activeTabId && tabsData[activeTabId]) {
    noteEditor.innerHTML = (activeTabId && tabsData[activeTabId]) ? (tabsData[activeTabId].content || "") : "";
  } else {
    noteEditor.value = "";
  }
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

  // Tự cuộn thanh tab tới tab mới tạo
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
// Lấy HTML sạch (loại bỏ các thẻ mark tìm kiếm trước khi lưu lên Drive)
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
  noteEditor.normalize(); // Gộp các text node lại cho sạch
}

// Highlight văn bản trong contenteditable bằng TreeWalker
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

  // Highlight khi bôi đen (>= 2 ký tự) giống Sublime Text
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !noteEditor.contains(sel.anchorNode)) {
    clearHighlights();
    return;
  }

  const selectedText = sel.toString();
  if (selectedText.trim().length < 2 || selectedText.includes("\n")) {
    clearHighlights();
    return;
  }

  // Chỉ tô màu khi có từ 2 lần xuất hiện trở lên trong text
  const plainText = noteEditor.innerText || "";
  const regex = new RegExp(escapeRegExp(selectedText), "g");
  const matches = plainText.match(regex);
  if (!matches || matches.length < 2) {
    clearHighlights();
    return;
  }

  // Lưu vùng chọn hiện tại tạm thời không làm mất bôi đen khi không cần thiết
  highlightTextInEditor(selectedText, false);
}
// --- HIGHLIGHT THÔNG MINH ---
function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function clearHighlights() {
  highlightBackdrop.innerHTML = "";
}

function updateHighlights() {
  const text = noteEditor.value;
  if (!text) {
    clearHighlights();
    if (searchQuery.trim()) searchCount.textContent = "0";
    return;
  }

  const trimmedSearch = searchQuery.trim();
  if (trimmedSearch.length > 0) {
    const regex = new RegExp(escapeRegExp(trimmedSearch), "gi");
    const matches = text.match(regex);
    searchCount.textContent = matches ? `${matches.length}` : "0";

    if (!matches) {
      clearHighlights();
      return;
    }
    renderMarks(text, regex);
    return;
  }

  const start = noteEditor.selectionStart;
  const end = noteEditor.selectionEnd;
  if (start === end) {
    clearHighlights();
    return;
  }

  const selectedText = text.substring(start, end);
  if (selectedText.trim().length < 2 || selectedText.includes("\n")) {
    clearHighlights();
    return;
  }

  const regex = new RegExp(escapeRegExp(selectedText), "g");
  const matches = text.match(regex);
  if (!matches || matches.length < 2) {
    clearHighlights();
    return;
  }

  renderMarks(text, regex);
}

function renderMarks(text, regex) {
  let resultHtml = "";
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    resultHtml += escapeHtml(text.slice(lastIndex, match.index));
    resultHtml += `<mark>${escapeHtml(match[0])}</mark>`;
    lastIndex = match.index + match[0].length;
  }
  resultHtml += escapeHtml(text.slice(lastIndex));

  if (text.endsWith("\n")) {
    resultHtml += " ";
  }

  highlightBackdrop.innerHTML = resultHtml;
  syncScroll();
}

function syncScroll() {
  highlightBackdrop.scrollTop = noteEditor.scrollTop;
  highlightBackdrop.scrollLeft = noteEditor.scrollLeft;
}

noteEditor.addEventListener("select", updateHighlights);
noteEditor.addEventListener("mouseup", updateHighlights);
noteEditor.addEventListener("keyup", updateHighlights);
noteEditor.addEventListener("scroll", syncScroll);

// --- TỰ ĐỘNG LƯU ---
noteEditor.addEventListener("input", () => {
  updateHighlights();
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

// --- PHÍM TẮT (ESC, CTRL + S, CTRL + F) ---
document.addEventListener("keydown", async (e) => {
  if (e.key === "Escape") {
    hideContextMenu();
    if (!confirmModal.classList.contains("hidden")) {
      closeConfirmModal(false);
    }
  }

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    e.stopPropagation();

    if (!appScreen.classList.contains("hidden") && activeTabId && tabsData[activeTabId]) {
      clearTimeout(saveTimeout);
      tabsData[activeTabId].content = getCleanEditorHtml();
      tabsData[activeTabId].updatedAt = Date.now();
      await saveNotesToDrive();
      setStatus("Đã tự động lưu", false);
    }
  }

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    if (!appScreen.classList.contains("hidden")) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  }
  // --- ĐỊNH DẠNG CHỮ (CTRL+B, I, U, T) ---
if ((e.ctrlKey || e.metaKey) && !appScreen.classList.contains("hidden")) {
  const key = e.key.toLowerCase();
  const isFocusedEditor = document.activeElement === noteEditor;

  if (isFocusedEditor && ["b", "i", "u", "k"].includes(key)) {
    e.preventDefault();
    e.stopPropagation();

    const cmdMap = {
      b: "bold",
      i: "italic",
      u: "underline",
      k: "strikeThrough"
    };

    document.execCommand(cmdMap[key], false, null);

    // Kích hoạt tự động lưu sau khi đổi định dạng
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
}
});
