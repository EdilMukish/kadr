// Основные действия Кадра. Их вызывают и сайт (api/*.js), и коннектор для Claude (api/mcp.js).
import { randomUUID } from 'node:crypto';
import {
  MODELS, ASPECTS, IMAGE_MODELS, IMAGE_ASPECTS, STYLES, HttpError,
  SWAP_MODEL, SWAP_PRICES, SWAP_MAX_SEC, SWAP_MAX_MB, SWAP_TYPES, EDIT_MODEL, EDIT_PRICE, EDIT_MAX_SEC,
  withStyle, orSubmit, orJob, orDownload, orImage, orChat,
  repSubmit, repGet, repDownload, repStatus,
  dbInsert, dbGet, dbCloseOnce, dbUpdate, storagePut, storageSignUpload, reserve, addSpent, leftOf, owns,
} from './_lib.js';

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const DONE = ['completed', 'failed', 'cancelled', 'expired'];
const MAX_PROMPT = 2000; // то же число в app.js

// Длинный текст не режем молча: иначе платишь за ролик по обрывку сценария.
function readPrompt(value) {
  const text = String(value || '').trim();
  if (text.length > MAX_PROMPT) {
    throw new HttpError(400, `В описании ${text.length} знаков, помещается ${MAX_PROMPT}. Оставь одну сцену. Ничего не потрачено.`);
  }
  return text;
}

async function uploadDataUrl(dataUrl) {
  const m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw new HttpError(400, 'Фото должно быть JPG, PNG или WebP');
  const buf = Buffer.from(m[3], 'base64');
  if (buf.length > 4 * 1024 * 1024) throw new HttpError(413, 'Фото слишком большое');
  return storagePut(`inputs/${randomUUID()}.${m[2] === 'jpeg' ? 'jpg' : m[2]}`, buf, m[1]);
}

// Картинку можно дать как dataURL (с сайта) или как https-ссылку (из Claude).
async function imageInput(body) {
  if (body.image) return uploadDataUrl(body.image);
  if (body.image_url) {
    if (!/^https:\/\/\S+$/i.test(body.image_url)) throw new HttpError(400, 'Ссылка на фото должна начинаться с https://');
    return body.image_url;
  }
  return null;
}

export function videoQuote(body) {
  const model = MODELS[body.model] ? body.model : 'alibaba/wan-3.0';
  const m = MODELS[model];
  const duration = Math.min(m.max, Math.max(m.min, Math.round(Number(body.duration) || 5)));
  return { model, duration, price: Math.round(m.perSec * duration * 100) / 100 };
}

export function photoQuote(body) {
  const model = IMAGE_MODELS[body.model] ? body.model : 'bytedance-seed/seedream-5-5';
  return { model, price: IMAGE_MODELS[model].price };
}

async function hold(who, amount, what) {
  if (!(await reserve(who, amount))) {
    throw new HttpError(402, `Не хватает лимита: ${what} стоит около $${amount.toFixed(2)}, осталось $${leftOf(who.member).toFixed(2)}.`);
  }
  return who.role === 'member' ? amount : 0;
}

