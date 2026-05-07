"use strict";

require("dotenv").config();

const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const readline = require("readline");

const ROOT_DIR = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "data");
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, "hm-tv-db.json");
const SEED_CHANNEL_FILE = path.join(DATA_DIR, "channels.seed.json");
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 12);

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

  const args = process.argv.slice(2);
  const username = normalizeUsername(args[0] || process.env.ADMIN_USERNAME);
  let password = String(args[1] || process.env.ADMIN_PASSWORD || "");

  const usernameError = validateUsername(username);
  if (usernameError) {
    throw new Error(usernameError);
  }

  if (!password) {
    password = await askHidden("Password admin baru: ");
    const confirmPassword = await askHidden("Ulangi password: ");

    if (password !== confirmPassword) {
      throw new Error("Password tidak sama.");
    }
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    throw new Error(passwordError);
  }

  const db = loadDb();
  const existing = db.users.find((user) => user.usernameLower === username.toLowerCase());
  const now = new Date().toISOString();
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  if (existing) {
    existing.passwordHash = passwordHash;
    existing.role = "Admin";
    existing.disabled = false;
    existing.failedLoginCount = 0;
    existing.lockUntil = null;
    existing.premiumUntil = null;
    existing.updatedAt = now;
  } else {
    const user = {
      id: crypto.randomUUID(),
      username,
      usernameLower: username.toLowerCase(),
      passwordHash,
      role: "Admin",
      disabled: false,
      failedLoginCount: 0,
      lockUntil: null,
      premiumUntil: null,
      createdAt: now,
      lastLoginAt: null
    };

    db.users.push(user);
    db.favorites[user.id] = [];
  }

  db.sessions = {};
  saveDb(db);

  console.log(`Admin "${username}" sudah siap. Jalankan: npm start`);
}

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    return defaultDb();
  }

  const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  db.users = Array.isArray(db.users) ? db.users : [];
  db.sessions = db.sessions && typeof db.sessions === "object" ? db.sessions : {};
  db.favorites = db.favorites && typeof db.favorites === "object" ? db.favorites : {};
  db.channels = Array.isArray(db.channels) ? db.channels : JSON.parse(fs.readFileSync(SEED_CHANNEL_FILE, "utf8"));
  db.customChannels = Array.isArray(db.customChannels) ? db.customChannels : [];
  return db;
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

function saveDb(db) {
  db.updatedAt = new Date().toISOString();
  const tmp = `${DB_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DB_FILE);
}

function normalizeUsername(value) {
  return String(value || "").trim().slice(0, 32);
}

function validateUsername(username) {
  if (!username) return "Username admin wajib diisi. Isi ADMIN_USERNAME di .env atau jalankan: npm run create-admin -- admin PasswordKuat123";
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

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true
    });

    const originalWrite = rl._writeToOutput;
    rl._writeToOutput = function muted(stringToWrite) {
      if (rl.stdoutMuted) {
        rl.output.write("*");
      } else {
        originalWrite.call(rl, stringToWrite);
      }
    };

    rl.question(question, (answer) => {
      rl.history = rl.history.slice(1);
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });

    rl.stdoutMuted = true;
  });
}
