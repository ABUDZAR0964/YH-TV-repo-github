"use strict";

require("dotenv").config();

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcryptjs");
const compression = require("compression");

const app = express();

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || "development";
const IS_PRODUCTION = NODE_ENV === "production";
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, "hm-tv-db.json");
const SEED_CHANNEL_FILE = path.join(DATA_DIR, "channels.seed.json");
const COOKIE_NAME = process.env.COOKIE_NAME || "hm_tv_session";
const COOKIE_SECRET = process.env.COOKIE_SECRET || (IS_PRODUCTION ? "" : "dev-only-change-this-cookie-secret-64-chars-minimum");
const COOKIE_SECURE = String(process.env.COOKIE_SECURE || "").toLowerCase() === "true" || IS_PRODUCTION;
const SESSION_TTL_HOURS = Number(process.env.SESSION_TTL_HOURS || 12);
const SESSION_TTL_MS = SESSION_TTL_HOURS * 60 * 60 * 1000;
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12);
const ALLOWED_ORIGINS = (process.env.APP_ORIGIN || `http://localhost:${PORT},http://127.0.0.1:${PORT}`)
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

if (IS_PRODUCTION && COOKIE_SECRET.length < 32) {
  throw new Error("COOKIE_SECRET wajib minimal 32 karakter saat production.");
}

ensureDataFile();

const cspDirectives = {
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "object-src": ["'none'"],
  "frame-ancestors": ["'none'"],
  "form-action": ["'self'"],
  "script-src": ["'self'"],
  "style-src": ["'self'"],
  "img-src": ["'self'", "data:", "https:", "blob:"],
  "font-src": ["'self'", "data:"],
  "connect-src": ["'self'", "https:"],
  "media-src": ["'self'", "https:", "blob:"],
  "worker-src": ["'self'", "blob:"]
};

if (IS_PRODUCTION) {
  cspDirectives["upgrade-insecure-requests"] = [];
}

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(helmet({
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    useDefaults: true,
    directives: cspDirectives
  },
  referrerPolicy: { policy: "no-referrer" }
}));

app.use(compression());
app.use(express.json({ limit: "120kb" }));
app.use(cookieParser(COOKIE_SECRET));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Terlalu banyak request. Coba lagi sebentar." }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Terlalu banyak percobaan login. Coba lagi nanti." }
});

app.use("/api", apiLimiter);
app.use("/api", requireAllowedOriginForWrites);

app.use("/vendor/hls.js", express.static(path.join(__dirname, "node_modules", "hls.js", "dist"), {
  index: false,
  maxAge: IS_PRODUCTION ? "7d" : 0
}));

app.use(express.static(path.join(__dirname, "public"), {
  index: false,
  maxAge: IS_PRODUCTION ? "1h" : 0
}));

app.get("/api/health", (req, res) => {
  res.json({ ok: true, app: "HM TV Secure", environment: NODE_ENV });
});

app.post("/api/login", authLimiter, asyncHandler(async (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const password = String(req.body?.password || "");

  if (!username || !password) {
    return res.status(400).json({ error: "Username dan password wajib diisi." });
  }

  const db = loadDb();
  cleanupExpiredSessions(db);

  if (!Array.isArray(db.users) || db.users.length === 0) {
    saveDb(db);
    return res.status(403).json({
      error: "Admin belum dibuat. Jalankan: npm run create-admin"
    });
  }

  const user = db.users.find((item) => item.usernameLower === username.toLowerCase());
  const fakeHash = "$2a$12$Zk9s9ukX1zT7bGU.FZzQNOqR2dWkdkaXfoV.RyrDLDI1bF8pZ5f0W";
  const hashToCheck = user?.passwordHash || fakeHash;
  const isPasswordValid = await bcrypt.compare(password, hashToCheck);

  if (!user || user.disabled) {
    await delay(280);
    saveDb(db);
    return res.status(401).json({ error: "Login gagal." });
  }

  const now = Date.now();
  if (user.lockUntil && new Date(user.lockUntil).getTime() > now) {
    saveDb(db);
    return res.status(423).json({ error: "Akun terkunci sementara karena terlalu banyak percobaan gagal." });
  }

  if (!isPasswordValid) {
    user.failedLoginCount = Number(user.failedLoginCount || 0) + 1;

    if (user.failedLoginCount >= 5) {
      user.lockUntil = new Date(now + 15 * 60 * 1000).toISOString();
      user.failedLoginCount = 0;
    }

    saveDb(db);
    await delay(280);
    return res.status(401).json({ error: "Login gagal." });
  }

  user.failedLoginCount = 0;
  user.lockUntil = null;
  user.lastLoginAt = new Date().toISOString();

  const session = createSession(db, user.id, req);
  saveDb(db);
  setSessionCookie(res, session.rawToken);

  res.json({
    user: safeUser(user),
    csrfToken: session.record.csrfToken
  });
}));