export async function createVideo(who, body) {
  const prompt = readPrompt(body.prompt);
  const { model, duration, price: estimate } = videoQuote(body);
  const aspect = ASPECTS.includes(body.aspect) ? body.aspect : '9:16';
  if (!prompt && !body.image && !body.image_url) throw new HttpError(400, 'Опиши идею для видео');

  let reserved = await hold(who, estimate, 'ролик');
  try {
    const imageUrl = await imageInput(body);
    const mode = imageUrl ? 'image' : 'idea';
    const base = prompt || 'Оживи это фото: плавное естественное движение, кинематографичная камера';
    const styled = withStyle(base, body.style, 'video');
    const request = { model, prompt: styled.prompt, duration, resolution: '720p' };
    if (imageUrl && MODELS[model].imageAs === 'reference') {
      request.input_references = [{ type: 'image_url', image_url: { url: imageUrl } }];
      request.aspect_ratio = aspect;
    } else if (imageUrl) {
      request.frame_images = [{ type: 'image_url', image_url: { url: imageUrl }, frame_type: 'first_frame' }];
    } else {
      request.aspect_ratio = aspect;
    }
    const job = await orSubmit(request);
    const row = await dbInsert({
      mode, prompt: body.style ? styled.label : prompt, model, duration, aspect: request.aspect_ratio || null,
      image_url: imageUrl, job_id: job.id, status: job.status || 'pending',
      ...(who.id ? { member_id: who.id, estimate } : {}),
    });
    reserved = 0;
    return row;
  } finally {
    if (reserved) await addSpent(who.id, -reserved);
  }
}

export async function createPhoto(who, body, extra = {}) {
  const prompt = readPrompt(body.prompt);
  if (!prompt) throw new HttpError(400, 'Опиши, что должно быть на фото');
  const { model, price: estimate } = photoQuote(body);
  const aspect = IMAGE_ASPECTS.includes(body.aspect) ? body.aspect : '3:4';

  let reserved = await hold(who, estimate, extra.what || 'фото');
  try {
    const refUrl = await imageInput(body);
    if (extra.needRef && !refUrl) throw new HttpError(400, 'Добавь своё фото: лицо и причёска берутся с него');
    const styled = withStyle(prompt, body.style, 'photo');
    if (extra.label) styled.label = extra.label;
    const request = { model, prompt: styled.prompt, aspect_ratio: aspect, resolution: IMAGE_MODELS[model].resolution, n: 1 };
    if (refUrl) request.input_references = [{ type: 'image_url', image_url: { url: refUrl } }];

    const out = await orImage(request);
    const item = out?.data?.[0];
    if (!item?.b64_json) throw new Error('Модель не вернула картинку. Попробуй другое описание.');
    const type = item.media_type || 'image/png';
    const url = await storagePut(`images/${randomUUID()}.${EXT[type] || 'png'}`, Buffer.from(item.b64_json, 'base64'), type);

    const cost = out.usage?.cost ?? null;
    const row = await dbInsert({
      mode: 'photo', prompt: styled.label, model, duration: null, aspect,
      image_url: refUrl, job_id: null, status: 'completed', video_url: url, cost,
      ...(who.id ? { member_id: who.id, estimate } : {}),
    });
    if (reserved && cost != null) await addSpent(who.id, cost - reserved);
    reserved = 0;
    return row;
  } finally {
    if (reserved) await addSpent(who.id, -reserved);
  }
}

// ---------- Лист персонажа ----------
// Одно фото 16:9: спереди (лицо размыто), со спины, крупный план лица. Лицо и причёска — с фото человека.
// Потом лист идёт референсом для кадров и первым кадром для видео, чтобы герой не менялся.
export const SHEET_MODEL = 'google/gemini-3.1-flash-image';
export const SHEET_GENDERS = { man: 'man', woman: 'woman', person: 'person' };
const DEFAULT_BUILD = 'a lean, athletic build';

export function sheetQuote(body) {
  return photoQuote({ model: IMAGE_MODELS[body.model] ? body.model : SHEET_MODEL });
}

