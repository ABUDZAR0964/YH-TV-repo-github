"use strict";

const elements = {
  authScreen: document.getElementById("authScreen"),
  appShell: document.getElementById("appShell"),
  loginForm: document.getElementById("loginForm"),
  usernameInput: document.getElementById("usernameInput"),
  passwordInput: document.getElementById("passwordInput"),
  loginBtn: document.getElementById("loginBtn"),
  loginMessage: document.getElementById("loginMessage"),
  logoutBtn: document.getElementById("logoutBtn"),
  adminBtn: document.getElementById("adminBtn"),
  usernameLabel: document.getElementById("usernameLabel"),
  userRole: document.getElementById("userRole"),
  premiumLabel: document.getElementById("premiumLabel"),
  video: document.getElementById("videoPlayer"),
  playerShade: document.getElementById("playerShade"),
  currentChannel: document.getElementById("currentChannel"),
  statusText: document.getElementById("statusText"),
  serverList: document.getElementById("serverList"),
  reloadBtn: document.getElementById("reloadBtn"),
  muteBtn: document.getElementById("muteBtn"),
  pipBtn: document.getElementById("pipBtn"),
  fullscreenBtn: document.getElementById("fullscreenBtn"),
  totalChannels: document.getElementById("totalChannels"),
  favoriteCount: document.getElementById("favoriteCount"),
  activeServerText: document.getElementById("activeServerText"),
  premiumStatLabel: document.getElementById("premiumStatLabel"),
  searchInput: document.getElementById("searchInput"),
  addStreamBtn: document.getElementById("addStreamBtn"),
  channelCount: document.getElementById("channelCount"),
  filterTabs: document.getElementById("filterTabs"),
  channelList: document.getElementById("channelList"),
  emptyState: document.getElementById("emptyState"),
  premiumNotice: document.getElementById("premiumNotice"),
  streamModal: document.getElementById("streamModal"),
  addStreamForm: document.getElementById("addStreamForm"),
  streamNameInput: document.getElementById("streamNameInput"),
  streamCategoryInput: document.getElementById("streamCategoryInput"),
  streamUrlInput: document.getElementById("streamUrlInput"),
  adminModal: document.getElementById("adminModal"),
  createUserForm: document.getElementById("createUserForm"),
  newUsernameInput: document.getElementById("newUsernameInput"),
  newPasswordInput: document.getElementById("newPasswordInput"),
  newRoleInput: document.getElementById("newRoleInput"),
  newPremiumUntilInput: document.getElementById("newPremiumUntilInput"),
  userTable: document.getElementById("userTable"),
  toast: document.getElementById("toast")
};

const state = {
  user: null,
  csrfToken: null,
  channels: [],
  favorites: new Set(),
  activeChannel: null,
  activeServerIndex: 0,
  activeFilter: "Semua",
  hls: null,
  failedServers: new Set(),
  fallbackTimer: null,
  toastTimer: null
};

bindEvents();
boot();

function bindEvents() {
  elements.loginForm.addEventListener("submit", handleLogin);
  elements.logoutBtn.addEventListener("click", handleLogout);
  elements.searchInput.addEventListener("input", renderChannels);
  elements.reloadBtn.addEventListener("click", reloadActiveChannel);
  elements.muteBtn.addEventListener("click", toggleMute);
  elements.fullscreenBtn.addEventListener("click", toggleFullscreen);
  elements.pipBtn.addEventListener("click", togglePictureInPicture);
  elements.addStreamBtn.addEventListener("click", () => elements.streamModal.showModal());
  elements.addStreamForm.addEventListener("submit", handleAddStream);
  elements.adminBtn.addEventListener("click", openAdminPanel);
  elements.createUserForm.addEventListener("submit", handleCreateUser);
  elements.userTable.addEventListener("click", handleUserTableClick);

  document.querySelectorAll("[data-close-modal]").forEach((button) => {
    button.addEventListener("click", () => {
      const dialog = button.closest("dialog");
      if (dialog) dialog.close();
    });
  });

  elements.video.addEventListener("playing", () => {
    if (state.activeChannel) setStatus("Sedang live", "live");
  });

  elements.video.addEventListener("waiting", () => {
    if (state.activeChannel) setStatus("Buffering...", "warn");
  });

  elements.video.addEventListener("stalled", () => {
    if (state.activeChannel) setStatus("Koneksi tersendat", "warn");
  });

  elements.video.addEventListener("error", () => {
    if (state.activeChannel) scheduleFallback("Video error");
  });

  document.addEventListener("keydown", (event) => {
    const tag = document.activeElement?.tagName?.toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") return;

    if (event.key.toLowerCase() === "f") toggleFullscreen();
    if (event.key.toLowerCase() === "m") toggleMute();
    if (event.key.toLowerCase() === "r") reloadActiveChannel();
  });
}

