"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const readline = require("readline");
const bcrypt = require("bcryptjs");

const ROOT_DIR = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "data");
const ENV_FILE = path.join(ROOT_DIR, ".env");
const ENV_EXAMPLE_FILE = path.join(ROOT_DIR, ".env.example");
const DB_FILE = path.join(DATA_DIR, "hm-tv-db.json");
const SEED_CHANNEL_FILE = path.join(DATA_DIR, "channels.seed.json");
const BCRYPT_ROUNDS = 12;

main().catch((error) => {
  console.error("\nGagal setup:", error.message || error);
  process.exit(1);
});

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  ensureEnvFile();

  const db = loadDb();
  if (Array.isArray(db.users) && db.users.length > 0) {
    console.log("Setup sudah selesai. Admin sudah ada.");
    return;
  }

  console.log("\n=== Setup awal HM TV Secure ===");
  console.log("Buat akun admin dulu. Password minimal 10 karakter, ada huruf besar, huruf kecil, dan angka.\n");

  const username = normalizeUsername(await ask("Username admin [admin]: ") || "admin");
  const usernameError = validateUsername(username);
  if (usernameError) throw new Error(usernameError);

  const password = await askHidden("Password admin: ");
  const confirmPassword = await askHidden("Ulangi password: ");

  if (password !== confirmPassword) throw new Error("Password tidak sama.");

  const passwordError = validatePassword(password);
  if (passwordError) throw new Error(passwordError);

  const now = new Date().toISOString();
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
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
  saveDb(db);

  console.log("\nAdmin berhasil dibuat.");
  console.log(`Username: ${username}`);
}

function ensureEnvFile() {
  if (fs.existsSync(ENV_FILE)) return;

  let content = fs.existsSync(ENV_EXAMPLE_FILE)
    ? fs.readFileSync(ENV_EXAMPLE_FILE, "utf8")
    : "NODE_ENV=development\nPORT=3000\nAPP_ORIGIN=http://localhost:3000,http://127.0.0.1:3000\nCOOKIE_SECURE=false\nSESSION_TTL_HOURS=12\nBCRYPT_ROUNDS=12\n";

  const secret = crypto.randomBytes(64).toString("hex");
  content = content.replace(/COOKIE_SECRET=.*/g, `COOKIE_SECRET=${secret}`);
  content = content.replace(/ADMIN_PASSWORD=.*/g, "ADMIN_PASSWORD=GantiPasswordAdminYangPanjang123!");

  fs.writeFileSync(ENV_FILE, content, { mode: 0o600 });
  console.log("File .env otomatis dibuat dengan COOKIE_SECRET acak.");
}

function loadDb() {
  if (!fs.existsSync(DB_FILE)) return defaultDb();

  const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  db.users = Array.isArray(db.users) ? db.users : [];
  db.sessions = db.sessions && typeof db.sessions === "object" ? db.sessions : {};
  db.favorites = db.favorites && typeof db.favorites === "object" ? db.favorites : {};
  db.channels = Array.isArray(db.channels) ? db.channels : JSON.parse(fs.readFileSync(SEED_CHANNEL_FILE, "utf8"));
  db.customChannels = Array.isArray(db.customChannels) ? db.customChannels : [];
  db.users.forEach((user) => {
    if (!Object.prototype.hasOwnProperty.call(user, "premiumUntil")) {
      user.premiumUntil = null;
    }
  });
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
  if (!username) return "Username admin wajib diisi.";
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

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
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
        if (stringToWrite.includes("\n") || stringToWrite.includes("\r")) {
          rl.output.write(stringToWrite);
        } else {
          rl.output.write("*");
        }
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