export function sheetPrompt({ outfit, gender, build } = {}) {
  const who = SHEET_GENDERS[gender] || 'man';
  const clothes = String(outfit || '').trim().replace(/[.\s]+$/, '').slice(0, 400);
  const body = String(build || '').trim().replace(/[.\s]+$/, '').slice(0, 120) || DEFAULT_BUILD;
  return [
    `The attached reference image is the single source of truth for this ${who}'s face and hair: the same facial structure, brows, eyes, nose, lips, skin tone, any facial hair, and hairline, a full likeness match, and the same hair exactly as styled there.`,
    'Create a horizontal three-panel photographic character sheet on a plain neutral mid-grey studio backdrop with a soft floor, lit from the front by soft, even, diffused studio light, the same in all three panels, cinematic live-action realism, natural skin texture, subtle grain.',
    `A ${who} with ${body}. The ${who} wears ${clothes}.`,
    'Left panel: a full-length front view from head to shoes, standing straight, arms relaxed, empty hands, the face area softly blurred into a smooth skin-tone blur, the hair visible above it.',
    'Centre panel: a full-length rear view from head to shoes, seen squarely from behind.',
    'Right panel: a large, tight head-and-shoulders portrait filling the panel, the same face and hair as the attached reference image, calm and neutral, eyes to the camera.',
    "The right panel holds the sheet's only clear face. The garments, colours and shoes stay identical across all three views.",
  ].join(' ');
}

export async function createSheet(who, body) {
  const outfit = String(body.outfit || '').trim();
  if (!outfit) throw new HttpError(400, 'Опиши одежду: например, чёрный смокинг и белая рубашка');
  const { model } = sheetQuote(body);
  return createPhoto(who, {
    prompt: sheetPrompt({ outfit, gender: body.gender, build: body.build }),
    model, aspect: '16:9', image: body.image, image_url: body.image_url,
  }, { label: `Лист персонажа · ${outfit.slice(0, 200)}`, needRef: true, what: 'лист персонажа' });
}

// ---------- Замена человека в готовом видео ----------
// Как в VeoSeeBot: видео → «Найти людей» → к каждому своё фото → то же видео с другими людьми.
// Звук и губы — из исходного видео. Модель: P-Video-Replace (Replicate), до 3 фото за раз.
const round2 = (n) => Math.round(n * 100) / 100;

// target: 'person' (по умолчанию) или 'object' — замена предмета другой моделью.
export function swapQuote(body) {
  const object = body.target === 'object';
  const resolution = object ? 'edit' : SWAP_PRICES[body.resolution] ? body.resolution : '720p';
  const raw = Number(body.duration);
  if (!(raw > 0)) throw new HttpError(400, 'Нужна длина видео в секундах');
  const duration = Math.max(1, Math.ceil(raw - 0.1)); // 10.05 сек считаем как 10
  const max = object ? EDIT_MAX_SEC : SWAP_MAX_SEC;
  if (duration > max) {
    throw new HttpError(400, `Видео ${duration} сек, для замены ${object ? 'предмета' : 'человека'} помещается до ${max}. Обрежь его и загрузи снова. Ничего не потрачено.`);
  }
  const perSec = object ? EDIT_PRICE : SWAP_PRICES[resolution];
  return { model: object ? EDIT_MODEL : SWAP_MODEL, target: object ? 'object' : 'person', resolution, duration, price: round2(perSec * duration) };
}

// Промпт для замены предмета. Слова автора переводим на английский дешёвой моделью; не вышло — оставляем как есть.
async function objectPrompt(what, to, hasPhoto) {
  let w = what; let t = to;
  if (/[а-яёәғқңөұүһі]/i.test(what + to)) {
    try {
      const out = await orChat({
        models: TEXT_MODELS, temperature: 0, max_tokens: 200, response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: `Translate both phrases to short natural English. Return JSON {"what": "...", "to": "..."} only.\nwhat: ${what}\nto: ${to}` }],
      });
      const r = parseJson(out?.choices?.[0]?.message?.content || '');
      if (r.what) w = String(r.what).slice(0, 200);
      if (r.to) t = String(r.to).slice(0, 200);
    } catch { /* модель понимает и по-русски, просто хуже */ }
  }
  return [
    `Replace the ${w} with ${t}${hasPhoto ? ', looking exactly like the object in reference image 1' : ''}.`,
    'This is the only change. Keep the hands, their grip and movement, the people, their faces and lip movement, the lighting, the camera movement, the background and the audio exactly as in the source video.',
  ].join(' ');
}