app.get("/api/me", requireAuth, (req, res) => {
  res.json({
    user: safeUser(req.user),
    csrfToken: req.sessionRecord.csrfToken
  });
});

app.post("/api/logout", requireAuth, requireCsrf, (req, res) => {
  delete req.db.sessions[req.sessionHash];
  saveDb(req.db);
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get("/api/channels", requireAuth, (req, res) => {
  if (!canWatch(req.user)) {
    return res.json({
      channels: [],
      premiumRequired: true,
      premiumUntil: req.user.premiumUntil || null,
      message: "Premium belum aktif atau sudah habis. Hubungi admin untuk mengatur tanggal dan jam premium."
    });
  }

  res.json({
    channels: getVisibleChannels(req.db, req.user),
    premiumRequired: false,
    premiumUntil: req.user.premiumUntil || null
  });
});

app.post("/api/channels", requireAuth, requireCsrf, requireAdmin, (req, res) => {
  const name = cleanText(req.body?.name, 60);
  const category = cleanText(req.body?.category, 32) || "Custom";
  const url = cleanText(req.body?.url, 2048);

  if (!name || name.length < 2) {
    return res.status(400).json({ error: "Nama channel minimal 2 karakter." });
  }

  if (!isAllowedStreamUrl(url)) {
    return res.status(400).json({ error: "URL stream harus HTTPS dan mengarah ke file .m3u8." });
  }

  const channel = {
    id: `custom_${crypto.randomUUID()}`,
    name,
    key: name.toUpperCase(),
    category,
    ownerId: req.user.id,
    custom: true,
    createdAt: new Date().toISOString(),
    servers: [
      { label: "Custom 1", url }
    ]
  };

  req.db.customChannels.push(channel);
  saveDb(req.db);

  res.status(201).json({ channel });
});

app.delete("/api/channels/:id", requireAuth, requireCsrf, requireAdmin, (req, res) => {
  const channelId = String(req.params.id || "");
  const index = req.db.customChannels.findIndex((channel) => channel.id === channelId);

  if (index === -1) {
    return res.status(404).json({ error: "Channel custom tidak ditemukan." });
  }

  req.db.customChannels.splice(index, 1);

  Object.keys(req.db.favorites || {}).forEach((userId) => {
    req.db.favorites[userId] = (req.db.favorites[userId] || []).filter((id) => id !== channelId);
  });

  saveDb(req.db);
  res.json({ ok: true });
});

app.get("/api/favorites", requireAuth, (req, res) => {
  res.json({ favorites: req.db.favorites[req.user.id] || [] });
});

app.post("/api/favorites/:id", requireAuth, requireCsrf, (req, res) => {
  const channelId = String(req.params.id || "");
  const exists = getVisibleChannels(req.db, req.user).some((channel) => channel.id === channelId);

  if (!exists) {
    return res.status(404).json({ error: "Channel tidak ditemukan." });
  }

  if (!Array.isArray(req.db.favorites[req.user.id])) {
    req.db.favorites[req.user.id] = [];
  }

  if (!req.db.favorites[req.user.id].includes(channelId)) {
    req.db.favorites[req.user.id].push(channelId);
  }

  saveDb(req.db);
  res.json({ favorites: req.db.favorites[req.user.id] });
});

app.delete("/api/favorites/:id", requireAuth, requireCsrf, (req, res) => {
  const channelId = String(req.params.id || "");
  req.db.favorites[req.user.id] = (req.db.favorites[req.user.id] || []).filter((id) => id !== channelId);
  saveDb(req.db);
  res.json({ favorites: req.db.favorites[req.user.id] });
});

app.get("/api/admin/users", requireAuth, requireAdmin, (req, res) => {
  res.json({ users: req.db.users.map(safeUserForAdmin) });
});

app.post("/api/admin/users", requireAuth, requireCsrf, requireAdmin, asyncHandler(async (req, res) => {
  const username = normalizeUsername(req.body?.username);
  const password = String(req.body?.password || "");
  const role = String(req.body?.role || "User") === "Admin" ? "Admin" : "User";
  let premiumUntil = null;

  try {
    premiumUntil = normalizePremiumUntil(req.body?.premiumUntil);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const usernameError = validateUsername(username);
  if (usernameError) {
    return res.status(400).json({ error: usernameError });
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    return res.status(400).json({ error: passwordError });
  }

  const exists = req.db.users.some((user) => user.usernameLower === username.toLowerCase());
  if (exists) {
    return res.status(409).json({ error: "Username sudah dipakai." });
  }

  const user = {
    id: crypto.randomUUID(),
    username,
    usernameLower: username.toLowerCase(),
    passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
    role,
    disabled: false,
    failedLoginCount: 0,
    lockUntil: null,
    premiumUntil: role === "Admin" ? null : premiumUntil,
    createdAt: new Date().toISOString(),
    lastLoginAt: null
  };

  req.db.users.push(user);
  req.db.favorites[user.id] = [];
  saveDb(req.db);

  res.status(201).json({ user: safeUserForAdmin(user) });
}));

app.patch("/api/admin/users/:id/premium", requireAuth, requireCsrf, requireAdmin, (req, res) => {
  const userId = String(req.params.id || "");
  const target = req.db.users.find((user) => user.id === userId);

  if (!target) {
    return res.status(404).json({ error: "User tidak ditemukan." });
  }

  let premiumUntil = null;
  try {
    premiumUntil = normalizePremiumUntil(req.body?.premiumUntil);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  target.premiumUntil = target.role === "Admin" ? null : premiumUntil;
  target.updatedAt = new Date().toISOString();

  Object.keys(req.db.sessions || {}).forEach((hash) => {
    if (req.db.sessions[hash].userId === userId) {
      req.db.sessions[hash].premiumChangedAt = new Date().toISOString();
    }
  });

  saveDb(req.db);
  res.json({ user: safeUserForAdmin(target) });
});

app.delete("/api/admin/users/:id", requireAuth, requireCsrf, requireAdmin, (req, res) => {
  const userId = String(req.params.id || "");

  if (userId === req.user.id) {
    return res.status(400).json({ error: "Admin yang sedang login tidak bisa menghapus akunnya sendiri." });
  }

  const target = req.db.users.find((user) => user.id === userId);
  if (!target) {
    return res.status(404).json({ error: "User tidak ditemukan." });
  }

  const adminCount = req.db.users.filter((user) => user.role === "Admin" && !user.disabled).length;
  if (target.role === "Admin" && adminCount <= 1) {
    return res.status(400).json({ error: "Tidak boleh menghapus admin terakhir." });
  }

  target.disabled = true;
  target.disabledAt = new Date().toISOString();

  Object.keys(req.db.sessions || {}).forEach((hash) => {
    if (req.db.sessions[hash].userId === userId) {
      delete req.db.sessions[hash];
    }
  });

  saveDb(req.db);
  res.json({ ok: true });
});

app.use("/api", (req, res) => {
  res.status(404).json({ error: "Endpoint tidak ditemukan." });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: "Server bermasalah. Cek log server." });
});

app.listen(PORT, () => {
  console.log(`HM TV Secure berjalan di http://localhost:${PORT}`);
  if (!IS_PRODUCTION) {
    console.log("Mode development. Untuk production, aktifkan HTTPS dan COOKIE_SECURE=true.");
  }
});

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function requireAllowedOriginForWrites(req, res, next) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    return next();
  }

  const origin = req.get("origin");
  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    return res.status(403).json({ error: "Origin tidak diizinkan." });
  }

  return next();
}

