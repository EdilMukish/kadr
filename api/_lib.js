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

// Модели для фото. Цены — OpenRouter /api/v1/images (19 дек 2026), примерные; точная цена приходит в ответе.
export const IMAGE_MODELS = {
  'bytedance-seed/seedream-5-5': { label: 'Seedream 5.5', resolution: '2K' },
  'google/gemini-3.1-flash-image': { label: 'Nano Banana 2', resolution: '1K' },
  'x-ai/grok-imagine-image-2.0': { label: 'Grok Imagine', resolution: '1K' },
};
export const IMAGE_ASPECTS = ['9:16', '3:4', '1:1', '16:9'];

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

export function orImage(body) {
  return orJson('/images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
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

export const VERSION = 'v8'; // менять вместе с APP_VERSION в app.js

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