async function boot() {
  showAuthScreen();

  try {
    const session = await api("/api/me", { skipAuthRedirect: true });
    state.user = session.user;
    state.csrfToken = session.csrfToken;
    showAppShell();
    await loadAppData();
  } catch (error) {
    showAuthScreen();
  }
}

async function handleLogin(event) {
  event.preventDefault();
  setLoginMessage("", "");
  elements.loginBtn.disabled = true;
  elements.loginBtn.textContent = "Memeriksa...";

  try {
    const result = await api("/api/login", {
      method: "POST",
      skipCsrf: true,
      skipAuthRedirect: true,
      body: {
        username: elements.usernameInput.value,
        password: elements.passwordInput.value
      }
    });

    state.user = result.user;
    state.csrfToken = result.csrfToken;
    elements.passwordInput.value = "";
    setLoginMessage("Login berhasil.", "success");
    showAppShell();
    await loadAppData();
  } catch (error) {
    setLoginMessage(error.message || "Login gagal.", "error");
  } finally {
    elements.loginBtn.disabled = false;
    elements.loginBtn.textContent = "Masuk Aman";
  }
}

async function handleLogout() {
  try {
    await api("/api/logout", { method: "POST" });
  } catch (error) {
    console.warn(error);
  }

  destroyPlayer();
  resetStateForLogout();
  showAuthScreen();
  showToast("Logout berhasil.");
}

async function loadAppData() {
  const [channelResult, favoriteResult] = await Promise.all([
    api("/api/channels"),
    api("/api/favorites")
  ]);

  state.channels = channelResult.channels || [];
  state.favorites = new Set(favoriteResult.favorites || []);

  if (state.user && !isAdmin()) {
    state.user.premiumUntil = channelResult.premiumUntil || state.user.premiumUntil || null;
    state.user.canWatch = !channelResult.premiumRequired;
    state.user.premiumActive = !channelResult.premiumRequired;
  }

  if (channelResult.premiumRequired) {
    elements.premiumNotice.classList.remove("hidden");
    elements.premiumNotice.textContent = channelResult.message || "Premium belum aktif. Hubungi admin.";
  } else {
    elements.premiumNotice.classList.add("hidden");
  }

  renderUserInfo();
  renderFilters();
  renderChannels();
  renderStats();
}

function showAuthScreen() {
  elements.authScreen.classList.remove("hidden");
  elements.appShell.classList.add("hidden");
  elements.usernameInput.focus();
}

function showAppShell() {
  elements.authScreen.classList.add("hidden");
  elements.appShell.classList.remove("hidden");
}

function renderUserInfo() {
  elements.usernameLabel.textContent = state.user?.username || "-";
  elements.userRole.textContent = state.user?.role || "User";
  elements.adminBtn.classList.toggle("hidden", !isAdmin());
  elements.addStreamBtn.classList.toggle("hidden", !isAdmin());

  if (isAdmin()) {
    elements.premiumLabel.textContent = "Akses penuh admin";
  } else if (state.user?.premiumActive) {
    elements.premiumLabel.textContent = `Premium sampai ${formatPremiumUntil(state.user.premiumUntil)}`;
  } else {
    elements.premiumLabel.textContent = "Premium belum aktif";
  }
}

