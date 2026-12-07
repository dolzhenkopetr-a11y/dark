// ============================================================
//  Сборник статей — сервер (чистый Node.js, без зависимостей)
//  Запуск:  npm start
//  Сайт:    http://localhost:3000
//  Cloudflared: cloudflared tunnel --url http://localhost:3000
// ============================================================
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const MAX_BODY = 6 * 1024 * 1024; // 6 MB — хватает на картинки в статьях/аватарки

// ---------- База данных (JSON-файл на твоём ПК) ----------
function loadDb() {
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  } catch {
    return { users: [], sessions: [], articles: [], comments: [] };
  }
}
let db = loadDb();

function saveDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
  fs.renameSync(tmp, DB_FILE); // атомарная запись — база не побьётся
}

function seedIfEmpty() {
  if (db.users.length > 0) return;
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync("demo123", salt, 64).toString("hex");
  const demo = {
    id: "u_demo",
    login: "demo",
    firstName: "Демо",
    lastName: "Пользователь",
    salt, passHash: hash,
    avatar: "", bio: "Пример профиля. Зарегистрируйся и создай свою первую статью!",
    createdAt: Date.now()
  };
  db.users.push(demo);
  db.articles.push({
    id: "a_demo",
    authorId: demo.id,
    title: "Кто такие мошенники",
    category: "Безопасность",
    cover: "",
    content: [
      "Мошенники — это люди, которые пытаются обмануть других ради денег или данных.",
      "",
      "## Как они действуют",
      "",
      "Чаще всего они пишут в мессенджерах, звонят «от банка» или присылают фальшивые ссылки. Могут обещать приз, пугать блокировкой карты или просить код из SMS.",
      "",
      "## Как защититься",
      "",
      "- Никогда не сообщай коды из SMS и данные карты",
      "- Не переходи по подозрительным ссылкам",
      "- Проверяй информацию через официальные источники",
      "- Если сомневаешься — просто положи трубку и перезвони сам",
      "",
      "Это пример статьи. Нажми **+** сверху справа, чтобы создать свою!"
    ].join("\n"),
    views: 0, likedBy: [], createdAt: Date.now(), updatedAt: Date.now()
  });
  saveDb();
  console.log("Создан демо-аккаунт: логин demo / пароль demo123 (можно удалить из data/db.json)");
}
seedIfEmpty();

// ---------- Утилиты ----------
const uid = (p) => p + "_" + crypto.randomBytes(8).toString("hex");
const now = () => Date.now();

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}
function publicUser(u) {
  if (!u) return null;
  return { id: u.id, login: u.login, firstName: u.firstName, lastName: u.lastName,
           avatar: u.avatar || "", bio: u.bio || "", createdAt: u.createdAt };
}
function findUserByLogin(login) {
  return db.users.find((u) => u.login.toLowerCase() === String(login || "").toLowerCase());
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || "").split(";").forEach((c) => {
    const i = c.indexOf("=");
    if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim());
  });
  return out;
}
function getSessionUser(req) {
  const token = parseCookies(req).session;
  if (!token) return null;
  const s = db.sessions.find((x) => x.token === token && x.expires > now());
  if (!s) return null;
  return db.users.find((u) => u.id === s.userId) || null;
}
function setSessionCookie(res, token) {
  res.setHeader("Set-Cookie",
    `session=${token}; HttpOnly; Path=/; Max-Age=${30 * 24 * 3600}; SameSite=Lax`);
}
function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", "session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax");
}
function isValidImage(v) {
  if (!v) return true;
  if (typeof v !== "string") return false;
  if (v.startsWith("data:image/")) return v.length < MAX_BODY;
  return /^https?:\/\//i.test(v) && v.length < 2000;
}
function articleView(a) {
  const author = db.users.find((u) => u.id === a.authorId);
  return {
    id: a.id, title: a.title, category: a.category || "", cover: a.cover || "",
    content: a.content, views: a.views || 0,
    likes: (a.likedBy || []).length,
    commentsCount: db.comments.filter((c) => c.articleId === a.id).length,
    author: publicUser(author),
    createdAt: a.createdAt, updatedAt: a.updatedAt
  };
}
function commentView(c) {
  const author = db.users.find((u) => u.id === c.authorId);
  return { id: c.id, articleId: c.articleId, text: c.text, author: publicUser(author), createdAt: c.createdAt };
}

// ---------- HTTP helpers ----------
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store" });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (ch) => {
      size += ch.length;
      if (size > MAX_BODY) { reject(new Error("too_large")); req.destroy(); return; }
      chunks.push(ch);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error("bad_json")); }
    });
    req.on("error", reject);
  });
}

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webp": "image/webp" };

function serveStatic(req, res, pathname) {
  let file = pathname === "/" ? "/index.html" : pathname;
  const full = path.normalize(path.join(PUBLIC_DIR, file));
  if (!full.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file, (err, data) => {
    if (err) {
      // SPA fallback: отдаём index.html для маршрутов вида #/... и /article/...
      return fs.readFile(path.join(PUBLIC_DIR, "index.html"), (e2, html) => {
        if (e2) { res.writeHead(404); return res.end("Not found"); }
        res.writeHead(200, { "Content-Type": MIME[".html"] }); res.end(html);
      });
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(full)] || "application/octet-stream",
      "Cache-Control": file === "/config.js" ? "no-store" : "public, max-age=3600" });
    res.end(data);
  });
}