function requireAuth(req, res, next) {
  const token = req.signedCookies?.[COOKIE_NAME];

  if (!token) {
    clearSessionCookie(res);
    return res.status(401).json({ error: "Belum login." });
  }

  const db = loadDb();
  cleanupExpiredSessions(db);

  const sessionHash = hashToken(token);
  const session = db.sessions?.[sessionHash];

  if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
    if (session) {
      delete db.sessions[sessionHash];
      saveDb(db);
    }

    clearSessionCookie(res);
    return res.status(401).json({ error: "Sesi habis. Silakan login ulang." });
  }

  const user = db.users.find((item) => item.id === session.userId && !item.disabled);
  if (!user) {
    delete db.sessions[sessionHash];
    saveDb(db);
    clearSessionCookie(res);
    return res.status(401).json({ error: "User tidak valid." });
  }

  session.lastSeenAt = new Date().toISOString();
  saveDb(db);

  req.db = db;
  req.user = user;
  req.sessionHash = sessionHash;
  req.sessionRecord = session;
  return next();
}

function requireCsrf(req, res, next) {
  const supplied = String(req.get("x-csrf-token") || "");
  const expected = String(req.sessionRecord?.csrfToken || "");

  if (!timingSafeEqualString(supplied, expected)) {
    return res.status(403).json({ error: "Token CSRF tidak valid." });
  }

  return next();
}

function requireAdmin(req, res, next) {
  if (req.user.role !== "Admin") {
    return res.status(403).json({ error: "Hanya admin yang boleh melakukan aksi ini." });
  }

  return next();
}

function ensureDataFile() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

  if (!fs.existsSync(DB_FILE)) {
    saveRawDb(defaultDb());
  }
}