function renderFilters() {
  const categories = Array.from(new Set(state.channels.map((channel) => channel.category || "Lainnya"))).sort();
  const filters = Array.from(new Set(["Semua", "Favorit", ...categories, "Custom"]));

  if (!filters.includes(state.activeFilter)) {
    state.activeFilter = "Semua";
  }

  elements.filterTabs.innerHTML = "";

  filters.forEach((filter) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `filter-tab${state.activeFilter === filter ? " active" : ""}`;
    button.textContent = filter;
    button.addEventListener("click", () => {
      state.activeFilter = filter;
      renderFilters();
      renderChannels();
    });
    elements.filterTabs.appendChild(button);
  });
}

function renderChannels() {
  const filtered = getFilteredChannels();

  elements.channelList.innerHTML = "";
  elements.emptyState.style.display = filtered.length ? "none" : "block";
  elements.channelCount.textContent = filtered.length;

  filtered.forEach((channel) => {
    const card = document.createElement("article");
    const isFavorite = state.favorites.has(channel.id);
    const isActive = state.activeChannel?.id === channel.id;
    const canDelete = Boolean(channel.custom && isAdmin());

    card.className = `card${isActive ? " active" : ""}`;
    card.tabIndex = 0;
    card.dataset.id = channel.id;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `Putar ${channel.name}`);

    card.innerHTML = `
      <div class="card-top">
        <div class="avatar">${escapeHtml(getInitials(channel.name))}</div>
        <div class="badges">
          <span class="badge">${escapeHtml(channel.category || "TV")}</span>
          ${channel.custom ? '<span class="badge custom">Custom</span>' : ""}
        </div>
      </div>
      <div class="channel-name">${escapeHtml(channel.name)}</div>
      <div class="channel-meta">${getServerCount(channel)} server tersedia</div>
      <div class="card-actions">
        <button class="card-action favorite${isFavorite ? " active" : ""}" type="button" data-action="favorite" aria-label="Favorit">
          ${isFavorite ? "★ Favorit" : "☆ Favorit"}
        </button>
        ${canDelete ? '<button class="card-action delete" type="button" data-action="delete">Hapus</button>' : ""}
      </div>
    `;

    card.addEventListener("click", (event) => {
      const actionButton = event.target.closest("[data-action]");
      if (actionButton) return;
      playChannel(channel, 0);
    });

    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        playChannel(channel, 0);
      }
    });

    card.querySelector('[data-action="favorite"]').addEventListener("click", () => toggleFavorite(channel.id));

    const deleteButton = card.querySelector('[data-action="delete"]');
    if (deleteButton) {
      deleteButton.addEventListener("click", () => deleteCustomChannel(channel));
    }

    elements.channelList.appendChild(card);
  });
}

function renderStats() {
  elements.totalChannels.textContent = state.channels.length;
  elements.favoriteCount.textContent = state.favorites.size;
  elements.activeServerText.textContent = state.activeChannel ? `Server ${state.activeServerIndex + 1}` : "-";
  elements.premiumStatLabel.textContent = isAdmin()
    ? "Admin"
    : state.user?.premiumActive
      ? formatPremiumUntil(state.user.premiumUntil)
      : "Belum aktif";
}

function getFilteredChannels() {
  const query = elements.searchInput.value.trim().toLowerCase();

  return state.channels.filter((channel) => {
    const text = `${channel.name} ${channel.category || ""}`.toLowerCase();
    const matchesQuery = !query || text.includes(query);
    const matchesFilter =
      state.activeFilter === "Semua" ||
      (state.activeFilter === "Favorit" && state.favorites.has(channel.id)) ||
      (state.activeFilter === "Custom" && channel.custom) ||
      channel.category === state.activeFilter;

    return matchesQuery && matchesFilter;
  });
}

