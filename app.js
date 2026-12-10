// --- STATE ỨNG DỤNG ---
let scriptUrl = "";
let tabsData = {}; // { tabId: { title, content, updatedAt } }
let activeTabId = null;
let currentFontSize = 14;
let isLightTheme = false;
let searchQuery = "";
let saveTimeout = null;
let syncInterval = null;
let isTyping = false;
let isSyncing = false;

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
const highlightBackdrop = document.getElementById("highlight-backdrop");
const syncStatus = document.getElementById("sync-status");

const themeToggleBtn = document.getElementById("theme-toggle-btn");
const fontDecBtn = document.getElementById("font-dec-btn");
const fontIncBtn = document.getElementById("font-inc-btn");
const fontSizeLabel = document.getElementById("font-size-label");
const logoutBtn = document.getElementById("logout-btn");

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

// --- VÀO MÀN HÌNH CHÍNH & KHỞI ĐỘNG ĐỒNG BỘ 2 CHIỀU ---
async function showApp(preferredTabId = null) {
  loginScreen.classList.add("hidden");
  appScreen.classList.remove("hidden");
  await loadNotesFromDrive(preferredTabId);
  startAutoSync();
}

// Tự động kéo dữ liệu mới mỗi 3 giây + kéo ngay khi vừa click chuột quay lại tab/cửa sổ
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

// Tải ngầm từ Drive và trộn thông minh với dữ liệu hiện tại
async function pullUpdatesInBackground() {
  // Tạm hoãn kéo nếu người dùng đang gõ hoặc đang gửi dữ liệu lên
  if (!scriptUrl || isTyping || isSyncing || document.hidden) return;

  try {
    const res = await fetch(`${scriptUrl}?t=${Date.now()}`); // Tránh cache trình duyệt
    if (!res.ok) return;
    const remoteData = await res.json();

    if (!remoteData || typeof remoteData !== "object" || Object.keys(remoteData).length === 0) return;

    let hasChanges = false;
    let activeTabUpdated = false;

    // 1. Kiểm tra tab mới hoặc tab được cập nhật mới hơn từ trình duyệt khác
    for (const id of Object.keys(remoteData)) {
      const remoteTab = remoteData[id];
      const localTab = tabsData[id];

      if (!localTab) {
        tabsData[id] = remoteTab;
        hasChanges = true;
      } else if ((remoteTab.updatedAt || 0) > (localTab.updatedAt || 0)) {
        tabsData[id] = remoteTab;
        hasChanges = true;
        if (id === activeTabId) {
          activeTabUpdated = true;
        }
      }
    }

    // 2. Kiểm tra tab bị xóa ở trình duyệt khác
    for (const id of Object.keys(tabsData)) {
      if (!remoteData[id]) {
        delete tabsData[id];
        hasChanges = true;
      }
    }

    if (hasChanges) {
      const keys = Object.keys(tabsData);
      if (keys.length === 0) return;

      if (!tabsData[activeTabId]) {
        activeTabId = keys[0];
        activeTabUpdated = true;
      }

      renderTabs();

      if (activeTabUpdated) {
        // Giữ nguyên vị trí con trỏ và vị trí cuộn khi cập nhật nội dung mới
        const cursorPos = noteEditor.selectionStart;
        const scrollTop = noteEditor.scrollTop;

        noteEditor.value = tabsData[activeTabId].content || "";
        noteEditor.selectionStart = noteEditor.selectionEnd = Math.min(cursorPos, noteEditor.value.length);
        noteEditor.scrollTop = scrollTop;
        updateHighlights();
      }

      setStatus("Đã cập nhật từ Drive", false);
    }
  } catch (err) {
    // Bỏ qua lỗi mạng thoáng qua khi chạy ngầm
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
          updatedAt: Date.now()
        }
      };
      await saveNotesToDrive();
    }

    const keys = Object.keys(tabsData);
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

// --- QUẢN LÝ TAB & TÌM KIẾM ---
function renderTabs() {
  tabsContainer.innerHTML = "";
  const allIds = Object.keys(tabsData);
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

    const titleSpan = document.createElement("span");
    titleSpan.className = "tab-title";
    titleSpan.textContent = tab.title || "Không tiêu đề";
    titleSpan.title = "Double-click để đổi tên tab";

    titleSpan.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      const newName = prompt("Nhập tên tab mới:", tab.title);
      if (newName && newName.trim()) {
        tabsData[id].title = newName.trim();
        tabsData[id].updatedAt = Date.now();
        renderTabs();
        saveNotesToDrive();
      }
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
    noteEditor.value = tabsData[activeTabId].content || "";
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

  const newId = "tab_" + Date.now();
  const tabNumber = Object.keys(tabsData).length + 1;
  tabsData[newId] = {
    title: `Ghi chú ${tabNumber}`,
    content: "",
    updatedAt: Date.now()
  };

  activeTabId = newId;
  chrome.storage.local.set({ lastActiveTab: activeTabId });
  renderTabs();
  loadActiveTabContent();
  noteEditor.focus();
  await saveNotesToDrive();
});

async function handleDeleteTab(tabId) {
  const keys = Object.keys(tabsData);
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
  if (activeTabId === tabId) {
    const remainingKeys = Object.keys(tabsData);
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
  tabsData[activeTabId].content = noteEditor.value;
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
  highlightBackdrop.style.fontSize = `${currentFontSize}px`;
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

// --- CHẶN CTRL + S & CTRL + F MẶC ĐỊNH CỦA TRÌNH DUYỆT ---
document.addEventListener("keydown", async (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    e.stopPropagation();

    if (!appScreen.classList.contains("hidden") && activeTabId && tabsData[activeTabId]) {
      clearTimeout(saveTimeout);
      tabsData[activeTabId].content = noteEditor.value;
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
});