// Ссылка для загрузки видео прямо из браузера в хранилище.
export async function swapUpload(who, body) {
  const ext = SWAP_TYPES[body.type];
  if (!ext) throw new HttpError(400, 'Видео должно быть MP4 или MOV');
  const size = Number(body.size) || 0;
  if (size > SWAP_MAX_MB * 1024 * 1024) throw new HttpError(413, `Видео больше ${SWAP_MAX_MB} МБ. Обрежь или сожми его.`);
  return storageSignUpload(`inputs/${randomUUID()}.${ext}`);
}

// Бесплатно не бывает, но дёшево: одна картинка-кадр в лёгкую модель, доли цента.
const VISION_MODELS = ['google/gemini-3.5-flash-lite', 'google/gemini-3.1-flash-lite', 'google/gemini-2.5-flash-lite'];
const PEOPLE_ESTIMATE = 0.01;

export async function findPeople(who, body) {
  const m = /^data:image\/(png|jpeg|webp);base64,/.exec(body.frame || '');
  if (!m || body.frame.length > 3 * 1024 * 1024) throw new HttpError(400, 'Нужен кадр из видео (JPG до 2 МБ)');
  let reserved = await hold(who, PEOPLE_ESTIMATE, 'поиск людей');
  try {
    const task = [
      'Find every person clearly visible in this video frame (ignore people in posters, photos or screens).',
      'Return JSON only: {"people": [{"look": "short Russian description: gender, hair, clothes, 4–8 words", "look_en": "the same in English", "where": "left | center | right | foreground | background", "box_2d": [ymin, xmin, ymax, xmax]}]}',
      'box_2d covers the person\'s head and upper body, coordinates normalized to 0–1000. Order people from left to right. At most 5 people. If nobody is visible, return {"people": []}.',
    ].join('\n');
    const out = await orChat({
      models: VISION_MODELS,
      messages: [{ role: 'user', content: [{ type: 'text', text: task }, { type: 'image_url', image_url: { url: body.frame } }] }],
      response_format: { type: 'json_object' }, temperature: 0.1, max_tokens: 800, usage: { include: true },
    });
    const data = parseJson(out?.choices?.[0]?.message?.content || '');
    const people = (Array.isArray(data.people) ? data.people : []).slice(0, 5).map((p) => ({
      look: String(p.look || 'Человек').slice(0, 80),
      look_en: String(p.look_en || p.look || 'person').slice(0, 120),
      where: ['left', 'center', 'right', 'foreground', 'background'].includes(p.where) ? p.where : null,
      box: Array.isArray(p.box_2d) && p.box_2d.length === 4 && p.box_2d.every((x) => Number.isFinite(Number(x)))
        ? p.box_2d.map((x) => Math.min(1000, Math.max(0, Number(x)))) : null,
    }));
    const cost = out?.usage?.cost ?? null;
    if (reserved) await addSpent(who.id, (cost ?? PEOPLE_ESTIMATE) - reserved);
    reserved = 0;
    return { people, cost, used: out?.model || null };
  } finally {
    if (reserved) await addSpent(who.id, -reserved);
  }
}

const WHERE_EN = { left: 'on the left', center: 'in the center', right: 'on the right', foreground: 'in the foreground', background: 'in the background' };

export function swapInstruction(people, extra = '') {
  const lines = people.map((p, i) => {
    const who = String(p.look_en || p.look || '').trim();
    const where = WHERE_EN[p.where] || '';
    const target = who ? `the ${who}${where ? ` ${where}` : ''}` : (people.length === 1 ? 'the main person' : `person ${i + 1}${where ? ` ${where}` : ''}`);
    return `Replace ${target} with the person from reference image ${i + 1}, matching their face and hair exactly.`;
  });
  return [
    ...lines,
    people.length ? 'Everyone else stays exactly as in the source video.' : '',
    String(extra || '').trim().slice(0, 600),
    'Keep the original motion, timing, camera, framing, lighting, background, lip movement and audio exactly as in the source video.',
  ].filter(Boolean).join(' ');
}