function playChannel(channel, serverIndex = 0, options = {}) {
  if (!state.user?.canWatch) {
    showToast("Premium belum aktif. Hubungi admin untuk mengatur tanggal premium.");
    return;
  }

  if (!channel || !Array.isArray(channel.servers) || channel.servers.length === 0) {
    showToast("Channel tidak punya server.");
    return;
  }

  if (!options.keepFailures || state.activeChannel?.id !== channel.id) {
    state.failedServers = new Set();
    clearFallbackTimer();
  }

  state.activeChannel = channel;
  state.activeServerIndex = serverIndex;

  const url = getServerUrl(channel, serverIndex);
  const label = getServerLabel(channel, serverIndex);

  destroyPlayer({ keepActive: true });
  elements.playerShade.classList.add("hidden");
  elements.currentChannel.textContent = `${channel.name} • ${label}`;
  setStatus("Memuat siaran...", "warn");
  renderServers(channel);
  renderChannels();
  renderStats();

  if (!url) {
    setStatus("URL server tidak valid", "error");
    return;
  }

  if (elements.video.canPlayType("application/vnd.apple.mpegurl")) {
    elements.video.src = url;
    elements.video.addEventListener("loadedmetadata", requestVideoPlay, { once: true });
    return;
  }

  if (!window.Hls || !window.Hls.isSupported()) {
    setStatus("Browser tidak mendukung HLS", "error");
    return;
  }

  state.hls = new window.Hls({
    enableWorker: true,
    lowLatencyMode: true,
    backBufferLength: 60,
    maxBufferLength: 30,
    manifestLoadingTimeOut: 15000,
    levelLoadingTimeOut: 15000,
    fragLoadingTimeOut: 20000
  });

  state.hls.loadSource(url);
  state.hls.attachMedia(elements.video);

  state.hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
    requestVideoPlay();
  });

  state.hls.on(window.Hls.Events.ERROR, (event, data) => {
    if (!data) return;

    if (data.fatal) {
      scheduleFallback(data.details || "HLS error");
    } else if (data.details) {
      setStatus(`Memulihkan: ${data.details}`, "warn");
    }
  });
}

function requestVideoPlay() {
  elements.video.play()
    .then(() => setStatus("Sedang live", "live"))
    .catch(() => setStatus("Klik play untuk mulai", "warn"));
}

function renderServers(channel) {
  elements.serverList.innerHTML = "";

  channel.servers.forEach((server, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `server-btn${index === state.activeServerIndex ? " active" : ""}`;
    button.textContent = getServerLabel(channel, index);
    button.addEventListener("click", () => playChannel(channel, index));
    elements.serverList.appendChild(button);
  });
}

function scheduleFallback(reason) {
  if (state.fallbackTimer) return;

  setStatus(`Server bermasalah: ${reason}`, "warn");

  state.fallbackTimer = window.setTimeout(() => {
    state.fallbackTimer = null;
    fallbackToNextServer(reason);
  }, 900);
}

function fallbackToNextServer(reason) {
  if (!state.activeChannel) return;

  state.failedServers.add(state.activeServerIndex);

  const total = state.activeChannel.servers.length;
  let nextIndex = null;

  for (let offset = 1; offset <= total; offset += 1) {
    const candidate = (state.activeServerIndex + offset) % total;
    if (!state.failedServers.has(candidate)) {
      nextIndex = candidate;
      break;
    }
  }

  if (nextIndex === null) {
    setStatus("Semua server gagal atau diblokir", "error");
    showToast("Semua server channel ini gagal. Coba channel lain atau reload nanti.");
    return;
  }

  setStatus(`Pindah ke server ${nextIndex + 1}...`, "warn");
  playChannel(state.activeChannel, nextIndex, { keepFailures: true });
}

function clearFallbackTimer() {
  if (state.fallbackTimer) {
    window.clearTimeout(state.fallbackTimer);
    state.fallbackTimer = null;
  }
}

function destroyPlayer(options = {}) {
  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }

  elements.video.pause();
  elements.video.removeAttribute("src");
  elements.video.load();

  if (!options.keepActive) {
    state.activeChannel = null;
    state.activeServerIndex = 0;
    state.failedServers = new Set();
    clearFallbackTimer();
    elements.playerShade.classList.remove("hidden");
    elements.currentChannel.textContent = "Belum ada channel";
    elements.serverList.innerHTML = "";
    setStatus("Siap memutar", "");
    renderStats();
  }
}

function reloadActiveChannel() {
  if (!state.activeChannel) {
    showToast("Pilih channel dulu.");
    return;
  }

  playChannel(state.activeChannel, state.activeServerIndex);
}

function toggleMute() {
  elements.video.muted = !elements.video.muted;
  elements.muteBtn.textContent = elements.video.muted ? "Unmute" : "Mute";
}

