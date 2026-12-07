// Сборник статей — frontend (без задержек: запросы идут сразу, без setTimeout)
"use strict";

// Адрес API: пусто = тот же адрес, с которого открыт сайт (cloudflared подхватывается сам).
// Если frontend на GitHub Pages — вставь адрес cloudflared в public/config.js (API_BASE).
const API_BASE = ((window.APP_CONFIG && (window.APP_CONFIG.API_BASE || window.APP_CONFIG.TUNNEL_URL)) || "")
  .replace(/\/$/, "");

const app = document.getElementById("app");
const topbarActions = document.getElementById("topbarActions");
const searchInput = document.getElementById("searchInput");
let currentUser = null;
let searchTimer = null;

// ---------- Утилиты ----------
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtDate(ts) {
  return new Date(ts).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
}
function toast(msg, isErr) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.className = "toast" + (isErr ? " err" : ""); t.hidden = false;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.hidden = true; }, 2600);
}
function avatarHtml(user, size) {
  const cls = size === "lg" ? "avatar lg" : size === "sm" ? "avatar sm" : "avatar";
  if (user && user.avatar) return `<img class="${cls}" src="${esc(user.avatar)}" alt="Аватар">`;
  const initials = user ? esc((user.firstName || "?")[0] + (user.lastName || "")[0] || "?") : "?";
  return `<span class="${cls}">${initials.toUpperCase()}</span>`;
}
function authorLink(user) {
  if (!user) return "";
  return `<a class="author" href="#/profile/${esc(user.login)}">${avatarHtml(user, "sm")}${esc(user.firstName)} ${esc(user.lastName)}</a>`;
}
function excerpt(text) {
  return String(text || "").replace(/[#*`!>\[\]()]/g, "").replace(/\s+/g, " ").trim().slice(0, 180);
}

// Мини-разметка статей: картинки, заголовки, жирность, списки, ссылки
function renderMarkdown(md) {
  const lines = String(md || "").split("\n");
  let html = "", inList = false;
  const inline = (s) => esc(s)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1" loading="lazy">')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  for (const line of lines) {
    const t = line.trim();
    if (/^[-•]\s+/.test(t)) {
      if (!inList) { html += "<ul>"; inList = true; }
      html += `<li>${inline(t.replace(/^[-•]\s+/, ""))}</li>`;
      continue;
    }
    if (inList) { html += "</ul>"; inList = false; }
    if (!t) continue;
    if (t.startsWith("### ")) html += `<h3>${inline(t.slice(4))}</h3>`;
    else if (t.startsWith("## ")) html += `<h2>${inline(t.slice(3))}</h2>`;
    else if (t.startsWith("# ")) html += `<h2>${inline(t.slice(2))}</h2>`;
    else html += `<p>${inline(t)}</p>`;
  }
  if (inList) html += "</ul>";
  return html;
}

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch(API_BASE + path, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Ошибка " + res.status);
  return data;
}
const get = (p) => api(p);
const post = (p, body) => api(p, { method: "POST", body: JSON.stringify(body) });
const patch = (p, body) => api(p, { method: "PATCH", body: JSON.stringify(body) });
const del = (p) => api(p, { method: "DELETE" });

// Чтение файла-картинки в dataURL (для аватарок, обложек и картинок в тексте)
function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("Нужен файл-картинка"));
    if (file.size > 4 * 1024 * 1024) return reject(new Error("Картинка больше 4 МБ"));
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

// ---------- Шапка ----------
function renderTopbar() {
  if (currentUser) {
    topbarActions.innerHTML = `
      <a class="btn btn-plus" href="#/new" title="Создать статью">+</a>
      <button class="avatar-btn" id="avatarBtn" title="Профиль">${avatarHtml(currentUser)}</button>
      <span style="font-size:14px;font-weight:600">${esc(currentUser.firstName)}</span>
      <button class="btn" id="logoutBtn">Выйти</button>`;
    document.getElementById("avatarBtn").onclick = () => { location.hash = "#/profile/" + currentUser.login; };
    document.getElementById("logoutBtn").onclick = async () => {
      await post("/api/logout", {}).catch(() => {});
      currentUser = null; renderTopbar(); location.hash = "#/"; render();
      toast("Вы вышли");
    };
  } else {
    topbarActions.innerHTML = `
      <a class="btn btn-plus" href="#/login" title="Создать статью (нужен вход)">+</a>
      <a class="btn" href="#/login">Войти</a>
      <a class="btn btn-primary" href="#/register">Регистрация</a>`;
  }
}