// people: [{ image (dataURL) | image_url, look, look_en, where }] — только те, кого меняем, до 3.
export async function createSwap(who, body) {
  const q = swapQuote(body);
  const videoUrl = String(body.video_url || '');
  if (!/^https:\/\/\S+$/i.test(videoUrl)) throw new HttpError(400, 'Нужна https-ссылка на видео');
  if (q.target === 'object') return createObjectSwap(who, body, q, videoUrl);
  const people = (Array.isArray(body.people) ? body.people : []).filter((p) => p && (p.image || p.image_url));
  if (!people.length) throw new HttpError(400, 'Добавь фото того, кто появится в видео');
  if (people.length > 3) throw new HttpError(400, 'За один раз можно заменить до трёх человек');

  let reserved = await hold(who, q.price, 'замена человека');
  try {
    const images = [];
    for (const p of people) images.push(await imageInput(p));
    const instruction = swapInstruction(people, body.instruction);
    const job = await repSubmit(SWAP_MODEL, {
      video: videoUrl, images, instruction_prompt: instruction, resolution: q.resolution, save_audio: true,
    });
    const names = people.map((p) => String(p.look || '').trim()).filter(Boolean).join(', ');
    const row = await dbInsert({
      mode: 'swap', prompt: `Замена человека${names ? ` · ${names}` : ''}`.slice(0, 300),
      model: SWAP_MODEL, duration: q.duration, aspect: null,
      image_url: images[0], job_id: `rep:${q.resolution}:${job.id}`, status: repStatus(job.status),
      ...(who.id ? { member_id: who.id, estimate: q.price } : {}),
    });
    reserved = 0;
    return row;
  } finally {
    if (reserved) await addSpent(who.id, -reserved);
  }
}

// body: { what, to, image | image_url (фото нового предмета, по желанию) }
async function createObjectSwap(who, body, q, videoUrl) {
  const what = String(body.what || '').trim().slice(0, 200);
  const to = String(body.to || '').trim().slice(0, 200);
  if (!what || !to) throw new HttpError(400, 'Напиши, что в видео заменить и на что');
  let reserved = await hold(who, q.price, 'замена предмета');
  try {
    const photo = await imageInput(body);
    const prompt = await objectPrompt(what, to, !!photo);
    const input = { video: videoUrl, prompt, save_audio: true };
    if (photo) input.images = [photo];
    const job = await repSubmit(EDIT_MODEL, input);
    const row = await dbInsert({
      mode: 'swap', prompt: `Замена предмета · ${what} → ${to}`.slice(0, 300),
      model: EDIT_MODEL, duration: q.duration, aspect: null,
      image_url: photo, job_id: `rep:edit:${job.id}`, status: repStatus(job.status),
      ...(who.id ? { member_id: who.id, estimate: q.price } : {}),
    });
    reserved = 0;
    return row;
  } finally {
    if (reserved) await addSpent(who.id, -reserved);
  }
}

async function refreshSwap(row) {
  const [, resolution, id] = row.job_id.split(':');
  const job = await repGet(id);
  if (job.status === 'succeeded') {
    const src = Array.isArray(job.output) ? job.output[0] : job.output;
    if (!src) throw new Error('Видео готово, но ссылки на файл нет');
    const buf = await repDownload(src);
    const videoUrl = await storagePut(`videos/${row.id}.mp4`, buf, 'video/mp4');
    const perSec = resolution === 'edit' ? EDIT_PRICE : (SWAP_PRICES[resolution] || SWAP_PRICES['720p']);
    const cost = round2(perSec * Number(row.duration || 0));
    const closed = await dbCloseOnce(row.id, { status: 'completed', video_url: videoUrl, cost });
    if (closed && row.member_id) await addSpent(row.member_id, cost - Number(row.estimate || 0));
    return closed || dbGet(row.id);
  }
  const status = repStatus(job.status);
  if (DONE.includes(status)) {
    const err = job.error || 'Замена не удалась';
    const closed = await dbCloseOnce(row.id, { status, error: typeof err === 'string' ? err : JSON.stringify(err) });
    if (closed && row.member_id) await addSpent(row.member_id, -Number(row.estimate || 0));
    return closed || dbGet(row.id);
  }
  if (status !== row.status) return dbUpdate(row.id, { status });
  return row;
}