async function togglePictureInPicture() {
  try {
    if (!document.pictureInPictureEnabled || elements.video.disablePictureInPicture) {
      showToast("Picture-in-Picture tidak didukung browser ini.");
      return;
    }

    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else {
      await elements.video.requestPictureInPicture();
    }
  } catch (error) {
    showToast("PiP gagal dibuka.");
  }
}

function toggleFullscreen() {
  const target = document.querySelector(".player-card");

  if (!document.fullscreenElement) {
    target.requestFullscreen?.();
  } else {
    document.exitFullscreen?.();
  }
}

async function toggleFavorite(channelId) {
  const isFavorite = state.favorites.has(channelId);

  try {
    const result = await api(`/api/favorites/${encodeURIComponent(channelId)}`, {
      method: isFavorite ? "DELETE" : "POST"
    });

    state.favorites = new Set(result.favorites || []);
    renderChannels();
    renderStats();
    showToast(isFavorite ? "Dihapus dari favorit." : "Ditambahkan ke favorit.");
  } catch (error) {
    showToast(error.message);
  }
}

async function deleteCustomChannel(channel) {
  const confirmed = window.confirm(`Hapus channel custom "${channel.name}"?`);
  if (!confirmed) return;

  try {
    await api(`/api/channels/${encodeURIComponent(channel.id)}`, { method: "DELETE" });

    if (state.activeChannel?.id === channel.id) {
      destroyPlayer();
    }

    await loadAppData();
    showToast("Channel custom dihapus.");
  } catch (error) {
    showToast(error.message);
  }
}

async function handleAddStream(event) {
  event.preventDefault();

  if (!isAdmin()) {
    showToast("Hanya admin yang bisa menambahkan stream.");
    return;
  }

  const body = {
    name: elements.streamNameInput.value,
    category: elements.streamCategoryInput.value || "Custom",
    url: elements.streamUrlInput.value
  };

  try {
    await api("/api/channels", {
      method: "POST",
      body
    });

    elements.addStreamForm.reset();
    elements.streamModal.close();
    await loadAppData();
    state.activeFilter = "Custom";
    renderFilters();
    renderChannels();
    showToast("Stream custom tersimpan.");
  } catch (error) {
    showToast(error.message);
  }
}

async function openAdminPanel() {
  if (state.user?.role !== "Admin") return;
  elements.adminModal.showModal();
  await loadUsers();
}

async function loadUsers() {
  try {
    const result = await api("/api/admin/users");
    renderUsers(result.users || []);
  } catch (error) {
    elements.userTable.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
  }
}

function renderUsers(users) {
  if (!users.length) {
    elements.userTable.innerHTML = '<div class="empty-state">Belum ada user.</div>';
    return;
  }

  elements.userTable.innerHTML = "";

  users.forEach((user) => {
    const row = document.createElement("div");
    row.className = "user-row";
    row.innerHTML = `
      <div>
        <span>Username</span>
        <strong>${escapeHtml(user.username)}</strong>
      </div>
      <div>
        <span>Role</span>
        <strong>${escapeHtml(user.role)}</strong>
      </div>
      <div>
        <span>Status</span>
        <strong>${user.disabled ? "Nonaktif" : user.canWatch ? "Bisa nonton" : "Premium mati"}</strong>
      </div>
      <div class="premium-editor">
        <span>Premium Sampai</span>
        ${user.role === "Admin" ? "<strong>Admin penuh</strong>" : `
          <input type="datetime-local" value="${escapeHtml(toDatetimeLocalValue(user.premiumUntil))}" data-premium-input="${escapeHtml(user.id)}" />
          <button class="card-action" type="button" data-action="update-premium" data-id="${escapeHtml(user.id)}">Simpan Premium</button>
        `}
      </div>
      <div>
        ${user.id === state.user.id || user.disabled ? "" : `<button class="card-action delete" type="button" data-action="delete-user" data-id="${escapeHtml(user.id)}">Nonaktifkan</button>`}
      </div>
    `;
    elements.userTable.appendChild(row);
  });
}

async function handleCreateUser(event) {
  event.preventDefault();

  try {
    await api("/api/admin/users", {
      method: "POST",
      body: {
        username: elements.newUsernameInput.value,
        password: elements.newPasswordInput.value,
        role: elements.newRoleInput.value,
        premiumUntil: elements.newPremiumUntilInput.value
      }
    });

    elements.createUserForm.reset();
    await loadUsers();
    showToast("User baru dibuat.");
  } catch (error) {
    showToast(error.message);
  }
}