// ---------- Страницы ----------
function articleCard(a) {
  return `
  <a class="card" href="#/article/${a.id}">
    ${a.cover ? `<img class="card-cover" src="${esc(a.cover)}" alt="" loading="lazy">` : ""}
    <div class="card-body">
      <h3 class="card-title">${esc(a.title)}</h3>
      <p class="card-excerpt">${esc(excerpt(a.content))}</p>
      <div class="meta">
        ${authorLink(a.author)}
        <span>· ${fmtDate(a.createdAt)}</span>
        ${a.category ? `<span class="tag">${esc(a.category)}</span>` : ""}
        <span>👁 ${a.views}</span><span>💬 ${a.commentsCount}</span><span>❤️ ${a.likes}</span>
      </div>
    </div>
  </a>`;
}

async function renderHome(q) {
  app.innerHTML = `<h1 class="page-title">Сборник статей</h1>
    <p class="page-sub">${q ? `Результаты по запросу «${esc(q)}»` : "Читайте статьи других людей и делитесь своими"}</p>
    <div class="grid" id="list"><p class="page-sub">Загрузка…</p></div>`;
  try {
    const { articles } = await get("/api/articles" + (q ? "?q=" + encodeURIComponent(q) : ""));
    document.getElementById("list").innerHTML = articles.length
      ? articles.map(articleCard).join("")
      : `<div class="empty">Статей пока нет. ${currentUser ? 'Нажми <b>+</b> сверху справа и создай первую!' : "Зарегистрируйся и создай первую статью!"}</div>`;
  } catch (e) { document.getElementById("list").innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}

async function renderArticle(id) {
  app.innerHTML = `<p class="page-sub">Загрузка…</p>`;
  let article;
  try { ({ article } = await get("/api/articles/" + id)); }
  catch (e) { app.innerHTML = `<div class="error">${esc(e.message)}</div><a href="#/">← На главную</a>`; return; }
  const mine = currentUser && article.author && currentUser.id === article.author.id;
  app.innerHTML = `
    <a href="#/">← Все статьи</a>
    <h1 class="article-title">${esc(article.title)}</h1>
    <div class="meta">${authorLink(article.author)}<span>· ${fmtDate(article.createdAt)}</span>
      ${article.category ? `<span class="tag">${esc(article.category)}</span>` : ""}
      <span>👁 ${article.views}</span></div>
    ${article.cover ? `<img class="article-cover" src="${esc(article.cover)}" alt="">` : ""}
    <div class="article-content">${renderMarkdown(article.content)}</div>
    <div class="article-actions">
      <button class="btn like-btn ${article.liked ? "liked" : ""}" id="likeBtn">❤️ <span id="likeCount">${article.likes}</span></button>
      ${mine ? `<a class="btn" href="#/edit/${article.id}">✏️ Редактировать</a>
                <button class="btn btn-danger" id="delArticle">🗑 Удалить</button>` : ""}
    </div>
    <section class="comments">
      <h2>Комментарии (<span id="commentsCount">${article.commentsCount}</span>)</h2>
      <div id="commentsList"></div>
      ${currentUser
        ? `<form class="comment-form" id="commentForm">
             <input id="commentInput" maxlength="2000" placeholder="Напиши комментарий…" autocomplete="off">
             <button class="btn btn-primary" type="submit">Отправить</button>
           </form>`
        : `<p class="page-sub"><a href="#/login">Войди</a>, чтобы оставить комментарий.</p>`}
    </section>`;

  document.getElementById("likeBtn").onclick = async () => {
    if (!currentUser) { location.hash = "#/login"; return; }
    try {
      const r = await post(`/api/articles/${id}/like`, {});
      document.getElementById("likeCount").textContent = r.likes;
      document.getElementById("likeBtn").classList.toggle("liked", r.liked);
    } catch (e) { toast(e.message, true); }
  };
  if (mine) document.getElementById("delArticle").onclick = async () => {
    if (!confirm("Удалить статью вместе с комментариями?")) return;
    await del(`/api/articles/${id}`); toast("Статья удалена"); location.hash = "#/";
  };

  async function loadComments() {
    const { comments } = await get(`/api/articles/${id}/comments`);
    document.getElementById("commentsCount").textContent = comments.length;
    document.getElementById("commentsList").innerHTML = comments.length ? comments.map((c) => `
      <div class="comment">
        ${avatarHtml(c.author)}
        <div class="comment-body">
          <div class="comment-head">
            <a class="name" href="#/profile/${esc(c.author.login)}">${esc(c.author.firstName)} ${esc(c.author.lastName)}</a>
            <time>${fmtDate(c.createdAt)}</time>
            ${currentUser && c.author.id === currentUser.id ? `<button class="link-btn" data-del="${c.id}">удалить</button>` : ""}
          </div>
          <p class="comment-text">${esc(c.text)}</p>
        </div>
      </div>`).join("") : `<p class="page-sub">Комментариев пока нет. Стань первым!</p>`;
    document.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
      await del("/api/comments/" + b.dataset.del); loadComments();
    });
  }
  loadComments();

  const form = document.getElementById("commentForm");
  if (form) form.onsubmit = async (e) => {
    e.preventDefault();
    const input = document.getElementById("commentInput");
    const text = input.value.trim();
    if (!text) return;
    try { await post(`/api/articles/${id}/comments`, { text }); input.value = ""; loadComments(); }
    catch (err) { toast(err.message, true); }
  };
}