export async function refreshStatus(who, id) {
  const row = await dbGet(id);
  if (!row || !owns(who, row)) throw new HttpError(404, 'Не нашёл это видео');
  if (DONE.includes(row.status) || !row.job_id) return row;
  if (row.job_id.startsWith('rep:')) return refreshSwap(row);

  const job = await orJob(row.job_id);
  if (job.status === 'completed') {
    const src = (job.unsigned_urls && job.unsigned_urls[0]) || (job.urls && job.urls[0]);
    if (!src) throw new Error('Видео готово, но ссылки на файл нет');
    const buf = await orDownload(src);
    const videoUrl = await storagePut(`videos/${row.id}.mp4`, buf, 'video/mp4');
    const cost = job.usage?.cost ?? null;
    const closed = await dbCloseOnce(row.id, { status: 'completed', video_url: videoUrl, cost });
    // Точная цена вместо примерной — только один раз.
    if (closed && row.member_id && cost != null) await addSpent(row.member_id, cost - Number(row.estimate || 0));
    return closed || dbGet(row.id);
  }
  if (DONE.includes(job.status)) {
    const err = job.error?.message || job.error || 'Генерация не удалась';
    const closed = await dbCloseOnce(row.id, { status: job.status, error: typeof err === 'string' ? err : JSON.stringify(err) });
    // Не получилось — возвращаем участнику зарезервированное.
    if (closed && row.member_id) await addSpent(row.member_id, -Number(row.estimate || 0));
    return closed || dbGet(row.id);
  }
  if (job.status && job.status !== row.status) return dbUpdate(row.id, { status: job.status });
  return row;
}

// ---------- Бесплатная проверка промпта (те же правила, что подсказки на сайте) ----------
const W = (src) => new RegExp(src.replace(/<</g, '(?<![\\p{L}])').replace(/>>/g, '(?![\\p{L}])'), 'iu');
const RX = {
  act: W('[а-яё]{2,}(ет|ит|ут|ют|ат|ят|ется|ится|ются|утся|ёт)>>|<<\\w+ing>>|<<(runs?|walks?|jumps?|flies|moves?|turns?|smiles?|spins?|falls?)>>'),
  where: W('<<(в|во|на|среди|над|под|у|возле|около|in|on|at|inside|above|over)\\s+\\p{L}{3,}|горы|горах|город|улиц|лес|море|пляж|студи|парк|mountain|city|street|forest|beach|studio|park'),
  cam: W('камер|дрон|наезд|облёт|облет|крупн|общий план|средний план|ракурс|панорам|следом|сверху|снизу|camera|drone|close-?up|wide shot|dolly|orbit|tracking|<<pan>>|zoom|<<pov>>|handheld|aerial'),
  light: W('свет|закат|рассвет|золот|неон|ноч|солн|тен[ьи]|туман|утр|вечер|сумер|light|sunset|sunrise|golden|neon|night|<<sun|shadow|<<fog|backlit|dusk|dawn'),
  steps: new RegExp('(?<![\\p{L}])(потом|затем|после этого|then|after that|next)(?![\\p{L}])', 'giu'),
  text: W('надпис|<<текст|логотип|<<text>>|<<logo>>'),
};

