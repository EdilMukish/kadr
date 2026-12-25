// Общие помощники для серверных функций (файлы с "_" Vercel не делает адресами).
import { createHash, randomInt } from 'node:crypto';

const OR_BASE = process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';

// Цены и длины — из OpenRouter /api/v1/videos/models (19 дек 2026), 720p.
export const MODELS = {
  'alibaba/wan-3.0': { label: 'Wan 3.0', perSec: 0.10, min: 2, max: 30 },
  'alibaba/happywan': { label: 'HappyWan', perSec: 0.10, min: 2, max: 45 },
  // Meta Muse Video 2: со звуком, фото идёт как образец (reference), а не первый кадр.
  'meta/muse-video-2': { label: 'Muse Video 2', perSec: 0.08, min: 4, max: 30, imageAs: 'reference' },
};
export const ASPECTS = ['9:16', '1:1', '16:9'];

// Модели для фото. Цены — OpenRouter /api/v1/images (19 дек 2026), примерные; точная цена приходит в ответе.
export const IMAGE_MODELS = {
  'bytedance-seed/seedream-5-5': { label: 'Seedream 5.5', resolution: '2K', price: 0.035 },
  'google/gemini-3.1-flash-image': { label: 'Nano Banana 2', resolution: '1K', price: 0.08 },
  'x-ai/grok-imagine-image-2.0': { label: 'Grok Imagine', resolution: '1K', price: 0.05 },
};
export const IMAGE_ASPECTS = ['9:16', '3:4', '1:1', '16:9'];

// Замена человека в готовом видео: Pruna P-Video-Replace на Replicate (в OpenRouter такой модели нет).
// Движение, камера, фон и исходный звук остаются, губы двигаются под исходный звук.
// Цена — за секунду готового видео (Replicate, дек 2026). Длину видео ограничиваем сами.
export const SWAP_MODEL = 'prunaai/p-video-replace';
export const SWAP_PRICES = { '720p': 0.03, '1080p': 0.06 };
export const SWAP_MAX_SEC = 30;
export const SWAP_MAX_MB = 50; // лимит файла в бесплатном Supabase
export const SWAP_TYPES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
// Замена предмета (кольцо → кальян и т.п.): Pruna P-Video-Edit на Replicate, звук остаётся, до 15 сек.
export const EDIT_MODEL = 'prunaai/p-video-edit';
export const EDIT_PRICE = 0.045;
export const EDIT_MAX_SEC = 15;

// Кинематографичные стили. Для видео — движение камеры и свет, для фото — только свет и картинка.
export const STYLES = {
  drone:    { label: 'Дрон', video: 'cinematic aerial drone shot, smooth forward flight, sweeping reveal of the scene' },
  pushin:   { label: 'Наезд', video: 'slow cinematic dolly push-in toward the subject, shallow depth of field' },
  orbit:    { label: 'Облёт', video: 'smooth 360-degree orbit camera move around the subject' },
  handheld: { label: 'Ручная камера', video: 'handheld documentary camera, subtle natural shake, real candid moment', photo: 'candid documentary photograph, natural light, real moment' },
  slowmo:   { label: 'Слоу-мо', video: 'high frame rate slow motion, crisp details, dramatic timing', photo: 'frozen motion, fast shutter, crisp splashes and particles' },
  film:     { label: 'Плёнка 35 мм', video: 'shot on 35mm film, natural grain, soft halation, muted cinematic color grade', photo: '35mm film photograph, natural grain, soft halation, muted cinematic colors' },
  golden:   { label: 'Золотой час', video: 'golden hour sunlight, warm backlight, long shadows, gentle lens flare', photo: 'golden hour sunlight, warm backlight, long shadows, gentle lens flare' },
  noir:     { label: 'Неон-нуар', video: 'neon noir, rain-soaked street, teal and magenta neon reflections, moody contrast', photo: 'neon noir, teal and magenta neon, rain reflections, moody high contrast' },
  epic:     { label: 'Трейлер', video: 'epic movie trailer shot, anamorphic widescreen look, dramatic lighting, volumetric fog', photo: 'epic movie still, anamorphic look, dramatic lighting, volumetric fog' },
};

// Добавляет стиль к тексту пользователя. Возвращает текст для модели и подпись для истории.
export function withStyle(text, styleId, kind) {
  const s = STYLES[styleId];
  const add = s && s[kind];
  return {
    prompt: add ? `${text}. Cinematic style: ${add}.` : text,
    label: add ? `${text} · ${s.label}` : text,
  };
}

export function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

// Вход: пароль админа (APP_PASSWORD) или личный код участника из таблицы members.
// Без APP_PASSWORD приложение не работает: иначе любой с ссылкой тратил бы деньги с ключа.
export function normCode(c) {
  return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}