function articleFormHtml(a) {
  return `
  <div class="form-card wide">
    <h1 class="page-title">${a ? "Редактировать статью" : "Новая статья"}</h1>
    <div id="formError"></div>
    <form id="articleForm">
      <div class="field"><label>Заголовок</label>
        <input id="fTitle" maxlength="200" required placeholder="Например: Кто такие мошенники" value="${a ? esc(a.title) : ""}"></div>
      <div class="field"><label>Категория (необязательно)</label>
        <input id="fCategory" maxlength="50" placeholder="Безопасность, Технологии, Наука…" value="${a ? esc(a.category || "") : ""}"></div>
      <div class="field"><label>Обложка</label>
        <div class="toolbar">
          <label class="btn">📷 Загрузить картинку<input type="file" id="coverFile" accept="image/*" hidden></label>
        </div>
        <input id="fCover" placeholder="…или вставь ссылку на картинку (https://…)" value="${a ? esc(a.cover || "") : ""}">
        <div class="hint">Картинка показывается сверху статьи.</div></div>
      <div class="field"><label>Текст статьи</label>
        <div class="toolbar">
          <button type="button" class="btn" id="tbImg">🖼 Вставить картинку</button>
          <button type="button" class="btn" id="tbH">Заголовок</button>
          <button type="button" class="btn" id="tbB">Жирный</button>
          <button type="button" class="btn" id="tbPreview">👁 Предпросмотр</button>
          <input type="file" id="contentFile" accept="image/*" hidden>
        </div>
        <textarea id="fContent" required placeholder="Пиши текст…&#10;&#10;## Заголовок&#10;**жирный текст**&#10;- пункт списка&#10;![подпись](ссылка-на-картинку)">${a ? esc(a.content) : ""}</textarea>
        <div class="hint">Поддерживается: ## заголовок, **жирный**, - список, ![текст](картинка).</div></div>
      <div id="previewBox" hidden style="border:1px solid var(--border);border-radius:10px;padding:16px;margin-bottom:14px">
        <div class="article-content" id="previewContent"></div></div>
      <button class="btn btn-primary" type="submit">${a ? "Сохранить" : "Опубликовать"}</button>
      <a class="btn" href="${a ? "#/article/" + a.id : "#/"}">Отмена</a>
    </form>
  </div>`;
}

