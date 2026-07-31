const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DB_PATH = path.join(__dirname, "data", "db.json");
const SEED = require("./seed-codes.js");
const PORT = process.env.PORT || 3001;

// ---------- أدوات ----------
function hash(str) {
  return crypto.createHash("sha256").update(str.trim().toUpperCase()).digest("hex");
}

function loadDB() {
  if (fs.existsSync(DB_PATH)) {
    return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  }
  // أول تشغيل فقط: نبني القاعدة من seed-codes.js ونخزّن الهاش فقط (لا نص صريح أبداً)
  const records = [];
  let idCounter = 1;
  for (const [specialty, codes] of Object.entries(SEED)) {
    for (const code of codes) {
      records.push({
        id: idCounter++,
        passwordHash: hash(code),      // تخزين آمن: هاش وليس النص الصريح
        specialty,
        assignedUserId: null,
        assignedAt: null,
      });
    }
  }
  saveDB(records);
  return records;
}

function saveDB(records) {
  fs.writeFileSync(DB_PATH, JSON.stringify(records, null, 2), "utf8");
}

let db = loadDB();
// فهرس سريع بحسب الهاش لتفادي البحث الخطي
let hashIndex = new Map(db.map(r => [r.passwordHash, r]));

function rebuildIndex() {
  hashIndex = new Map(db.map(r => [r.passwordHash, r]));
}

// ---------- منطق التفعيل ----------
function activate({ password, specialty, userId }) {
  if (!password || !specialty || !userId) {
    return { ok: false, code: "MISSING_FIELDS", message: "بيانات ناقصة." };
  }

  const record = hashIndex.get(hash(password));

  if (!record) {
    return { ok: false, code: "INVALID_CODE", message: "الكود غير صحيح." };
  }

  if (record.specialty !== specialty) {
    return {
      ok: false,
      code: "WRONG_SPECIALTY",
      message: `هذا الكود مخصص لتخصص «${record.specialty}» ولا يمكن استخدامه في «${specialty}».`,
    };
  }

  // غير مستخدم بعد -> يُربط تلقائياً بأول مستخدم
  if (record.assignedUserId === null) {
    record.assignedUserId = userId;
    record.assignedAt = new Date().toISOString();
    saveDB(db);
    return { ok: true, code: "ASSIGNED_NEW", message: "تم تفعيل الحساب بنجاح لأول مرة." };
  }

  // مستخدم من قبل بواسطة نفس صاحبه -> يسمح بالدخول عدد غير محدود من المرات
  if (record.assignedUserId === userId) {
    return { ok: true, code: "OWNER_LOGIN", message: "تم الدخول بنجاح." };
  }

  // مستخدم من قبل شخص آخر -> رفض
  return {
    ok: false,
    code: "TAKEN_BY_OTHER",
    message: "هذه الكلمة مرتبطة بحساب آخر ولا يمكن استخدامها.",
  };
}

// ---------- نقطة إدارية (إحصائيات فقط، بدون كشف أي كود) ----------
function stats() {
  const bySpecialty = {};
  for (const r of db) {
    bySpecialty[r.specialty] = bySpecialty[r.specialty] || { total: 0, used: 0 };
    bySpecialty[r.specialty].total++;
    if (r.assignedUserId) bySpecialty[r.specialty].used++;
  }
  return bySpecialty;
}

// ---------- خادم HTTP بسيط بدون أي حزمة خارجية ----------
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method === "OPTIONS") {
    return send(res, 204, {});
  }

  if (req.method === "POST" && req.url === "/api/activate") {
    let body = "";
    req.on("data", chunk => (body += chunk));
    req.on("end", () => {
      try {
        const data = JSON.parse(body || "{}");
        const result = activate(data);
        send(res, result.ok ? 200 : 400, result);
      } catch (e) {
        send(res, 400, { ok: false, code: "BAD_REQUEST", message: "طلب غير صالح." });
      }
    });
    return;
  }

  if (req.method === "GET" && req.url === "/api/stats") {
    return send(res, 200, { ok: true, stats: stats() });
  }

  if (req.method === "GET" && req.url === "/api/health") {
    return send(res, 200, { ok: true, message: "running", totalCodes: db.length });
  }

  send(res, 404, { ok: false, code: "NOT_FOUND", message: "غير موجود." });
});

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Total codes loaded: ${db.length}`);
});

module.exports = { activate, stats, hash }; // للاختبار