export function hashCode(code) {
  return createHash('sha256').update(normCode(code)).digest('hex');
}
const ALPH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPH[randomInt(ALPH.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export function adminPassword() {
  return (process.env.APP_PASSWORD || process.env.app_password || '').trim();
}

// Кто это по паролю или коду: { role: 'admin' } или { role: 'member', ... } или null.
export async function resolveWho(secret) {
  const expected = adminPassword();
  const got = String(secret || '').trim();
  if (expected && got && got === expected) return { role: 'admin', id: null, name: 'Админ' };
  if (got && normCode(got).length === 8) {
    try {
      const rows = await sbRest(`members?code_hash=eq.${hashCode(got)}&active=is.true&select=*`);
      if (rows[0]) return { role: 'member', id: rows[0].id, name: rows[0].name, member: rows[0] };
    } catch { /* таблицы members ещё нет — значит, только админ */ }
  }
  return null;
}

export async function auth(req, res, { admin = false } = {}) {
  if (!adminPassword()) {
    send(res, 500, { error: 'В Vercel не задан APP_PASSWORD. Добавь его в Environment Variables и сделай Redeploy.' });
    return null;
  }
  const who = await resolveWho(req.headers['x-app-password']);
  if (!who) { send(res, 401, { error: 'Неверный пароль или код' }); return null; }
  if (admin && who.role !== 'admin') { send(res, 403, { error: 'Это может только админ' }); return null; }
  return who;
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Чьи записи видит этот человек: участник — свои, админ — свои (без member_id).
export function ownerFilter(who) {
  return who.id ? `member_id=eq.${who.id}` : 'member_id=is.null';
}
export function owns(who, row) {
  return (row.member_id ?? null) === (who.id ?? null);
}

// Лимиты трат участников (админ ограничен только лимитом ключа OpenRouter).
export async function reserve(who, amount) {
  if (who.role !== 'member') return true;
  const ok = await sbRest('rpc/kadr_reserve', { method: 'POST', body: JSON.stringify({ p_member: who.id, p_amount: amount }) });
  return ok === true;
}
export async function addSpent(memberId, delta) {
  if (!memberId || !delta) return;
  try {
    await sbRest('rpc/kadr_add_spent', { method: 'POST', body: JSON.stringify({ p_member: memberId, p_delta: delta }) });
  } catch { /* не мешаем основному ответу */ }
}
export function leftOf(member) {
  return Math.max(0, Number(member.limit_usd) - Number(member.spent_usd));
}

function need(name) {
  // Принимаем и имя в нижнем регистре, и пробелы по краям.
  const v = (process.env[name] || process.env[name.toLowerCase()] || '').trim();
  if (!v) throw new Error(`В Vercel не задан ${name}`);
  return v;
}

// ---------- OpenRouter ----------
function orHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${need('OPENROUTER_API_KEY')}`,
    'X-Title': 'Kadr',
    ...extra,
  };
}

async function orJson(path, init = {}) {
  const r = await fetch(OR_BASE + path, { ...init, headers: orHeaders(init.headers) });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!r.ok) {
    const msg = data?.error?.message || data?.error || data?.raw || `OpenRouter ответил ${r.status}`;
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = r.status;
    throw err;
  }
  return data;
}

export function orSubmit(body) {
  return orJson('/videos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function orJob(jobId) {
  return orJson(`/videos/${encodeURIComponent(jobId)}`);
}

export async function orDownload(url) {
  const full = url.startsWith('http') ? url : OR_BASE.replace(/\/api\/v1$/, '') + url;
  const r = await fetch(full, { headers: orHeaders() });
  if (!r.ok) throw new Error(`Не получилось скачать видео (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

export function orImage(body) {
  return orJson('/images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function orChat(body, signal) {
  return orJson('/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
}

export function orKeyInfo() {
  return orJson('/key');
}

// ---------- Replicate (только замена человека) ----------
const REP_BASE = 'https://api.replicate.com/v1';

async function repJson(path, init = {}) {
  const r = await fetch(REP_BASE + path, {
    ...init,
    headers: { Authorization: `Bearer ${need('REPLICATE_API_TOKEN')}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!r.ok) {
    const msg = data?.detail || data?.error || data?.raw || `Replicate ответил ${r.status}`;
    const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
    err.status = r.status === 402 ? 402 : 500;
    if (r.status === 402) err.message = `На Replicate закончились деньги: пополни баланс. ${err.message}`;
    throw err;
  }
  return data;
}

export function repSubmit(model, input) {
  return repJson(`/models/${model}/predictions`, { method: 'POST', body: JSON.stringify({ input }) });
}

export function repGet(id) {
  return repJson(`/predictions/${encodeURIComponent(id)}`);
}

// Файлы с replicate.delivery обычно открываются без ключа; если нет — пробуем с ключом.
export async function repDownload(url) {
  let r = await fetch(url);
  if (r.status === 401 || r.status === 403) r = await fetch(url, { headers: { Authorization: `Bearer ${need('REPLICATE_API_TOKEN')}` } });
  if (!r.ok) throw new Error(`Не получилось скачать видео с Replicate (${r.status})`);
  return Buffer.from(await r.arrayBuffer());
}

// Replicate: starting | processing | succeeded | failed | canceled → статусы Кадра.
export function repStatus(s) {
  return { starting: 'queued', processing: 'in_progress', succeeded: 'completed', failed: 'failed', canceled: 'cancelled' }[s] || 'pending';
}

// ---------- Supabase (REST и Storage без SDK) ----------
const BUCKET = 'media';

function sbHeaders(extra = {}) {
  const key = need('SUPABASE_SECRET_KEY');
  const h = { apikey: key, ...extra };
  // Старые ключи (service_role) — это JWT, их передают и в Authorization.
  if (key.startsWith('eyJ')) h.Authorization = `Bearer ${key}`;
  return h;
}

// Берём только адрес проекта: https://xxxx.supabase.co, даже если вставили с /rest/v1/.
function sbUrl() {
  const raw = need('SUPABASE_URL');
  try {
    return new URL(raw.startsWith('http') ? raw : `https://${raw}`).origin;
  } catch {
    throw new Error('SUPABASE_URL должен выглядеть так: https://xxxx.supabase.co');
  }
}

export const VERSION = 'v20'; // менять вместе с APP_VERSION в app.js

export async function sbRest(path, init = {}) {
  const url = `${sbUrl()}/rest/v1/${path}`;
  const r = await fetch(url, {
    ...init,
    headers: sbHeaders({ 'Content-Type': 'application/json', Prefer: 'return=representation', ...init.headers }),
  });
  const text = await r.text();
  if (!r.ok) {
    // Показываем адрес без ключей, чтобы было видно, куда ушёл запрос.
    const u = new URL(url);
    throw new Error(`Supabase ${r.status} (${VERSION}, ${u.host}${u.pathname}): ${text || ''}`);
  }
  return text ? JSON.parse(text) : null;
}

export async function dbInsert(row) {
  const rows = await sbRest('videos', { method: 'POST', body: JSON.stringify(row) });
  return rows[0];
}

// Обновить, только если запись ещё не завершена. Возвращает строку или null (если её уже закрыли).
export async function dbCloseOnce(id, patch) {
  const rows = await sbRest(`videos?id=eq.${encodeURIComponent(id)}&status=not.in.(completed,failed,cancelled,expired)`, {
    method: 'PATCH', body: JSON.stringify(patch),
  });
  return rows[0] || null;
}

export async function dbUpdate(id, patch) {
  const rows = await sbRest(`videos?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  return rows[0];
}

export async function dbGet(id) {
  const rows = await sbRest(`videos?id=eq.${encodeURIComponent(id)}&select=*`);
  return rows[0] || null;
}

export async function dbList(who, limit = 60) {
  try {
    return await sbRest(`videos?select=*&${ownerFilter(who)}&order=created_at.desc&limit=${limit}`);
  } catch (e) {
    // До миграции 002 колонки member_id нет — тогда админ видит всё.
    if (who.role === 'admin' && /member_id/.test(e.message)) return sbRest(`videos?select=*&order=created_at.desc&limit=${limit}`);
    throw e;
  }
}

export async function dbDelete(id) {
  return sbRest(`videos?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function storagePut(path, buffer, contentType) {
  const r = await fetch(`${sbUrl()}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: sbHeaders({ 'Content-Type': contentType, 'x-upsert': 'true' }),
    body: buffer,
  });
  if (!r.ok) throw new Error(`Supabase Storage: ${await r.text()}`);
  return `${sbUrl()}/storage/v1/object/public/${BUCKET}/${path}`;
}

// Ссылка, по которой браузер сам кладёт большой файл в хранилище: через Vercel больше 4.5 МБ не пройдёт.
export async function storageSignUpload(path) {
  const r = await fetch(`${sbUrl()}/storage/v1/object/upload/sign/${BUCKET}/${path}`, {
    method: 'POST',
    headers: sbHeaders({ 'Content-Type': 'application/json' }),
    body: '{}',
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase Storage: ${text}`);
  const { url } = JSON.parse(text);
  return {
    upload_url: `${sbUrl()}/storage/v1${url}`,
    public_url: `${sbUrl()}/storage/v1/object/public/${BUCKET}/${path}`,
  };
}

export async function storageRemove(paths) {
  if (!paths.length) return;
  await fetch(`${sbUrl()}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: sbHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefixes: paths }),
  });
}

export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
