// Общие помощники для серверных функций (файлы с "_" Vercel не делает адресами).

const OR_BASE = process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';

// Цены и длины — из OpenRouter /api/v1/videos/models (19 дек 2026), 720p.
export const MODELS = {
  'alibaba/wan-3.0': { label: 'Wan 3.0', perSec: 0.10, min: 2, max: 30 },
  'alibaba/happywan': { label: 'HappyWan', perSec: 0.10, min: 2, max: 45 },
  // Meta Muse Video 2: со звуком, фото идёт как образец (reference), а не первый кадр.
  'meta/muse-video-2': { label: 'Muse Video 2', perSec: 0.08, min: 4, max: 30, imageAs: 'reference' },
};
export const ASPECTS = ['9:16', '1:1', '16:9'];

export function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

// Пароль обязателен: без него любой, у кого есть ссылка, тратил бы деньги с ключа.
export function checkAuth(req, res) {
  const expected = (process.env.APP_PASSWORD || process.env.app_password || '').trim();
  if (!expected) {
    send(res, 500, { error: 'В Vercel не задан APP_PASSWORD. Добавь его в Environment Variables и сделай Redeploy.' });
    return false;
  }
  const got = req.headers['x-app-password'] || '';
  if (got !== expected) {
    send(res, 401, { error: 'Неверный пароль' });
    return false;
  }
  return true;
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

export function orKeyInfo() {
  return orJson('/key');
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

export const VERSION = 'v7'; // менять вместе с APP_VERSION в app.js

async function sbRest(path, init = {}) {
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

export async function dbUpdate(id, patch) {
  const rows = await sbRest(`videos?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) });
  return rows[0];
}

export async function dbGet(id) {
  const rows = await sbRest(`videos?id=eq.${encodeURIComponent(id)}&select=*`);
  return rows[0] || null;
}

export async function dbList(limit = 60) {
  return sbRest(`videos?select=*&order=created_at.desc&limit=${limit}`);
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
