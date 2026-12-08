'use strict';
// Tiny JSON-file "database". No native dependencies -> works everywhere with `npm install`.
// Stores users (login + bcrypt password hash + avatar url). Cloudflared simply exposes this
// server to the internet, so the data lives on the operator's machine and is reachable through the tunnel.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');

function ensure() {
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify({ users: [] }, null, 2));
  }
}
function read() {
  ensure();
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}
function write(db) {
  ensure();
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}
function publicUser(u) {
  return { id: u.id, login: u.login, avatar: u.avatar || null };
}
function createUser(login, password) {
  const db = read();
  login = String(login || '').trim();
  if (login.length < 3) return { error: 'Логин минимум 3 символа' };
  if (String(password || '').length < 4) return { error: 'Пароль минимум 4 символа' };
  if (db.users.find((u) => u.login.toLowerCase() === login.toLowerCase()))
    return { error: 'Такой логин уже занят' };
  const id = crypto.randomBytes(8).toString('hex');
  const user = {
    id,
    login,
    passHash: bcrypt.hashSync(password, 10),
    avatar: null,
    createdAt: Date.now(),
  };
  db.users.push(user);
  write(db);
  return { user: publicUser(user) };
}
function verify(login, password) {
  const db = read();
  const u = db.users.find((x) => x.login.toLowerCase() === String(login || '').toLowerCase());
  if (!u) return null;
  if (!bcrypt.compareSync(password || '', u.passHash)) return null;
  return publicUser(u);
}
function getUserById(id) {
  const db = read();
  const u = db.users.find((x) => x.id === id);
  return u ? publicUser(u) : null;
}
function setAvatar(id, url) {
  const db = read();
  const u = db.users.find((x) => x.id === id);
  if (!u) return null;
  u.avatar = url;
  write(db);
  return publicUser(u);
}
module.exports = { createUser, verify, getUserById, setAvatar };