// ---------- API ----------
async function handleApi(req, res, url) {
  const method = req.method;
  const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]
  let body = {};
  if (method === "POST" || method === "PATCH" || method === "PUT") {
    try { body = await readBody(req); }
    catch (e) {
      return sendJson(res, e.message === "too_large" ? 413 : 400,
        { error: e.message === "too_large" ? "Слишком большой запрос (картинки до ~4 МБ)" : "Неверный формат данных" });
    }
  }
  const me = getSessionUser(req);

  // --- Регистрация: логин, имя, фамилия, пароль ---
  if (method === "POST" && parts[1] === "register") {
    const login = String(body.login || "").trim();
    const firstName = String(body.firstName || "").trim();
    const lastName = String(body.lastName || "").trim();
    const password = String(body.password || "");
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(login))
      return sendJson(res, 400, { error: "Логин: 3–20 символов, только латиница, цифры и _" });
    if (!firstName || !lastName)
      return sendJson(res, 400, { error: "Укажи имя и фамилию" });
    if (password.length < 6)
      return sendJson(res, 400, { error: "Пароль должен быть минимум 6 символов" });
    if (findUserByLogin(login))
      return sendJson(res, 409, { error: "Такой логин уже занят" });
    const salt = crypto.randomBytes(16).toString("hex");
    const user = { id: uid("u"), login, firstName, lastName, salt,
      passHash: hashPassword(password, salt), avatar: "", bio: "", createdAt: now() };
    db.users.push(user); saveDb();
    const token = crypto.randomBytes(32).toString("hex");
    db.sessions.push({ token, userId: user.id, expires: now() + 30 * 24 * 3600 * 1000 }); saveDb();
    setSessionCookie(res, token);
    return sendJson(res, 201, { user: publicUser(user) });
  }

  // --- Вход: ТОЛЬКО логин + пароль ---
  if (method === "POST" && parts[1] === "login") {
    const user = findUserByLogin(body.login);
    const password = String(body.password || "");
    if (!user || hashPassword(password, user.salt) !== user.passHash)
      return sendJson(res, 401, { error: "Неверный логин или пароль" });
    const token = crypto.randomBytes(32).toString("hex");
    db.sessions.push({ token, userId: user.id, expires: now() + 30 * 24 * 3600 * 1000 }); saveDb();
    setSessionCookie(res, token);
    return sendJson(res, 200, { user: publicUser(user) });
  }

  if (method === "POST" && parts[1] === "logout") {
    const token = parseCookies(req).session;
    db.sessions = db.sessions.filter((s) => s.token !== token); saveDb();
    clearSessionCookie(res);
    return sendJson(res, 200, { ok: true });
  }

  if (method === "GET" && parts[1] === "me") {
    return sendJson(res, 200, { user: me ? publicUser(me) : null });
  }

  // --- Профиль: просмотр и редактирование ---
  if (method === "GET" && parts[1] === "users" && parts[2]) {
    const u = findUserByLogin(parts[2]);
    if (!u) return sendJson(res, 404, { error: "Пользователь не найден" });
    const articles = db.articles.filter((a) => a.authorId === u.id)
      .sort((a, b) => b.createdAt - a.createdAt).map(articleView);
    return sendJson(res, 200, { user: publicUser(u), articles });
  }
  if (method === "PATCH" && parts[1] === "me") {
    if (!me) return sendJson(res, 401, { error: "Нужно войти" });
    if (body.firstName !== undefined) me.firstName = String(body.firstName).trim().slice(0, 50);
    if (body.lastName !== undefined) me.lastName = String(body.lastName).trim().slice(0, 50);
    if (body.bio !== undefined) me.bio = String(body.bio).slice(0, 500);
    if (body.avatar !== undefined) {
      if (!isValidImage(body.avatar)) return sendJson(res, 400, { error: "Аватар: картинка или ссылка http(s)" });
      me.avatar = body.avatar;
    }
    saveDb();
    return sendJson(res, 200, { user: publicUser(me) });
  }

  // --- Статьи ---
  if (method === "GET" && parts[1] === "articles" && !parts[2]) {
    const q = (url.searchParams.get("q") || "").toLowerCase();
    const author = url.searchParams.get("author") || "";
    let list = [...db.articles].sort((a, b) => b.createdAt - a.createdAt);
    if (author) list = list.filter((a) => a.authorId === author);
    if (q) list = list.filter((a) =>
      a.title.toLowerCase().includes(q) || a.content.toLowerCase().includes(q));
    return sendJson(res, 200, { articles: list.map(articleView) });
  }
  if (method === "POST" && parts[1] === "articles") {
    if (!me) return sendJson(res, 401, { error: "Нужно войти, чтобы создать статью" });
    const title = String(body.title || "").trim().slice(0, 200);
    const content = String(body.content || "").trim();
    if (!title) return sendJson(res, 400, { error: "Укажи заголовок статьи" });
    if (content.length < 10) return sendJson(res, 400, { error: "Текст статьи слишком короткий" });
    if (!isValidImage(body.cover)) return sendJson(res, 400, { error: "Обложка: картинка или ссылка http(s)" });
    const article = { id: uid("a"), authorId: me.id, title, content,
      category: String(body.category || "").trim().slice(0, 50),
      cover: body.cover || "", views: 0, likedBy: [], createdAt: now(), updatedAt: now() };
    db.articles.push(article); saveDb();
    return sendJson(res, 201, { article: articleView(article) });
  }
  if (parts[1] === "articles" && parts[2]) {
    const article = db.articles.find((a) => a.id === parts[2]);
    if (!article) return sendJson(res, 404, { error: "Статья не найдена" });

    if (method === "GET" && !parts[3]) {
      article.views = (article.views || 0) + 1; saveDb();
      const v = articleView(article);
      v.liked = me ? (article.likedBy || []).includes(me.id) : false;
      return sendJson(res, 200, { article: v });
    }
    if (method === "PATCH" && !parts[3]) {
      if (!me || me.id !== article.authorId)
        return sendJson(res, 403, { error: "Редактировать можно только свою статью" });
      if (body.title !== undefined) article.title = String(body.title).trim().slice(0, 200);
      if (body.content !== undefined) article.content = String(body.content);
      if (body.category !== undefined) article.category = String(body.category).trim().slice(0, 50);
      if (body.cover !== undefined) {
        if (!isValidImage(body.cover)) return sendJson(res, 400, { error: "Обложка: картинка или ссылка http(s)" });
        article.cover = body.cover;
      }
      article.updatedAt = now(); saveDb();
      return sendJson(res, 200, { article: articleView(article) });
    }
    if (method === "DELETE" && !parts[3]) {
      if (!me || me.id !== article.authorId)
        return sendJson(res, 403, { error: "Удалить можно только свою статью" });
      db.articles = db.articles.filter((a) => a.id !== article.id);
      db.comments = db.comments.filter((c) => c.articleId !== article.id);
      saveDb();
      return sendJson(res, 200, { ok: true });
    }
    if (method === "POST" && parts[3] === "like") {
      if (!me) return sendJson(res, 401, { error: "Нужно войти" });
      article.likedBy = article.likedBy || [];
      const i = article.likedBy.indexOf(me.id);
      if (i >= 0) article.likedBy.splice(i, 1); else article.likedBy.push(me.id);
      saveDb();
      return sendJson(res, 200, { likes: article.likedBy.length, liked: article.likedBy.includes(me.id) });
    }
    // Комментарии
    if (method === "GET" && parts[3] === "comments") {
      const list = db.comments.filter((c) => c.articleId === article.id)
        .sort((a, b) => a.createdAt - b.createdAt).map(commentView);
      return sendJson(res, 200, { comments: list });
    }
    if (method === "POST" && parts[3] === "comments") {
      if (!me) return sendJson(res, 401, { error: "Нужно войти, чтобы комментировать" });
      const text = String(body.text || "").trim();
      if (!text) return sendJson(res, 400, { error: "Комментарий пустой" });
      if (text.length > 2000) return sendJson(res, 400, { error: "Комментарий слишком длинный (макс. 2000 символов)" });
      const comment = { id: uid("c"), articleId: article.id, authorId: me.id, text, createdAt: now() };
      db.comments.push(comment); saveDb();
      return sendJson(res, 201, { comment: commentView(comment) });
    }
  }
  if (method === "DELETE" && parts[1] === "comments" && parts[2]) {
    if (!me) return sendJson(res, 401, { error: "Нужно войти" });
    const c = db.comments.find((x) => x.id === parts[2]);
    if (!c) return sendJson(res, 404, { error: "Комментарий не найден" });
    if (c.authorId !== me.id) return sendJson(res, 403, { error: "Удалить можно только свой комментарий" });
    db.comments = db.comments.filter((x) => x.id !== c.id); saveDb();
    return sendJson(res, 200, { ok: true });
  }

  return sendJson(res, 404, { error: "Не найдено" });
}

// ---------- Сервер ----------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD")
      { res.writeHead(405); return res.end("Method not allowed"); }
    return serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) sendJson(res, 500, { error: "Внутренняя ошибка сервера" });
  }
});

server.listen(PORT, HOST, () => {
  console.log("========================================");
  console.log("  Сборник статей запущен!");
  console.log(`  Сайт на твоём ПК:  http://localhost:${PORT}`);
  console.log("  Для доступа из интернета запусти в другом окне:");
  console.log(`  cloudflared tunnel --url http://localhost:${PORT}`);
  console.log("  Cloudflared выдаст временный адрес — отправь его людям.");
  console.log("  Адрес меняется при перезапуске — это нормально,");
  console.log("  в коде менять ничего не нужно (см. public/config.js).");
  console.log("========================================");
});