export function checkPrompt({ text = '', kind = 'video', duration = 5, style = null } = {}) {
  const t = String(text).trim();
  const words = t ? t.split(/\s+/).length : 0;
  const has = {
    subject: words >= 3,
    action: RX.act.test(t),
    place: RX.where.test(t),
    camera: ['drone', 'pushin', 'orbit', 'handheld'].includes(style) || RX.cam.test(t),
    light: ['golden', 'noir', 'film', 'epic'].includes(style) || RX.light.test(t),
  };
  const missing = Object.entries({ subject: 'кто или что в кадре', action: 'действие', place: 'место', camera: 'движение камеры', light: 'свет' })
    .filter(([k]) => !has[k]).map(([, v]) => v);
  const steps = (t.match(RX.steps) || []).length;
  const warnings = [];
  if (words < 5) warnings.push('Слишком коротко: модель додумает сама, и часто приходится переделывать.');
  if (words > 90) warnings.push('Длинно: после 60–70 слов модели теряют детали.');
  if (kind !== 'photo' && steps >= 1 && duration <= 5) warnings.push('Для 5 секунд хватит одного действия: убери «потом» или возьми 10 сек.');
  if (kind !== 'photo' && steps >= 2) warnings.push('Несколько сцен в одном ролике модели путают: лучше разбить на сцены.');
  if (RX.text.test(t)) warnings.push('Надписи модели часто искажают: текст лучше добавить при монтаже.');
  return { words, has, missing, warnings, ready: !missing.length && !warnings.length };
}

// ---------- Помощник по промптам (дешёвая текстовая модель) ----------
// Сначала бесплатные модели OpenRouter (у них лимит запросов), при отказе — дешёвые платные.
const FREE_MODELS = ['z-ai/glm-5.3:free', 'nvidia/nemotron-3.5-lightning:free', 'openrouter/free'];
const TEXT_MODELS = ['deepseek/deepseek-v4.1-flash-1214', 'mistralai/mistral-5-flash', 'meta/muse-ember-1.1'];
const FREE_TIMEOUT_MS = 25000;
const ASSIST_ESTIMATE = 0.01; // резерв для участника; реальная цена обычно меньше $0.002

const GUIDE = [
  'Ты — режиссёр и промпт-инженер для генерации ИИ-видео и фото. Пишешь для начинающего автора, по-русски, коротко и по делу.',
  'Модели видео (цены при 720p):',
  '- alibaba/wan-3.0 — Wan 3.0, $0.10/сек, 2–30 сек, лучше всех держит фото как первый кадр.',
  '- alibaba/happywan — HappyWan, $0.10/сек, до 45 сек одним дублем.',
  '- meta/muse-video-2 — Muse 2, $0.08/сек, 4–30 сек, сама делает звук; фото берёт только как образец.',
  'Модели фото: bytedance-seed/seedream-5-5 (~$0.035), x-ai/grok-imagine-image-2.0 (~$0.05), google/gemini-3.1-flash-image (~$0.08, лучше всех правит по фото-образцу).',
  'Правила хорошего промпта: один главный объект, одно понятное действие на каждые ~5 сек, место, движение камеры, свет, настроение, стиль. 30–60 слов. Без надписей и логотипов в кадре. Конкретные детали вместо общих слов ("красивый").',
  'Как экономить: сначала короткий тест 5 сек, потом длинная версия; не просить в одном ролике несколько сцен; выбирать самую дешёвую модель, которая подходит.',
  'Промпт для модели пиши на английском (модели понимают его лучше), а пояснение — на русском.',
  'Отвечай только JSON без пояснений вокруг.',
].join('\n');