function bindArticleForm(articleId) {
  const form = document.getElementById("articleForm");
  const content = document.getElementById("fContent");
  const wrap = (before, after) => {
    const s = content.selectionStart, e = content.selectionEnd;
    content.value = content.value.slice(0, s) + before + content.value.slice(s, e) + after + content.value.slice(e);
    content.focus();
  };
  document.getElementById("tbH").onclick = () => wrap("\n## ", "");
  document.getElementById("tbB").onclick = () => wrap("**", "**");
  document.getElementById("tbImg").onclick = () => document.getElementById("contentFile").click();
  document.getElementById("contentFile").onchange = async (e) => {
    try { const url = await fileToDataUrl(e.target.files[0]); wrap(`\n![картинка](${url})\n`, ""); }
    catch (err) { toast(err.message, true); }
  };
  document.getElementById("coverFile").onchange = async (e) => {
    try { document.getElementById("fCover").value = await fileToDataUrl(e.target.files[0]); }
    catch (err) { toast(err.message, true); }
  };
  document.getElementById("tbPreview").onclick = () => {
    const box = document.getElementById("previewBox");
    box.hidden = !box.hidden;
    document.getElementById("previewContent").innerHTML = renderMarkdown(content.value);
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("formError");
    const payload = {
      title: document.getElementById("fTitle").value.trim(),
      category: document.getElementById("fCategory").value.trim(),
      cover: document.getElementById("fCover").value.trim(),
      content: content.value.trim()
    };
    try {
      const r = articleId ? await patch("/api/articles/" + articleId, payload)
                          : await post("/api/articles", payload);
      toast("Статья опубликована!");
      location.hash = "#/article/" + r.article.id;
    } catch (err) { errBox.innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}

async function renderNew() {
  if (!currentUser) { location.hash = "#/login"; return; }
  app.innerHTML = articleFormHtml(null);
  bindArticleForm(null);
}
async function renderEdit(id) {
  if (!currentUser) { location.hash = "#/login"; return; }
  try {
    const { article } = await get("/api/articles/" + id);
    app.innerHTML = articleFormHtml(article);
    bindArticleForm(id);
  } catch (e) { app.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}

function authFormHtml(mode) {
  const reg = mode === "register";
  return `
  <div class="form-card">
    <h1 class="page-title">${reg ? "Регистрация" : "Вход"}</h1>
    <p class="page-sub">${reg ? "Создай аккаунт, чтобы писать статьи и комментировать" : "Вход только по логину и паролю"}</p>
    <div id="formError"></div>
    <form id="authForm">
      <div class="field"><label>Логин</label>
        <input id="fLogin" required autocomplete="username" placeholder="например: ivan123"></div>
      ${reg ? `
      <div class="field"><label>Имя</label><input id="fFirst" required placeholder="Иван"></div>
      <div class="field"><label>Фамилия</label><input id="fLast" required placeholder="Иванов"></div>` : ""}
      <div class="field"><label>Пароль</label>
        <input id="fPass" type="password" required autocomplete="${reg ? "new-password" : "current-password"}" placeholder="Минимум 6 символов"></div>
      <button class="btn btn-primary" type="submit" style="width:100%;justify-content:center">${reg ? "Создать аккаунт" : "Войти"}</button>
    </form>
    <p class="page-sub" style="margin-top:14px">${reg
      ? 'Уже есть аккаунт? <a href="#/login">Войти</a>'
      : 'Нет аккаунта? <a href="#/register">Зарегистрироваться</a>'}</p>
  </div>`;
}

function bindAuth(mode) {
  document.getElementById("authForm").onsubmit = async (e) => {
    e.preventDefault();
    const errBox = document.getElementById("formError");
    const payload = {
      login: document.getElementById("fLogin").value.trim(),
      password: document.getElementById("fPass").value
    };
    if (mode === "register") {
      payload.firstName = document.getElementById("fFirst").value.trim();
      payload.lastName = document.getElementById("fLast").value.trim();
    }
    try {
      const r = await post("/api/" + mode, payload);
      currentUser = r.user; renderTopbar();
      toast(mode === "register" ? "Аккаунт создан!" : "С возвращением!");
      location.hash = "#/";
    } catch (err) { errBox.innerHTML = `<div class="error">${esc(err.message)}</div>`; }
  };
}

async function renderProfile(login) {
  app.innerHTML = `<p class="page-sub">Загрузка…</p>`;
  let data;
  try { data = await get("/api/users/" + encodeURIComponent(login)); }
  catch (e) { app.innerHTML = `<div class="error">${esc(e.message)}</div><a href="#/">← На главную</a>`; return; }
  const { user, articles } = data;
  const mine = currentUser && currentUser.id === user.id;
  app.innerHTML = `
    <div class="profile-head">
      ${avatarHtml(user, "lg")}
      <div>
        <h1>${esc(user.firstName)} ${esc(user.lastName)}</h1>
        <div class="page-sub">@${esc(user.login)}</div>
        ${user.bio ? `<p class="bio">${esc(user.bio)}</p>` : ""}
        <div class="stats"><span>📝 Статей: ${articles.length}</span><span>📅 На сайте с ${fmtDate(user.createdAt)}</span></div>
      </div>
    </div>
    ${mine ? `
    <div class="form-card" style="margin:0 0 24px">
      <h2 style="margin-top:0">Редактировать профиль</h2>
      <div id="formError"></div>
      <form id="profileForm">
        <div class="field"><label>Аватар</label>
          <div class="toolbar"><label class="btn">📷 Загрузить<input type="file" id="avatarFile" accept="image/*" hidden></label></div>
          <input id="fAvatar" placeholder="…или ссылка на картинку" value="${esc(user.avatar || "")}"></div>
        <div class="field"><label>Имя</label><input id="fFirst" value="${esc(user.firstName)}"></div>
        <div class="field"><label>Фамилия</label><input id="fLast" value="${esc(user.lastName)}"></div>
        <div class="field"><label>О себе</label><textarea id="fBio" style="min-height:80px">${esc(user.bio || "")}</textarea></div>
        <button class="btn btn-primary" type="submit">Сохранить</button>
      </form>
    </div>` : ""}
    <h2>Статьи автора</h2>
    <div class="grid">${articles.length ? articles.map(articleCard).join("")
      : `<div class="empty">У этого автора пока нет статей.</div>`}</div>`;

  if (mine) {
    document.getElementById("avatarFile").onchange = async (e) => {
      try { document.getElementById("fAvatar").value = await fileToDataUrl(e.target.files[0]); }
      catch (err) { toast(err.message, true); }
    };
    document.getElementById("profileForm").onsubmit = async (e) => {
      e.preventDefault();
      try {
        const r = await patch("/api/me", {
          firstName: document.getElementById("fFirst").value.trim(),
          lastName: document.getElementById("fLast").value.trim(),
          bio: document.getElementById("fBio").value,
          avatar: document.getElementById("fAvatar").value.trim()
        });
        currentUser = r.user; renderTopbar(); toast("Профиль обновлён"); renderProfile(login);
      } catch (err) {
        document.getElementById("formError").innerHTML = `<div class="error">${esc(err.message)}</div>`;
      }
    };
  }
}

// ---------- Роутер ----------
async function render() {
  const hash = location.hash.replace(/^#/, "") || "/";
  const [path, param] = hash.split("/").filter(Boolean).reduce((acc, seg, i, arr) => {
    return i === 0 ? [seg, arr[1] || null] : acc;
  }, []);
  window.scrollTo(0, 0);
  if (!path) return renderHome("");
  if (path === "article" && param) return renderArticle(param);
  if (path === "profile" && param) return renderProfile(param);
  if (path === "new") return renderNew();
  if (path === "edit" && param) return renderEdit(param);
  if (path === "login") { app.innerHTML = authFormHtml("login"); return bindAuth("login"); }
  if (path === "register") { app.innerHTML = authFormHtml("register"); return bindAuth("register"); }
  return renderHome("");
}

searchInput.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (location.hash.replace(/^#/, "") !== "/") location.hash = "#/";
    renderHome(searchInput.value.trim());
  }, 250);
});

// Старт: проверяем, вошли ли мы
(async () => {
  try { currentUser = (await get("/api/me")).user; } catch { currentUser = null; }
  renderTopbar();
  render();
})();
window.addEventListener("hashchange", render);