async function handleUserTableClick(event) {
  const premiumButton = event.target.closest('[data-action="update-premium"]');

  if (premiumButton) {
    const userId = premiumButton.dataset.id;
    const input = elements.userTable.querySelector(`[data-premium-input="${CSS.escape(userId)}"]`);

    try {
      await api(`/api/admin/users/${encodeURIComponent(userId)}/premium`, {
        method: "PATCH",
        body: { premiumUntil: input?.value || "" }
      });
      await loadUsers();
      showToast("Tanggal premium diperbarui.");
    } catch (error) {
      showToast(error.message);
    }
    return;
  }

  const button = event.target.closest('[data-action="delete-user"]');
  if (!button) return;

  const confirmed = window.confirm("Nonaktifkan user ini?");
  if (!confirmed) return;

  try {
    await api(`/api/admin/users/${encodeURIComponent(button.dataset.id)}`, { method: "DELETE" });
    await loadUsers();
    showToast("User dinonaktifkan.");
  } catch (error) {
    showToast(error.message);
  }
}

async function api(path, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const headers = {
    Accept: "application/json",
    ...(options.headers || {})
  };

  const fetchOptions = {
    method,
    headers,
    credentials: "same-origin"
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    fetchOptions.body = JSON.stringify(options.body);
  }

  if (!options.skipCsrf && !["GET", "HEAD", "OPTIONS"].includes(method) && state.csrfToken) {
    headers["x-csrf-token"] = state.csrfToken;
  }

  const response = await fetch(path, fetchOptions);
  const data = await response.json().catch(() => ({}));

  if (response.status === 401 && !options.skipAuthRedirect) {
    resetStateForLogout();
    showAuthScreen();
  }

  if (!response.ok) {
    throw new Error(data.error || "Request gagal.");
  }

  if (data.csrfToken) {
    state.csrfToken = data.csrfToken;
  }

  return data;
}

function resetStateForLogout() {
  state.user = null;
  state.csrfToken = null;
  state.channels = [];
  state.favorites = new Set();
  state.activeFilter = "Semua";
  state.activeChannel = null;
  state.activeServerIndex = 0;
  state.failedServers = new Set();
  elements.channelList.innerHTML = "";
  elements.filterTabs.innerHTML = "";
  elements.channelCount.textContent = "0";
  elements.totalChannels.textContent = "0";
  elements.favoriteCount.textContent = "0";
  elements.activeServerText.textContent = "-";
  elements.premiumStatLabel.textContent = "-";
  elements.premiumNotice.classList.add("hidden");
}

function setStatus(text, type) {
  elements.statusText.textContent = text;
  elements.statusText.className = `status${type ? ` ${type}` : ""}`;
}

function setLoginMessage(text, type) {
  elements.loginMessage.textContent = text;
  elements.loginMessage.className = `form-message${type ? ` ${type}` : ""}`;
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");

  if (state.toastTimer) {
    window.clearTimeout(state.toastTimer);
  }

  state.toastTimer = window.setTimeout(() => {
    elements.toast.classList.remove("show");
  }, 3200);
}

function getServerCount(channel) {
  return Array.isArray(channel.servers) ? channel.servers.length : 0;
}

function getServerUrl(channel, index) {
  const server = channel.servers?.[index];
  if (!server) return "";
  return typeof server === "string" ? server : server.url;
}

function getServerLabel(channel, index) {
  const server = channel.servers?.[index];
  if (!server) return `Server ${index + 1}`;
  return typeof server === "string" ? `Server ${index + 1}` : server.label || `Server ${index + 1}`;
}

function isAdmin() {
  return state.user?.role === "Admin";
}

function formatPremiumUntil(value) {
  if (!value) return "Belum aktif";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Tanggal tidak valid";

  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function toDatetimeLocalValue(value) {
  if (!value) return "";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const offsetMs = date.getTimezoneOffset() * 60 * 1000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function getInitials(name) {
  return String(name || "TV")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