function improveTask(b) {
  const photo = b.kind === 'photo';
  const modeText = b.mode === 'image'
    ? 'видео из фото (фото = первый кадр, опиши только движение и камеру)'
    : photo ? 'новое фото' : 'видео из идеи';
  return [
    `Улучши промпт для ${photo ? 'фото' : 'видео'}. Режим: ${modeText}.`,
    `Сейчас выбрано: модель ${b.model || '—'}, длина ${b.duration || '—'} сек, стиль ${b.style || 'нет'}.`,
    `Текст автора: «${b.text}»`,
    'Верни JSON:',
    '{"prompt_en": "готовый промпт на английском, 30–60 слов",',
    ' "prompt_ru": "то же по-русски, коротко",',
    ' "tips": ["2–4 коротких совета, что было не так и как сэкономить"],',
    photo ? ' "model": "id модели фото",' : ' "model": "id модели видео", "duration": число секунд,',
    ` "why": "одна фраза, почему такая модель${photo ? '' : ' и длина'}"}`,
  ].join('\n');
}

function scriptTask(b) {
  const total = Math.min(60, Math.max(5, Number(b.total) || 15));
  return [
    `Разбей идею на короткий сценарий из отдельных роликов общей длиной около ${total} сек. Каждая сцена — отдельная генерация 5–10 сек, одно действие, свой ракурс камеры. Сцены должны складываться в историю и сохранять одного и того же героя и стиль. Держи дугу истории: хук, контекст, напряжение, поворот, развязка; если сцен меньше пяти, оставь хук, поворот и развязку.`,
    `Идея автора: «${b.text}»`,
    'Верни JSON:',
    '{"shots": [{"title": "2–4 слова по-русски", "beat": "хук | контекст | напряжение | поворот | развязка", "prompt_en": "промпт на английском, 25–50 слов, герой описан одинаково во всех сценах", "prompt_ru": "тот же промпт по-русски со всеми деталями: автор правит его и отправляет в модель", "duration": 5 или 10}],',
    ' "tips": ["2–3 совета, как снять это дешевле и лучше"]}',
  ].join('\n');
}

function parseJson(text) {
  try { return JSON.parse(text); } catch {}
  const m = /\{[\s\S]*\}/.exec(text || '');
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  throw new Error('Помощник ответил непонятно. Попробуй ещё раз.');
}

export async function assist(who, b) {
  const text = readPrompt(b.text);
  if (!text) throw new HttpError(400, 'Напиши хотя бы пару слов идеи');
  const maxTokens = b.task === 'script' ? 3200 : 1600; // в сценарии каждая сцена на двух языках
  const task = b.task === 'script' ? scriptTask({ ...b, text }) : improveTask({ ...b, text });
  let reserved = await hold(who, ASSIST_ESTIMATE, 'помощник');
  try {
    const messages = [{ role: 'system', content: GUIDE }, { role: 'user', content: task }];
    let out = null;
    let data = null;
    // 1) Бесплатно: если модель занята, долго думает или ответ не разобрать — идём дальше.
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), FREE_TIMEOUT_MS);
      try {
        out = await orChat({ models: FREE_MODELS, messages, temperature: 0.6, max_tokens: maxTokens, usage: { include: true } }, ctl.signal);
      } finally { clearTimeout(timer); }
      data = parseJson(out?.choices?.[0]?.message?.content || '');
    } catch { out = null; data = null; }
    // 2) Запасной вариант: дешёвая платная модель (доли цента).
    if (!data) {
      out = await orChat({
        models: TEXT_MODELS, messages, response_format: { type: 'json_object' },
        temperature: 0.6, max_tokens: maxTokens, usage: { include: true },
      });
      data = parseJson(out?.choices?.[0]?.message?.content || '');
    }
    const free = /:free$/.test(out?.model || '') || out?.usage?.cost === 0;
    const cost = free ? 0 : (out?.usage?.cost ?? null);
    if (reserved) await addSpent(who.id, (cost ?? ASSIST_ESTIMATE) - reserved);
    reserved = 0;
    return { ...data, cost, free, used: out?.model || null };
  } finally {
    if (reserved) await addSpent(who.id, -reserved);
  }
}

export { STYLES };