function defaultDb() {
  const now = new Date().toISOString();
  const channels = JSON.parse(fs.readFileSync(SEED_CHANNEL_FILE, "utf8"));

  return {
    version: 1,
    createdAt: now,
    updatedAt: now,
    users: [],
    sessions: {},
    favorites: {},
    channels,
    customChannels: []
  };
}

function loadDb() {
  ensureDataFile();

  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    db.users = Array.isArray(db.users) ? db.users : [];
    db.sessions = db.sessions && typeof db.sessions === "object" ? db.sessions : {};
    db.favorites = db.favorites && typeof db.favorites === "object" ? db.favorites : {};
    db.channels = Array.isArray(db.channels) ? db.channels : [];
    db.customChannels = Array.isArray(db.customChannels) ? db.customChannels : [];
    db.users.forEach((user) => {
      if (!Object.prototype.hasOwnProperty.call(user, "premiumUntil")) {
        user.premiumUntil = null;
      }
    });
    return db;
  } catch (error) {
    console.error("DB rusak atau tidak bisa dibaca:", error);
    throw new Error("Database lokal tidak bisa dibaca.");
  }
}

function saveDb(db) {
  db.updatedAt = new Date().toISOString();
  saveRawDb(db);
}

function saveRawDb(db) {
  const tmp = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DB_FILE);
}

function cleanupExpiredSessions(db) {
  const now = Date.now();
  let changed = false;

  Object.entries(db.sessions || {}).forEach(([hash, session]) => {
    if (!session?.expiresAt || new Date(session.expiresAt).getTime() <= now) {
      delete db.sessions[hash];
      changed = true;
    }
  });

  return changed;
}

function createSession(db, userId, req) {
  const rawToken = crypto.randomBytes(48).toString("base64url");
  const csrfToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  const now = Date.now();

  const record = {
    userId,
    csrfToken,
    createdAt: new Date(now).toISOString(),
    lastSeenAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_TTL_MS).toISOString(),
    ip: req.ip,
    userAgent: String(req.get("user-agent") || "").slice(0, 240)
  };

  db.sessions[tokenHash] = record;
  return { rawToken, record };
}

function setSessionCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: COOKIE_SECURE,
    signed: true,
    path: "/",
    maxAge: SESSION_TTL_MS
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: COOKIE_SECURE,
    signed: true,
    path: "/"
  });
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function timingSafeEqualString(value, expected) {
  const a = Buffer.from(String(value));
  const b = Buffer.from(String(expected));

  if (a.length !== b.length || a.length === 0) {
    return false;
  }

  return crypto.timingSafeEqual(a, b);
}

function safeUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    premiumUntil: user.premiumUntil || null,
    premiumActive: isPremiumActive(user),
    canWatch: canWatch(user),
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null
  };
}

function safeUserForAdmin(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    disabled: Boolean(user.disabled),
    premiumUntil: user.premiumUntil || null,
    premiumActive: isPremiumActive(user),
    canWatch: canWatch(user),
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt || null,
    lockUntil: user.lockUntil || null
  };
}

function normalizeUsername(value) {
  return String(value || "").trim().slice(0, 32);
}

function cleanText(value, maxLength) {
  return String(value || "").trim().replace(/[\u0000-\u001F\u007F]/g, "").slice(0, maxLength);
}

function validateUsername(username) {
  if (!username) return "Username wajib diisi.";
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
    return "Username hanya boleh huruf, angka, titik, garis bawah, atau minus. Minimal 3 karakter.";
  }
  return null;
}

function validatePassword(password) {
  if (password.length < 10) return "Password minimal 10 karakter.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Password harus punya huruf kecil, huruf besar, dan angka.";
  }
  return null;
}

function isAllowedStreamUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    const pathName = parsed.pathname.toLowerCase();
    return parsed.protocol === "https:" && pathName.includes(".m3u8");
  } catch (error) {
    return false;
  }
}

function getVisibleChannels(db, user) {
  if (!canWatch(user)) return [];

  const builtIn = (db.channels || []).map((channel) => ({
    ...channel,
    custom: false
  }));

  const custom = (db.customChannels || []).map((channel) => ({
    ...channel,
    custom: true
  }));

  return [...builtIn, ...custom];
}

function canWatch(user) {
  return user?.role === "Admin" || isPremiumActive(user);
}

function isPremiumActive(user) {
  if (user?.role === "Admin") return true;
  if (!user?.premiumUntil) return false;

  const expiresAt = new Date(user.premiumUntil).getTime();
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

function normalizePremiumUntil(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;

  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) {
    throw new Error("Tanggal premium tidak valid.");
  }

  if (date.getTime() <= Date.now()) {
    throw new Error("Tanggal premium harus lebih baru dari sekarang.");
  }

  return date.toISOString();
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
