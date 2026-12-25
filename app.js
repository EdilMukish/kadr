// Кадр — клиент. Без фреймворков.
const $ = (s) => document.querySelector(s);
const APP_VERSION = 'v20'; // менять вместе с VERSION в api/_lib.js
// Видео: $ за секунду при 720p и доступные длины — из OpenRouter (19 дек 2026).
const VIDEO_MODELS = {
  'alibaba/wan-3.0': { name: 'Wan 3.0', short: 'Wan 3.0', perSec: 0.10, lengths: [5, 10, 15, 20, 30] },
  'alibaba/happywan': { name: 'HappyWan', short: 'HappyWan', perSec: 0.10, lengths: [5, 10, 15, 20, 30, 45] },
  'meta/muse-video-2': { name: 'Muse Video 2', short: 'Muse 2', perSec: 0.08, lengths: [5, 10, 15, 20, 30], aspect: true },
};
// Фото: примерная цена за одну картинку (точная пишется после генерации).
const PHOTO_MODELS = {
  'bytedance-seed/seedream-5-5': { name: 'Seedream 5.5', short: 'Seedream', price: 0.035 },
  'google/gemini-3.1-flash-image': { name: 'Nano Banana 2', short: 'Nano Banana', price: 0.07 },
  'x-ai/grok-imagine-image-2.0': { name: 'Grok Imagine', short: 'Grok', price: 0.04 },
};
// Замена человека в готовом видео (Replicate): $ за секунду готового видео.
const SWAP = { model: 'prunaai/p-video-replace', name: 'P-Video-Replace', maxSec: 30, maxMb: 50, maxPeople: 3, perSec: { '720p': 0.03, '1080p': 0.06 } };
// Замена предмета — другая модель: дороже, видео короче.
const EDIT = { model: 'prunaai/p-video-edit', name: 'P-Video-Edit', maxSec: 15, perSec: 0.045 };
const TARGETS = [['person', 'Людей'], ['object', 'Предмет']];
const MODEL_NAME = Object.fromEntries(
  [...Object.entries(VIDEO_MODELS), ...Object.entries(PHOTO_MODELS), [SWAP.model, { name: SWAP.name }], [EDIT.model, { name: EDIT.name }]].map(([k, v]) => [k, v.name]),
);
const MUSE = VIDEO_MODELS['meta/muse-video-2']; // единственная берёт фото как образец, а не как первый кадр
const VIDEO_ASPECTS = ['9:16', '1:1', '16:9'];
// Лист персонажа: всегда 16:9, по умолчанию Nano Banana (лучше держит лицо с фото).
const SHEET_GENDERS = [['man', 'Мужчина'], ['woman', 'Женщина'], ['person', 'Человек']];
const SHEET_OUTFITS = [
  'Чёрный смокинг, белая рубашка, бабочка, чёрные лакированные туфли',
  'Белый беговой лонгслив, чёрные шорты, белые кроссовки',
  'Чёрная ветровка, тёмные брюки, ботинки для хайкинга',
  'Серое пальто, чёрная водолазка, тёмные брюки, челси',
];
const PHOTO_ASPECTS = ['9:16', '3:4', '1:1', '16:9'];
// Кино-стили (тексты для модели — на сервере). photo: false — только для видео.
const STYLES = [
  { id: 'drone', label: 'Дрон', photo: false },
  { id: 'pushin', label: 'Наезд', photo: false },
  { id: 'orbit', label: 'Облёт', photo: false },
  { id: 'handheld', label: 'Ручная камера' },
  { id: 'slowmo', label: 'Слоу-мо' },
  { id: 'film', label: 'Плёнка 35 мм' },
  { id: 'golden', label: 'Золотой час' },
  { id: 'noir', label: 'Неон-нуар' },
  { id: 'epic', label: 'Трейлер' },
];
const PHOTO_IDEAS = [
  'Портрет бегуна на рассвете в горах',
  'Кроссовки на мокром асфальте, крупный план',
  'Кофе на подоконнике, утренний свет',
  'Турник во дворе, силуэт спортсмена',
];
const IDEAS = [
  'Медленный пролёт дрона, золотой час',
  'Камера плавно наезжает на лицо',
  'Лёгкий ветер: волосы и ткань двигаются',
  'Ночной город, неон, дождь',
  'Слоу-мо, брызги воды',
  'Горы, облака быстро плывут',
];
const BUSY = ['pending', 'in_progress', 'queued'];
const MAX_PROMPT = 2000; // знаков в описании, то же число в api/_core.js

const state = {
  mode: 'image',
  image: null, // dataURL
  imageUrl: null, // уже сохранённое фото (для «Повторить»)
  modelPrompt: null, // { ru, en }: в поле русский, модели уходит английский
  aspect: '9:16',
  duration: 5,
  model: 'alibaba/wan-3.0',
  photoModel: 'bytedance-seed/seedream-5-5',
  photoAspect: '3:4',
  sheetModel: 'google/gemini-3.1-flash-image',
  gender: 'man',
  swapRes: '720p',
  swapTarget: 'person', // person | object
  objPhoto: null,
  // Своё видео для замены: файл, длина, кадр для поиска людей и список людей с фото.
  swap: { file: null, src: null, duration: 0, frame: null, people: [], uploaded: null, searched: false },
  style: null,
  videos: [],
  open: null,
  timers: new Map(),
};

// ---------- Демо-режим (?demo): показывает интерфейс на примерах, ничего не тратит ----------
if (new URLSearchParams(location.search).has('demo')) {
  const now = Date.now();
  const sample = (i, extra) => ({
    id: `demo-${i}`, created_at: new Date(now - i * 3600e3).toISOString(), status: 'completed',
    video_url: '/icons/icon-1024.png', model: 'bytedance-seed/seedream-5-5', aspect: '1:1', cost: 0.035, mode: 'photo', ...extra,
  });
  const items = [
    sample(1, { prompt: 'Бегун на рассвете в горах Алматы · Золотой час' }),
    sample(2, { prompt: 'Кроссовки на мокром асфальте, крупный план · Неон-нуар' }),
    { ...sample(3, { prompt: 'Турник во дворе, камера облетает спортсмена · Облёт', mode: 'idea', model: 'alibaba/wan-3.0', duration: 5 }), status: 'in_progress', video_url: null },
    sample(4, { prompt: 'Кофе на подоконнике, утренний свет · Плёнка 35 мм' }),
  ];
  window.__kadrDemo = true;
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts) => {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return realFetch(url, opts);
    const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json' } });
    if (url.startsWith('/api/version')) return realFetch(url, opts);
    if (url === '/api/me') return J({ role: 'admin', name: 'Демо' });
    if (url === '/api/videos') return J({ videos: items });
    if (url === '/api/balance') return J({ remaining: 4.62 });
    if (url.startsWith('/api/status')) return J({ video: items[2] });
    if (url === '/api/members') return J({ members: [{ id: 'm1', name: 'Арман', limit_usd: 3, spent_usd: 1.2, active: true }] });
    return J({ error: 'Это демо: генерация отключена' }, 400);
  };
}

// ---------- API ----------
function pw() { return window.__kadrDemo ? 'demo' : (localStorage.getItem('kadr_pw') || ''); }

async function api(path, opts = {}) {
  const r = await fetch(path, {
    cache: 'no-store',
    ...opts,
    headers: { 'Content-Type': 'application/json', 'x-app-password': pw(), ...(opts.headers || {}) },
  });
  let data = {};
  try { data = await r.json(); } catch {}
  if (r.status === 401) { showLock(data.error || 'Неверный пароль или код'); throw new Error('Неверный пароль'); }
  if (!r.ok) throw new Error(friendly(data.error || `Ошибка ${r.status}`, r.status));
  return data;
}

// Участникам не нужны технические подробности сервера. Админ видит всё как есть.
const TECH = /Vercel|Supabase|POST|^Нет id$|Не поддерживается|^Ошибка \d+$/;
function friendly(msg, status) {
  if (state.role !== 'member') return msg;
  if (status >= 500 || TECH.test(msg)) return 'Что-то сломалось на сервере. Попробуй позже или напиши тому, кто дал тебе код.';
  return msg;
}

// Статус работы человеческими словами.
function failText(v) {
  const raw = v.error || v.status || '';
  const human = /cancel/i.test(raw) ? 'Генерацию отменили.' : 'Модель не справилась. Попробуй другое описание или модель.';
  return state.role === 'admin' && raw ? `${human} (${raw})` : human;
}

// ---------- Подтверждение (вместо системного confirm) ----------
function ask({ title, text = '', ok, no = 'Отмена', danger = false }) {
  const d = $('#ask');
  $('#askTitle').textContent = title;
  $('#askText').textContent = text;
  $('#askText').hidden = !text;
  $('#askOk').querySelector('span').textContent = ok;
  $('#askNo').querySelector('span').textContent = no;
  d.classList.toggle('is-danger', danger);
  d.returnValue = '';
  openDialog(d);
  return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
}

// Окна открываем модально: Esc закрывает, фокус возвращается туда, откуда открыли.
function openDialog(d) {
  const from = document.activeElement;
  d.addEventListener('close', () => { if (from && from.isConnected) from.focus(); }, { once: true });
  if (!d.open) d.showModal();
}

// ---------- Вход ----------
function showLock(msg) {
  $('#app').hidden = true;
  $('#lock').hidden = false;
  $('#lockError').hidden = !msg;
  $('#lockError').textContent = msg || '';
  setTimeout(() => $('#pw').focus(), 50);
}

$('#lockForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  localStorage.setItem('kadr_pw', $('#pw').value.trim());
  try {
    await enter();
  } catch (err) {
    if (err.message !== 'Неверный пароль') showLock(err.message);
  }
});

async function enter() {
  const me = await api('/api/me');
  state.role = me.role;
  await loadVideos();
  $('#peopleBtn').hidden = me.role !== 'admin';
  $('#lock').hidden = true;
  $('#app').hidden = false;
  loadBalance();
}

$('#logout').addEventListener('click', () => {
  localStorage.removeItem('kadr_pw');
  state.timers.forEach((t) => clearTimeout(t));
  state.timers.clear();
  $('#pw').value = '';
  forgetDraft();
  showLock();
});

// ---------- Режимы и настройки ----------
document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

const PROMPT = {
  image: ['Что происходит в кадре', 'Медленный пролёт дрона, золотой час'],
  idea: ['Опиши идею', 'Бегун на рассвете в горах Алматы, камера летит следом'],
  photo: ['Что на фото', 'Портрет бегуна на рассвете, горы Алматы на фоне'],
  sheet: ['Во что одет', 'Чёрный смокинг, белая рубашка, бабочка, чёрные туфли'],
  swap: ['', ''],
};

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.mode').forEach((b) => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on);
  });
  const photo = mode === 'photo';
  const sheet = mode === 'sheet';
  $('#genForm').classList.toggle('is-swap', mode === 'swap');
  $('#swapBlock').hidden = mode !== 'swap';
  $('#photoBlock').hidden = mode === 'idea';
  $('#photoBlock').classList.toggle('is-compact', photo);
  $('#pickTitle').textContent = photo ? 'Добавить фото-образец' : sheet ? 'Выбери своё селфи' : 'Выбери фото';
  $('#stylesBlock').hidden = sheet;
  $('#coach').hidden = sheet;
  $('#sheetHint').hidden = !sheet;
  renderIdeas();
  syncField();
  if (photo && state.style && STYLES.find((x) => x.id === state.style)?.photo === false) state.style = null;
  renderStyles();
  renderSettings();
  hideError();
}

function segHtml(items, current) {
  return items.map(([v, label]) => `<button type="button" data-v="${v}" class="${v === current ? 'is-on' : ''}" aria-pressed="${v === current}">${label}</button>`).join('');
}

// Строки настроек зависят от режима и модели.
function renderSettings() {
  const photo = state.mode === 'photo';
  $('#genderRow').hidden = state.mode !== 'sheet';
  $('#targetRow').hidden = state.mode !== 'swap';
  $('#resRow').hidden = state.mode !== 'swap' || state.swapTarget === 'object';
  if (state.mode === 'swap') {
    $('[data-name=target]').innerHTML = segHtml(TARGETS, state.swapTarget);
    $('[data-name=res]').innerHTML = segHtml(Object.keys(SWAP.perSec).map((r) => [r, r]), state.swapRes);
    paintSwapTarget();
  } else if (state.mode === 'sheet') {
    $('[data-name=model]').innerHTML = segHtml(Object.entries(PHOTO_MODELS).map(([k, m]) => [k, m.short]), state.sheetModel);
    $('[data-name=gender]').innerHTML = segHtml(SHEET_GENDERS, state.gender);
    $('#aspectRow').hidden = true;
  } else if (photo) {
    $('[data-name=model]').innerHTML = segHtml(Object.entries(PHOTO_MODELS).map(([k, m]) => [k, m.short]), state.photoModel);
    $('[data-name=aspect]').innerHTML = segHtml(PHOTO_ASPECTS.map((a) => [a, a]), state.photoAspect);
    $('#aspectRow').hidden = false;
  } else {
    const m = VIDEO_MODELS[state.model];
    $('[data-name=model]').innerHTML = segHtml(Object.entries(VIDEO_MODELS).map(([k, x]) => [k, x.short]), state.model);
    $('[data-name=aspect]').innerHTML = segHtml(VIDEO_ASPECTS.map((a) => [a, a]), state.aspect);
    // Формат нужен для идеи и для Muse (у неё фото — образец, а не первый кадр).
    $('#aspectRow').hidden = !(state.mode === 'idea' || m.aspect);
    if (!m.lengths.includes(state.duration)) state.duration = m.lengths.filter((x) => x <= state.duration).pop() || m.lengths[0];
    $('[data-name=duration]').innerHTML = segHtml(m.lengths.map((x) => [x, String(x)]), state.duration);
  }
  $('#pickHint').textContent = photo ? 'по желанию' : state.mode === 'sheet' ? 'лицо и причёска возьмутся с него' : VIDEO_MODELS[state.model].aspect ? `${MUSE.short} возьмёт его как образец` : 'оно станет первым кадром';
  updateCost();
  paintShots();
  saveDraft();
}

document.querySelectorAll('.seg').forEach((seg) => {
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const name = seg.dataset.name;
    const v = b.dataset.v;
    const photo = state.mode === 'photo';
    if (name === 'model' && state.mode === 'sheet') state.sheetModel = v;
    else if (name === 'gender') state.gender = v;
    else if (name === 'res') state.swapRes = v;
    else if (name === 'target') state.swapTarget = v;
    else if (name === 'model') photo ? (state.photoModel = v) : (state.model = v);
    else if (name === 'aspect') photo ? (state.photoAspect = v) : (state.aspect = v);
    else if (name === 'duration') state.duration = Number(v);
    renderSettings();
  });
});

function updateCost() {
  analyze();
  if (state.mode === 'swap') {
    const sec = swapSeconds();
    const per = state.swapTarget === 'object' ? EDIT.perSec : SWAP.perSec[state.swapRes];
    $('#cost').textContent = sec ? `≈ $${(per * sec).toFixed(2)}` : `$${per}/сек`;
    $('#go').querySelector('span').textContent = state.swapTarget === 'object' ? 'Заменить предмет' : 'Заменить людей';
    return;
  }
  const c = state.mode === 'sheet' ? PHOTO_MODELS[state.sheetModel].price
    : state.mode === 'photo' ? PHOTO_MODELS[state.photoModel].price
    : VIDEO_MODELS[state.model].perSec * state.duration;
  $('#cost').textContent = `≈ $${c.toFixed(2)}`;
  $('#go').querySelector('span').textContent = state.mode === 'sheet' ? 'Создать лист' : state.mode === 'photo' ? 'Создать фото' : 'Создать видео';
}

// ---------- Кино-стили ----------
function renderStyles() {
  const list = STYLES.filter((x) => state.mode !== 'photo' || x.photo !== false);
  $('#styles').innerHTML = `<button type="button" class="style style--none ${state.style ? '' : 'is-on'}" data-id="" aria-pressed="${!state.style}">Без стиля</button>`
    + list.map((x, i) => `<button type="button" class="style ${state.style === x.id ? 'is-on' : ''}" data-id="${x.id}" aria-pressed="${state.style === x.id}"><i aria-hidden="true">${String(i + 1).padStart(2, '0')}</i>${x.label}</button>`).join('');
  $('#styleName').textContent = state.style ? STYLES.find((x) => x.id === state.style).label : 'без стиля';
}
$('#styles').addEventListener('click', (e) => {
  const b = e.target.closest('.style');
  if (!b) return;
  state.style = b.dataset.id || null;
  renderStyles();
  analyze();
  saveDraft();
});

function renderIdeas() {
  const list = state.mode === 'sheet' ? SHEET_OUTFITS : state.mode === 'photo' ? PHOTO_IDEAS : IDEAS;
  $('#ideas').innerHTML = list.map((t) => `<button type="button" class="chip"><span>${t}</span></button>`).join('');
}

$('#ideas').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  const back = b.textContent !== $('#prompt').value && undoText();
  setPrompt(b.textContent);
  if (back) toast('Поставил идею вместо твоего текста.', back);
  $('#prompt').focus();
});

// ---------- Фото ----------
$('#pick').addEventListener('click', () => $('#file').click());
$('#replace').addEventListener('click', () => $('#file').click());
$('#file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) usePhotoFile(f);
});

$('#removePhoto').addEventListener('click', () => { setPhoto(); $('#pick').focus(); });

// Одно место, где меняется выбранное фото: image — dataURL, imageUrl — уже лежит на сервере, пусто — убрать.
function setPhoto({ image = null, imageUrl = null } = {}) {
  state.image = image;
  state.imageUrl = image ? null : imageUrl;
  const src = image || imageUrl;
  if (src) $('#previewImg').src = src;
  else $('#previewImg').removeAttribute('src');
  $('#preview').hidden = !src;
  $('#pick').hidden = !!src;
  paintShots();
  savePhotoDraft();
  saveDraft();
}

// Фото-образец для «Нового фото». После «Повторить» есть только ссылка, поэтому скачиваем её:
// нельзя показать образец на экране и отправить запрос без него.
async function photoSample() {
  if (state.image || !state.imageUrl) return state.image;
  try {
    const r = await fetch(state.imageUrl);
    if (!r.ok) throw new Error();
    return await shrink(await r.blob());
  } catch {
    throw new Error('Не получилось взять фото-образец. Замени его или убери. Деньги не списаны.');
  }
}

// Фото из выбора, перетаскивания или вставки (Cmd+V).
async function usePhotoFile(f) {
  if (!f || !/^image\//.test(f.type)) return;
  if (state.mode === 'idea') setMode('image');
  try {
    setPhoto({ image: await shrink(f) });
    hideError();
  } catch {
    showError('Не получилось открыть это фото. Попробуй другое.');
  }
}

// Уменьшаем до 1280 px по длинной стороне: быстрее загрузка, меньше лимиты.
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1280;
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * k);
      const h = Math.round(img.naturalHeight * k);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.86));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

// ---------- Замена человека в готовом видео ----------
// Как в VeoSeeBot: видео → «Найти людей» → к каждому своё фото → то же видео с другими людьми.
const WHERE_RU = { left: 'слева', center: 'в центре', right: 'справа', foreground: 'на переднем плане', background: 'на заднем плане' };
const swapSeconds = () => (state.swap.duration ? Math.max(1, Math.ceil(state.swap.duration - 0.1)) : 0);
let swapPhotoFor = -1; // для кого выбирается фото

$('#swapPick').addEventListener('click', () => $('#swapFile').click());
$('#swapReplace').addEventListener('click', () => $('#swapFile').click());
$('#swapRemove').addEventListener('click', () => { resetSwap(); $('#swapPick').focus(); });
$('#swapFile').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) useSwapFile(f);
});

function resetSwap() {
  if (state.swap.src) URL.revokeObjectURL(state.swap.src);
  state.swap = { file: null, src: null, duration: 0, frame: null, people: [], uploaded: null, searched: false };
  const v = $('#swapVideo');
  v.removeAttribute('src');
  v.load();
  paintSwap();
}

async function useSwapFile(f) {
  hideError();
  if (!/^video\//.test(f.type) && !/\.(mp4|mov)$/i.test(f.name)) return showError('Нужно видео: MP4 или MOV.');
  if (f.size > SWAP.maxMb * 1024 * 1024) return showError(`Видео больше ${SWAP.maxMb} МБ. Обрежь или сожми его.`);
  resetSwap();
  state.swap.file = f;
  state.swap.src = URL.createObjectURL(f);
  const v = $('#swapVideo');
  v.src = state.swap.src;
  paintSwap();
  try {
    await new Promise((ok, bad) => {
      v.addEventListener('loadedmetadata', ok, { once: true });
      v.addEventListener('error', bad, { once: true });
    });
  } catch {
    resetSwap();
    return showError('Не получилось открыть это видео. Попробуй MP4.');
  }
  state.swap.duration = v.duration || 0;
  if (swapSeconds() > SWAP.maxSec) showError(`Видео ${swapSeconds()} сек, помещается до ${SWAP.maxSec}. Обрежь его в «Фото» и загрузи снова.`);
  try { state.swap.frame = await grabFrame(v); } catch { state.swap.frame = null; }
  v.currentTime = 0;
  paintSwap();
}

// Кадр из середины первой трети видео: по нему ищем людей и вырезаем их лица для списка.
async function grabFrame(v) {
  try { await v.play(); v.pause(); } catch {} // айфон не рисует кадр, пока видео ни разу не запускали
  const at = Math.min(Math.max(0.5, (v.duration || 3) / 3), Math.max(0, (v.duration || 1) - 0.1));
  await new Promise((ok) => {
    const t = setTimeout(ok, 4000);
    v.addEventListener('seeked', () => { clearTimeout(t); ok(); }, { once: true });
    v.currentTime = at;
  });
  const k = Math.min(1, 1024 / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(v.videoWidth * k);
  c.height = Math.round(v.videoHeight * k);
  if (!c.width || !c.height) throw new Error('no frame');
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

// Лицо человека из кадра по рамке модели (0–1000).
function cropFace(frame, box) {
  return new Promise((resolve) => {
    if (!frame || !box) return resolve(null);
    const img = new Image();
    img.onload = () => {
      const [y0, x0, y1, x1] = box.map((n) => n / 1000);
      const w = (x1 - x0) * img.width;
      const h = (y1 - y0) * img.height;
      if (w < 4 || h < 4) return resolve(null);
      const side = Math.min(Math.max(w, h * 0.6), img.width, img.height);
      const cx = (x0 + x1) / 2 * img.width;
      const top = y0 * img.height;
      const c = document.createElement('canvas');
      c.width = 112; c.height = 112;
      c.getContext('2d').drawImage(img, Math.max(0, Math.min(img.width - side, cx - side / 2)), Math.max(0, Math.min(img.height - side, top)), side, side, 0, 0, 112, 112);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => resolve(null);
    img.src = frame;
  });
}

$('#findPeople').addEventListener('click', async () => {
  if (!state.swap.frame) return showError('Не получилось взять кадр из видео. Нажми «Один человек, без поиска».');
  const b = $('#findPeople');
  b.disabled = true;
  b.querySelector('span').textContent = 'Ищу людей…';
  hideError();
  try {
    const r = await api('/api/assist', { method: 'POST', body: JSON.stringify({ task: 'people', frame: state.swap.frame }) });
    const people = await Promise.all((r.people || []).map(async (p) => ({ ...p, face: await cropFace(state.swap.frame, p.box), photo: null })));
    state.swap.people = people;
    state.swap.searched = true;
    paintSwap();
    if (!people.length) toast('Людей в кадре не нашёл. Можно заменить главного человека без поиска.');
    loadBalance();
  } catch (err) {
    showError(err.message);
  } finally {
    b.disabled = false;
    b.querySelector('span').textContent = 'Найти людей';
  }
});

$('#skipFind').addEventListener('click', () => {
  state.swap.people = [{ look: 'Главный человек в кадре', look_en: '', where: null, face: null, photo: null }];
  state.swap.searched = true;
  paintSwap();
  pickSwapPhoto(0);
});

function pickSwapPhoto(i) {
  const withPhoto = state.swap.people.filter((p, j) => p.photo && j !== i).length;
  if (withPhoto >= SWAP.maxPeople) return toast(`За один раз можно заменить до ${SWAP.maxPeople} человек.`);
  swapPhotoFor = i;
  $('#swapPhotoFile').click();
}

$('#swapPhotoFile').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f && swapPhotoFor === 'object') {
    try { state.objPhoto = await shrink(f); } catch { return showError('Не получилось открыть это фото. Попробуй другое.'); }
    hideError();
    return paintSwapTarget();
  }
  const p = state.swap.people[swapPhotoFor];
  if (!f || !p) return;
  try { p.photo = await shrink(f); } catch { return showError('Не получилось открыть это фото. Попробуй другое.'); }
  hideError();
  paintSwap();
});

$('#swapPeople').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const i = Number(b.closest('.person').dataset.i);
  if (b.dataset.act === 'photo') pickSwapPhoto(i);
  else { state.swap.people[i].photo = null; paintSwap(); }
});

function paintSwap() {
  const s = state.swap;
  $('#swapPick').hidden = !!s.file;
  $('#swapPreview').hidden = !s.file;
  $('#swapMeta').hidden = !s.duration;
  if (s.duration) {
    const v = $('#swapVideo');
    $('#swapMeta').textContent = `${swapSeconds()} сек · ${v.videoWidth}×${v.videoHeight} · ${(s.file.size / 1048576).toFixed(1)} МБ`;
  }
  const n = s.people.filter((p) => p.photo).length;
  $('#swapNote').textContent = !s.people.length ? 'Людей не нашёл. Нажми «Один человек, без поиска».'
    : n ? `Заменю ${n} из ${s.people.length}. Остальные останутся как есть.`
      : 'Добавь фото к тем, кого заменить. Остальные останутся как есть.';
  $('#swapPeople').innerHTML = s.people.map((p, i) => `<div class="person" data-i="${i}">
      ${p.face ? `<img class="person__face" src="${p.face}" alt="">` : '<span class="person__face" aria-hidden="true"></span>'}
      <div class="person__text"><b>${esc(p.look)}</b>${p.where ? `<small>${WHERE_RU[p.where] || ''}</small>` : ''}</div>
      <div class="person__slot">${p.photo
        ? `<span class="person__arrow" aria-hidden="true">→</span><img class="person__photo" src="${p.photo}" alt="Новое фото"><button type="button" class="btn btn--ghost-muted btn--small" data-act="clear"><span>Убрать</span></button>`
        : `<button type="button" class="btn btn--line btn--small" data-act="photo"><span>Фото, на кого</span></button>`}</div>
    </div>`).join('');
  paintSwapTarget();
  if (state.mode === 'swap') updateCost();
}

// Люди или предмет: у предмета своё поле и своя модель.
function paintSwapTarget() {
  const obj = state.swapTarget === 'object';
  const s = state.swap;
  $('#swapObj').hidden = !obj || !s.file;
  $('#swapFind').hidden = obj || !s.file;
  $('#swapPeople').hidden = obj;
  $('#swapNote').hidden = obj || !s.searched;
  $('#swapTip').textContent = obj
    ? `Меняется только этот предмет, звук и всё остальное остаются. Видео до ${EDIT.maxSec} сек. Предмет в руке, которая двигается, сложнее всего: может выйти не с первого раза.`
    : 'Звук, движение и губы останутся как в твоём видео. Меняются только люди, до трёх за раз. Предмет меняется отдельным запуском.';
  $('#objPhotoImg').hidden = !state.objPhoto;
  $('#objPhotoEmpty').hidden = !!state.objPhoto;
  if (state.objPhoto) $('#objPhotoImg').src = state.objPhoto;
  $('#objPhotoPick').querySelector('span').textContent = state.objPhoto ? 'Заменить' : 'Добавить';
  $('#objPhotoClear').hidden = !state.objPhoto;
}

$('#objPhotoPick').addEventListener('click', () => { swapPhotoFor = 'object'; $('#swapPhotoFile').click(); });
$('#objPhotoClear').addEventListener('click', () => { state.objPhoto = null; paintSwapTarget(); });

async function runObjectSwap(sec) {
  const what = $('#objWhat').value.trim();
  const to = $('#objTo').value.trim();
  if (sec > EDIT.maxSec) return showError(`Для замены предмета видео до ${EDIT.maxSec} сек, а это ${sec}. Обрежь его и загрузи снова.`);
  if (!what || !to) return showError('Напиши, что в видео заменить и на что.');
  const price = EDIT.perSec * sec;
  if (!(await ask({
    title: `Заменить предмет за $${price.toFixed(2)}?`,
    text: `${EDIT.name} · ${sec} сек. «${what}» → «${to}». Звук из твоего видео. Оплата с баланса Replicate.`,
    ok: `Заменить за $${price.toFixed(2)}`,
  }))) return;
  const go = $('#go');
  go.disabled = true;
  try {
    go.querySelector('span').textContent = 'Загружаю видео…';
    const videoUrl = await uploadSwapVideo();
    go.querySelector('span').textContent = 'Отправляю…';
    const { video } = await api('/api/generate', {
      method: 'POST',
      body: JSON.stringify({ kind: 'swap', target: 'object', video_url: videoUrl, duration: state.swap.duration, what, to, image: state.objPhoto }),
    });
    state.videos.unshift(video);
    renderGrid();
    watch(video);
    loadBalance();
    toast('Замена предмета в работе. Обычно это несколько минут.');
    $('.library').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    showError(err.message);
  } finally {
    go.disabled = false;
    updateCost();
  }
}

// Видео кладём в хранилище прямо из браузера: через сервер больше 4.5 МБ не пролезет.
async function uploadSwapVideo() {
  const s = state.swap;
  if (s.uploaded?.file === s.file) return s.uploaded.url;
  const type = s.file.type || (/\.mov$/i.test(s.file.name) ? 'video/quicktime' : 'video/mp4');
  const link = await api('/api/generate', { method: 'POST', body: JSON.stringify({ kind: 'swap_upload', type, size: s.file.size }) });
  const form = new FormData();
  form.append('cacheControl', '3600');
  form.append('', s.file);
  const r = await fetch(link.upload_url, { method: 'PUT', body: form, headers: { 'x-upsert': 'true' } });
  if (!r.ok) throw new Error('Не получилось загрузить видео. Проверь интернет и попробуй ещё раз. Деньги не списаны.');
  s.uploaded = { file: s.file, url: link.public_url };
  return link.public_url;
}

async function runSwap() {
  const s = state.swap;
  const sec = swapSeconds();
  if (!s.file) return showError('Сначала выбери видео.');
  if (state.swapTarget === 'object') return runObjectSwap(sec);
  if (sec > SWAP.maxSec) return showError(`Видео ${sec} сек, помещается до ${SWAP.maxSec}. Обрежь его и загрузи снова.`);
  const people = s.people.filter((p) => p.photo);
  if (!people.length) return showError(s.people.length ? 'Добавь фото хотя бы к одному человеку.' : 'Нажми «Найти людей» и добавь фото того, кто появится в видео.');
  const price = SWAP.perSec[state.swapRes] * sec;
  if (!(await ask({
    title: `Заменить людей за $${price.toFixed(2)}?`,
    text: `${SWAP.name} · ${sec} сек · ${state.swapRes}. Звук и губы из твоего видео. Оплата с баланса Replicate.`,
    ok: `Заменить за $${price.toFixed(2)}`,
  }))) return;

  const go = $('#go');
  go.disabled = true;
  try {
    go.querySelector('span').textContent = 'Загружаю видео…';
    const videoUrl = await uploadSwapVideo();
    go.querySelector('span').textContent = 'Отправляю…';
    const { video } = await api('/api/generate', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'swap', video_url: videoUrl, duration: s.duration, resolution: state.swapRes,
        people: people.map(({ photo, look, look_en, where }) => ({ image: photo, look, look_en, where })),
      }),
    });
    state.videos.unshift(video);
    renderGrid();
    watch(video);
    loadBalance();
    toast('Замена в работе. Обычно это несколько минут.');
    $('.library').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    showError(err.message);
  } finally {
    go.disabled = false;
    updateCost();
  }
}

// ---------- Генерация ----------
// Ролик дороже $1 запускаем только после вопроса: одно случайное нажатие не должно стоить $4.
async function okPrice(price, duration) {
  if (price < 1) return true;
  return ask({
    title: `Создать видео за $${price.toFixed(2)}?`,
    text: `${VIDEO_MODELS[state.model].name} · ${duration} сек. Сумма спишется с лимита.`,
    ok: `Создать за $${price.toFixed(2)}`,
  });
}

// Запуск ролика, один и тот же для кнопки «Создать» и для сцены сценария.
async function sendVideo(prompt, duration) {
  const { video } = await api('/api/generate', {
    method: 'POST',
    body: JSON.stringify({
      prompt,
      image: state.mode === 'image' ? state.image : null,
      image_url: state.mode === 'image' && !state.image ? state.imageUrl : null,
      aspect: state.aspect,
      duration,
      model: state.model,
      style: state.style,
    }),
  });
  state.videos.unshift(video);
  renderGrid();
  watch(video);
  loadBalance();
  return video;
}

$('#genForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (inStory) { if (!script.shots.length) buildScript(); return; } // ⌘ Enter в истории: только разбить на сцены
  if ($('#go').disabled) return; // ⌘ Enter срабатывает и при заблокированной кнопке: второй раз не платим
  hideError();
  if (state.mode === 'swap') return runSwap();
  const prompt = promptForModel();
  const photo = state.mode === 'photo';
  const sheet = state.mode === 'sheet';
  if (sheet && !state.image && !state.imageUrl) return showError('Сначала выбери своё селфи: лицо возьмётся с него.');
  if (sheet && !prompt) return showError('Опиши одежду: например, чёрный смокинг и белая рубашка.');
  if (state.mode === 'image' && !state.image && !state.imageUrl) return showError('Сначала выбери фото.');
  if (state.mode !== 'image' && !prompt) return showError(photo ? 'Опиши, что должно быть на фото.' : 'Опиши идею для видео.');
  if (prompt.length > MAX_PROMPT) return showError(tooLong(prompt));

  if (!photo && !sheet && !(await okPrice(VIDEO_MODELS[state.model].perSec * state.duration, state.duration))) return;

  const go = $('#go');
  go.disabled = true;
  go.querySelector('span').textContent = photo || sheet ? 'Рисую… до минуты' : 'Отправляю…';
  try {
    if (sheet) {
      const { video } = await api('/api/image', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'sheet', outfit: prompt, gender: state.gender, model: state.sheetModel,
          image: state.image, image_url: state.image ? null : state.imageUrl,
        }),
      });
      state.videos.unshift(video);
      renderGrid();
      loadBalance();
      openViewer(video);
    } else if (photo) {
      const { video } = await api('/api/image', {
        method: 'POST',
        body: JSON.stringify({
          prompt, image: await photoSample(), aspect: state.photoAspect, model: state.photoModel, style: state.style,
        }),
      });
      state.videos.unshift(video);
      renderGrid();
      loadBalance();
      openViewer(video);
    } else {
      await sendVideo(prompt, state.duration);
      toast('Видео в работе. Обычно это от 1 до 5 минут, длинные дольше.');
      $('.library').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } catch (err) {
    showError(err.message);
  } finally {
    go.disabled = false;
    updateCost();
  }
});

function watch(v) {
  if (!BUSY.includes(v.status) || state.timers.has(v.id)) return;
  const tick = async () => {
    try {
      const { video } = await api(`/api/status?id=${v.id}`);
      replace(video);
      if (!BUSY.includes(video.status)) {
        state.timers.delete(v.id);
        if (video.status === 'completed') { toast('Видео готово'); loadBalance(); }
        else toast(failText(video));
        return;
      }
    } catch {}
    state.timers.set(v.id, setTimeout(tick, 8000));
  };
  state.timers.set(v.id, setTimeout(tick, 5000));
}

// Меняем только ту карточку, у которой что-то сменилось. Остальные видео не перезагружаются.
function replace(video) {
  const i = state.videos.findIndex((x) => x.id === video.id);
  if (i < 0) return;
  const old = state.videos[i];
  state.videos[i] = video;
  syncShots();
  if (old.status === video.status && old.video_url === video.video_url) return;
  const el = $('#grid').querySelector(`.card[data-id="${CSS.escape(video.id)}"]`);
  if (el) el.outerHTML = cardHtml(video);
  else renderGrid();
}

// ---------- Библиотека ----------
async function loadVideos() {
  const { videos } = await api('/api/videos');
  state.videos = videos || [];
  renderGrid();
  syncShots();
  state.videos.forEach(watch);
}

async function loadBalance() {
  try {
    const b = await api('/api/balance');
    const el = $('#balance');
    if (b.remaining != null) {
      el.innerHTML = `<span>$${Number(b.remaining).toFixed(2)} осталось</span>`;
      el.title = b.member ? `Твой лимит $${Number(b.limit).toFixed(2)}` : 'Остаток по ключу OpenRouter';
      el.classList.toggle('is-low', b.remaining < 1);
      el.hidden = false;
    } else if (b.usage != null) {
      el.innerHTML = `<span>потрачено $${Number(b.usage).toFixed(2)}</span>`;
      el.hidden = false;
    }
  } catch {}
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Десктоп: крупно последняя готовая работа.
function renderLatest() {
  const v = state.videos.find((x) => x.status === 'completed' && x.video_url);
  const box = $('#latest');
  if (!box) return;
  box.hidden = !v;
  if (!v) return;
  if (box.dataset.id === v.id) return;
  box.dataset.id = v.id;
  $('#latestMedia').innerHTML = v.mode === 'photo'
    ? `<img src="${esc(v.video_url)}" alt="">`
    : `<video src="${esc(v.video_url)}" muted loop playsinline autoplay></video>`;
  $('#latestPrompt').textContent = v.prompt || '';
  $('#latestMeta').textContent = `${MODEL_NAME[v.model] || v.model}${v.cost != null ? ` · $${Number(v.cost).toFixed(2)}` : ''}`;
}

function renderGrid() {
  renderLatest();
  const g = $('#grid');
  $('#empty').hidden = state.videos.length > 0;
  $('#count').textContent = state.videos.length ? String(state.videos.length) : '';
  g.innerHTML = state.videos.map(cardHtml).join('');
}

function cardHtml(v) {
  const busy = BUSY.includes(v.status);
  const failed = !busy && v.status !== 'completed';
  const cls = ['card', busy && 'is-busy', failed && 'is-failed'].filter(Boolean).join(' ');
  let media = '';
  if (v.mode === 'photo' && v.video_url) {
    media = `<img src="${esc(v.video_url)}" alt="" loading="lazy">`;
  } else if (v.status === 'completed' && v.video_url) {
    media = `<video src="${esc(v.video_url)}#t=0.1" muted playsinline preload="metadata"></video>`;
  } else if (v.image_url) {
    media = `<img src="${esc(v.image_url)}" alt="" loading="lazy">`;
  } else {
    media = `<div class="card__idea">${esc((v.prompt || '').slice(0, 60))}</div>`;
  }
  const label = busy ? 'Генерирую' : failed ? 'Ошибка' : '';
  const kind = v.mode === 'photo' ? '<span class="card__kind">Фото</span>' : '';
  return `<button type="button" class="${cls}" data-id="${esc(v.id)}">${media}${kind}
    ${label ? `<span class="card__state">${label}</span>` : ''}
    ${v.prompt ? `<span class="card__shade">${esc(v.prompt)}</span>` : ''}
  </button>`;
}

$('#grid').addEventListener('click', (e) => {
  const c = e.target.closest('.card');
  if (!c) return;
  const v = state.videos.find((x) => x.id === c.dataset.id);
  if (!v) return;
  if (v.status === 'completed' && v.video_url) openViewer(v);
  else if (BUSY.includes(v.status)) toast('Ещё генерируется. Я обновлю карточку, когда будет готово.');
  else openFailed(v);
});

async function openFailed(v) {
  if (await ask({ title: 'Не получилось', text: `${failText(v)} Удалить эту карточку?`, ok: 'Удалить', danger: true })) removeVideo(v);
}

// ---------- Просмотр ----------
function openViewer(v) {
  state.open = v;
  const photo = v.mode === 'photo';
  $('#player').hidden = photo;
  $('#still').hidden = !photo;
  if (photo) $('#still').src = v.video_url;
  else $('#player').src = v.video_url;
  $('#vPrompt').textContent = v.prompt || 'Без описания';
  const model = MODEL_NAME[v.model] || v.model;
  const date = new Date(v.created_at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const cost = v.cost != null ? ` · $${Number(v.cost).toFixed(3).replace(/0$/, '')}` : '';
  const size = photo ? v.aspect : `${v.duration} сек`;
  $('#vMeta').textContent = `${model} · ${size} · ${date}${cost}`;
  $('#again').querySelector('span').textContent = photo ? 'Оживить' : v.mode === 'swap' ? 'Ещё замена' : 'Повторить';
  openDialog($('#viewer'));
  if (!photo) $('#player').play().catch(() => {});
}

function closeViewer() {
  if ($('#viewer').open) $('#viewer').close();
}
// Закрытие крестиком, кнопкой или Esc: всегда останавливаем видео.
$('#viewer').addEventListener('close', () => {
  $('#player').pause();
  $('#player').removeAttribute('src');
  $('#still').removeAttribute('src');
  state.open = null;
});
$('#close').addEventListener('click', closeViewer);

$('#save').addEventListener('click', async () => {
  const v = state.open;
  if (!v) return;
  try {
    const blob = await (await fetch(v.video_url)).blob();
    const type = blob.type || (v.mode === 'photo' ? 'image/png' : 'video/mp4');
    const ext = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' }[type] || 'mp4';
    const file = new File([blob], `kadr-${v.id.slice(0, 8)}.${ext}`, { type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] }); // на айфоне: «Сохранить видео» или «Сохранить изображение»
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
    }
  } catch (err) {
    if (err.name !== 'AbortError') window.open(v.video_url, '_blank');
  }
});

$('#again').addEventListener('click', async () => {
  const v = state.open;
  if (!v) return;
  closeViewer();
  if (v.mode === 'swap') {
    // Готовый результат становится исходником: так можно сначала заменить людей, потом предмет.
    setMode('swap');
    try {
      const blob = await (await fetch(v.video_url)).blob();
      await useSwapFile(new File([blob], `kadr-${v.id.slice(0, 8)}.mp4`, { type: 'video/mp4' }));
      toast('Готовое видео стало исходником: выбери, что менять дальше.');
    } catch {
      toast('Не получилось взять это видео. Выбери его заново.');
    }
  } else if (v.mode === 'photo') {
    // «Оживить»: готовое фото становится первым кадром видео.
    setMode('image');
    try {
      const blob = await (await fetch(v.video_url)).blob();
      setPhoto({ image: await shrink(blob) });
      if (inStory) toast(VIDEO_MODELS[state.model].aspect ? 'Фото героя пойдёт образцом в каждую сцену.' : `Фото героя добавил. Выбери ${MUSE.short}, чтобы оно было образцом для всех сцен.`);
      else {
        const back = undoText();
        setPrompt('');
        toast('Фото уже в кадре. Опиши движение и выбери стиль.', back);
      }
    } catch {
      toast('Не получилось взять это фото');
    }
  } else {
    // Возвращаем всё, из чего сделан ролик: модель, длину, формат, стиль, описание и фото.
    const { text, style } = splitStyle(v.prompt);
    if (VIDEO_MODELS[v.model]) state.model = v.model;
    state.duration = nearestLength(state.model, v.duration);
    if (VIDEO_ASPECTS.includes(v.aspect)) state.aspect = v.aspect;
    state.style = style;
    script.open = false; // повтор — это одна сцена, сценарий остаётся сохранённым
    setMode(v.mode === 'image' ? 'image' : 'idea');
    const back = text !== $('#prompt').value && undoText();
    setPrompt(text);
    // То же фото уже лежит на сервере: берём его, выбирать заново не нужно.
    if (v.mode === 'image') setPhoto({ imageUrl: v.image_url || null });
    const changed = [
      !VIDEO_MODELS[v.model] && 'этой модели больше нет, проверь выбор',
      v.duration && state.duration !== v.duration && `было ${v.duration} сек, здесь ближайшая длина ${state.duration}`,
      v.mode === 'image' && !v.image_url && 'фото не сохранилось, выбери заново',
    ].filter(Boolean);
    toast(changed.length ? `Вернул в форму, но ${changed.join('; ')}.` : 'Вернул описание и все настройки, можно править.', back);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

$('#del').addEventListener('click', async () => {
  const v = state.open;
  if (!v) return;
  if (await ask({ title: 'Удалить эту работу?', text: 'Вернуть её не получится.', ok: 'Удалить', danger: true })) { closeViewer(); removeVideo(v); }
});

// Сервер дописывает к описанию название стиля: «Бегун в горах · Облёт». Разбираем обратно.
function splitStyle(prompt) {
  const p = prompt || '';
  const s = STYLES.find((x) => p.endsWith(` · ${x.label}`));
  return s ? { text: p.slice(0, -` · ${s.label}`.length), style: s.id } : { text: p, style: null };
}

async function removeVideo(v) {
  try {
    await api(`/api/videos?id=${v.id}`, { method: 'DELETE' });
    state.videos = state.videos.filter((x) => x.id !== v.id);
    renderGrid();
    script.shots.forEach((s) => { if (s.videoId === v.id) Object.assign(s, { videoId: null, status: null }); });
    syncShots();
  } catch (err) { toast(err.message); }
}

// ---------- Мелочи ----------
function showError(msg) { $('#formError').textContent = msg; $('#formError').hidden = false; }
function hideError() { $('#formError').hidden = true; }
let toastTimer;
function toast(msg, action) {
  const t = $('#toast');
  t.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = action.label;
    b.addEventListener('click', () => { t.hidden = true; action.run(); });
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), action ? 8000 : 3200);
}

// Запоминаем текст перед заменой, чтобы его можно было вернуть одной кнопкой.
function undoText() {
  const prev = inStory ? single : { text: $('#prompt').value, modelPrompt: state.modelPrompt };
  if (!prev.text.trim()) return null;
  return {
    label: 'Вернуть текст',
    run() {
      if (inStory) single = prev;
      else { $('#prompt').value = prev.text; state.modelPrompt = prev.modelPrompt; analyze(); }
      saveDraft();
    },
  };
}

// ---------- Люди (только админ) ----------
let lastCode = null;

$('#peopleBtn').addEventListener('click', () => { $('#codeBox').hidden = true; openDialog($('#people')); loadPeople(); });
$('#peopleClose').addEventListener('click', () => $('#people').close());

function peopleError(msg) {
  $('#peopleError').textContent = msg || '';
  $('#peopleError').hidden = !msg;
}

async function loadPeople() {
  peopleError();
  try {
    const { members } = await api('/api/members');
    renderPeople(members || []);
  } catch (err) { peopleError(err.message); }
}

function renderPeople(list) {
  $('#peopleList').innerHTML = list.length ? list.map((m) => {
    const spent = Number(m.spent_usd); const limit = Number(m.limit_usd);
    const pct = limit > 0 ? Math.min(100, (spent / limit) * 100) : 100;
    return `<div class="prow ${m.active ? '' : 'is-off'}" data-id="${m.id}">
      <div class="prow__top"><span class="prow__name">${esc(m.name)}</span>
        <span class="prow__money">$${spent.toFixed(2)} из $${limit.toFixed(2)}</span></div>
      <div class="prow__bar"><i style="width:${pct}%"></i></div>
      <div class="prow__actions">
        <button type="button" data-act="plus1">+$1</button>
        <button type="button" data-act="plus5">+$5</button>
        <button type="button" data-act="code">Новый код</button>
        <button type="button" data-act="toggle" class="${m.active ? 'warn' : ''}">${m.active ? 'Отключить' : 'Включить'}</button>
      </div>
    </div>`;
  }).join('') : '<p class="empty">Пока никого. Добавь первого человека выше.</p>';
  $('#peopleList').dataset.items = JSON.stringify(list);
}

$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  peopleError();
  try {
    const { member, code } = await api('/api/members', {
      method: 'POST', body: JSON.stringify({ name: $('#addName').value, limit: $('#addLimit').value }),
    });
    $('#addName').value = '';
    showCode(member.name, code);
    loadPeople();
  } catch (err) { peopleError(err.message); }
});

$('#peopleList').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const row = b.closest('.prow');
  const list = JSON.parse($('#peopleList').dataset.items || '[]');
  const m = list.find((x) => x.id === row.dataset.id);
  if (!m) return;
  const act = b.dataset.act;
  const patch = { id: m.id };
  if (act === 'plus1') patch.limit = Number(m.limit_usd) + 1;
  if (act === 'plus5') patch.limit = Number(m.limit_usd) + 5;
  if (act === 'toggle') patch.active = !m.active;
  if (act === 'code') {
    if (!(await ask({ title: `Новый код для «${m.name}»?`, text: 'Старый код перестанет работать.', ok: 'Сделать код' }))) return;
    patch.newCode = true;
  }
  try {
    const res = await api('/api/members', { method: 'PATCH', body: JSON.stringify(patch) });
    if (res.code) showCode(m.name, res.code);
    loadPeople();
  } catch (err) { peopleError(err.message); }
});

function showCode(name, code) {
  lastCode = { name, code };
  $('#codeFor').textContent = `Код для «${name}»`;
  $('#codeValue').textContent = code;
  $('#codeBox').hidden = false;
}

$('#codeShare').addEventListener('click', async () => {
  if (!lastCode) return;
  const text = `Кадр: делаю видео и фото с ИИ.\nСсылка: ${location.origin}\nТвой код для входа: ${lastCode.code}\nНа айфоне: открой ссылку в Safari → Поделиться → На экран «Домой».`;
  try {
    if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast('Скопировал текст с кодом'); }
  } catch (err) {
    if (err.name !== 'AbortError') { try { await navigator.clipboard.writeText(text); toast('Скопировал текст с кодом'); } catch {} }
  }
});

// ---------- Помощник: бесплатные подсказки прямо при наборе ----------
// В JS \b не понимает кириллицу, поэтому границы слов задаём сами.
const W = (src) => new RegExp(src.replace(/\\b/g, '').replace(/<</g, '(?<![\\p{L}])').replace(/>>/g, '(?![\\p{L}])'), 'iu');
const RX = {
  act: W('[а-яё]{2,}(ет|ит|ут|ют|ат|ят|ется|ится|ются|утся|ёт)>>|<<\\w+ing>>|<<(runs?|walks?|jumps?|flies|moves?|turns?|smiles?|spins?|falls?)>>'),
  where: W('<<(в|во|на|среди|над|под|у|возле|около|in|on|at|inside|above|over)\\s+\\p{L}{3,}|горы|горах|город|улиц|лес|море|пляж|студи|парк|mountain|city|street|forest|beach|studio|park'),
  cam: W('камер|дрон|наезд|облёт|облет|крупн|общий план|средний план|ракурс|панорам|следом|сверху|снизу|camera|drone|close-?up|wide shot|dolly|orbit|tracking|<<pan>>|zoom|<<pov>>|handheld|aerial'),
  light: W('свет|закат|рассвет|золот|неон|ноч|солн|тен[ьи]|туман|утр|вечер|сумер|light|sunset|sunrise|golden|neon|night|<<sun|shadow|<<fog|backlit|dusk|dawn'),
  steps: W('<<(потом|затем|после этого|then|after that|next)>>'),
  text: W('надпис|<<текст|логотип|<<text>>|<<logo>>'),
};
const CHECKS = [
  { id: 'who', label: 'Кто/что', test: (t) => t.split(/\s+/).filter(Boolean).length >= 3 },
  { id: 'act', label: 'Действие', test: (t) => RX.act.test(t) },
  { id: 'where', label: 'Место', test: (t) => RX.where.test(t) },
  { id: 'cam', label: 'Камера', test: (t, s) => ['drone', 'pushin', 'orbit', 'handheld'].includes(s) || RX.cam.test(t) },
  { id: 'light', label: 'Свет', test: (t, s) => ['golden', 'noir', 'film', 'epic'].includes(s) || RX.light.test(t) },
];

function tooLong(t) {
  const n = (x) => x.toLocaleString('ru-RU');
  return `В ${inStory ? 'истории' : 'описании'} ${n(t.length)} знаков, помещается ${n(MAX_PROMPT)}. ${inStory ? 'Сократи её: оставь главные события.' : 'Лишнее модель не увидит: оставь одну сцену.'}`;
}
const countSteps = (t) => (t.match(new RegExp(RX.steps.source, 'giu')) || []).length;

function analyze() {
  if (!$('#checks')) return;
  const t = $('#prompt').value.trim();
  const photo = state.mode === 'photo';
  // Кнопка сценария видна и до первого слова, но только там, где начинают с идеи.
  $('#scriptOpen').hidden = photo || (!t && !inStory && state.mode !== 'idea' && !script.shots.length);
  if (inStory) {
    const long = t.length > MAX_PROMPT;
    $('#warn').textContent = long ? tooLong(t) : '';
    $('#warn').hidden = !long;
    $('#coach').classList.remove('is-idle', 'is-good');
    $('#scriptOpen').classList.remove('is-suggested');
    return;
  }
  const list = CHECKS.filter((c) => !(state.mode === 'image' && c.id === 'where'));
  const res = list.map((c) => ({ ...c, ok: !!t && c.test(t, state.style) }));
  $('#checks').innerHTML = res.map((c) => `<span class="check ${c.ok ? 'is-ok' : ''}"><span>${c.ok ? '✓ ' : ''}${c.label}</span></span>`).join('');
  const words = t ? t.split(/\s+/).length : 0;
  const steps = countSteps(t);
  const story = !photo && t.length <= MAX_PROMPT && isStory(t);
  let warn = '';
  if (!t) warn = '';
  else if (t.length > MAX_PROMPT) warn = tooLong(t);
  else if (words < 5) warn = 'Слишком коротко: модель додумает сама, и часто приходится переделывать. Добавь детали.';
  else if (story) warn = 'Похоже на историю, а не на одну сцену. Жми «Сценарий»: разобью её на короткие ролики, текст останется.';
  else if (words > 90) warn = 'Длинно: после 60–70 слов модели теряют детали. Оставь главное.';
  else if (!photo && steps >= 1 && state.duration <= 5) warn = 'Для 5 секунд хватит одного действия. Убери «потом» или возьми 10 сек. Несколько сцен лучше разбить кнопкой «Сценарий по сценам».';
  else if (RX.text.test(t)) warn = 'Надписи модели часто искажают. Добавь текст потом при монтаже.';
  $('#warn').textContent = warn;
  $('#warn').hidden = !warn;
  $('#coach').classList.toggle('is-good', !!t && !warn && res.every((c) => c.ok));
  // Пока поле пустое, помощник не занимает место и не отодвигает кнопку «Создать».
  $('#coach').classList.toggle('is-idle', !t && $('#improved').hidden);
  $('#scriptOpen').classList.toggle('is-suggested', story);
}
$('#prompt').addEventListener('input', () => {
  if (state.modelPrompt && $('#prompt').value !== state.modelPrompt.ru) state.modelPrompt = null;
  analyze();
  saveDraft();
});

// В поле всегда русский текст. Если помощник дал английскую версию для модели, она уходит при создании.
function setPrompt(ru, en) {
  $('#prompt').value = ru || en || '';
  state.modelPrompt = ru && en ? { ru, en } : null;
  analyze();
  saveDraft();
}
function promptForModel() {
  const v = $('#prompt').value.trim();
  return state.modelPrompt && v === state.modelPrompt.ru.trim() ? state.modelPrompt.en : v;
}

// ---------- Помощник: «Улучшить промпт» ----------
let suggestion = null;
const ALL_MODELS = { ...VIDEO_MODELS, ...PHOTO_MODELS };

$('#improve').addEventListener('click', async () => {
  const text = $('#prompt').value.trim();
  if (!text) { showError('Сначала напиши пару слов: кто, что делает, где.'); return; }
  if (text.length > MAX_PROMPT) { showError(tooLong(text)); return; }
  hideError();
  const b = $('#improve');
  b.disabled = true; b.querySelector('span').textContent = 'Думаю…';
  try {
    const photo = state.mode === 'photo';
    const r = await api('/api/assist', {
      method: 'POST',
      body: JSON.stringify({
        task: 'improve', text, mode: state.mode, kind: photo ? 'photo' : 'video',
        model: photo ? state.photoModel : state.model, duration: photo ? null : state.duration, style: state.style,
      }),
    });
    suggestion = r;
    $('#impRu').textContent = r.prompt_ru || '';
    $('#impEn').textContent = r.prompt_en || '';
    $('#impTips').innerHTML = (r.tips || []).map((x) => `<li>${esc(x)}</li>`).join('');
    const m = ALL_MODELS[r.model];
    let rec = '';
    if (m && !photo) {
      const d = nearestLength(r.model, r.duration);
      rec = `Совет: <b>${m.name} · ${d} сек · ≈ $${(m.perSec * d).toFixed(2)}</b>`;
    } else if (m && photo) rec = `Совет: <b>${m.name} · ≈ $${m.price.toFixed(2)}</b>`;
    if (r.why) rec += `<br>${esc(r.why)}`;
    rec += `<br><span class="muted">${r.free ? 'Помощник: бесплатно' : `Помощник стоил $${Number(r.cost ?? 0).toFixed(4)}`}</span>`;
    $('#impRec').innerHTML = rec;
    $('#impRec').hidden = !rec;
    $('#improved').hidden = false;
    $('#script').hidden = true;
    loadBalance();
  } catch (err) { showError(err.message); }
  finally { b.disabled = false; b.querySelector('span').textContent = 'Улучшить описание'; }
});

function nearestLength(modelId, d) {
  const list = VIDEO_MODELS[modelId]?.lengths || [5];
  const want = Number(d) || 5;
  return list.reduce((a, x) => (Math.abs(x - want) < Math.abs(a - want) ? x : a), list[0]);
}

$('#impApply').addEventListener('click', () => {
  if (!suggestion) return;
  const back = undoText();
  if (suggestion.prompt_ru || suggestion.prompt_en) setPrompt(suggestion.prompt_ru, suggestion.prompt_en);
  const photo = state.mode === 'photo';
  if (photo && PHOTO_MODELS[suggestion.model]) state.photoModel = suggestion.model;
  if (!photo && VIDEO_MODELS[suggestion.model]) {
    state.model = suggestion.model;
    state.duration = nearestLength(suggestion.model, suggestion.duration);
  }
  renderSettings();
  $('#improved').hidden = true;
  toast('Описание и настройки подставил', back);
});
$('#impClose').addEventListener('click', () => { $('#improved').hidden = true; analyze(); });

// ---------- Сценарий: история и сцены живут отдельно от описания одной сцены ----------
// Пока сценарий открыт, в поле лежит история, а описание одной сцены ждёт в single. Друг друга они не затирают.
const script = { open: false, story: '', total: 15, shots: [], tips: [], note: '' };
const BEATS = ['хук', 'контекст', 'напряжение', 'поворот', 'развязка'];
let single = { text: '', modelPrompt: null };
let inStory = false; // что сейчас в поле: история или одна сцена
let scriptRun = 0; // ответ помощника, который пришёл после выхода, не нужен

function syncField() {
  const want = script.open && !['photo', 'sheet', 'swap'].includes(state.mode);
  if (want !== inStory) {
    const text = $('#prompt').value;
    if (inStory) script.story = text;
    else single = { text, modelPrompt: state.modelPrompt };
    inStory = want;
    $('#prompt').value = want ? script.story : single.text;
    state.modelPrompt = want ? null : single.modelPrompt;
  }
  $('#promptLabel').textContent = want ? 'История целиком' : PROMPT[state.mode][0];
  $('#prompt').placeholder = want ? 'Кто герой, чего он хочет, что мешает и чем всё кончается' : PROMPT[state.mode][1];
  $('#script').hidden = !want;
  if (want) $('#improved').hidden = true;
  // Историю целиком не запускаем одним роликом: у каждой сцены своя кнопка «Снять».
  ['#ideas', '#checks', '#improve', '#go', '.hotkey'].forEach((x) => { $(x).hidden = want; });
  $('#durationRow').hidden = want || state.mode === 'photo' || state.mode === 'sheet';
  $('#coach').classList.toggle('is-story', want);
  $('#scriptOpen').setAttribute('aria-expanded', want);
  const n = script.shots.length;
  $('#scriptOpen').querySelector('span').textContent = want ? 'Закрыть сценарий' : n ? `Сценарий · ${n} ${plural(n, 'сцена', 'сцены', 'сцен')}` : 'Сценарий по сценам';
  paintShots();
}

function plural(n, one, few, many) {
  const d = n % 10; const h = n % 100;
  return d === 1 && h !== 11 ? one : d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}

// История, а не одна сцена: много предложений или несколько «потом».
function isStory(t) {
  const words = t.split(/\s+/).filter(Boolean).length;
  const sentences = t.split(/[.!?…]+(?:\s|$)/).filter((x) => x.trim()).length;
  return (words > 90 && sentences >= 4) || countSteps(t) >= 2;
}

$('#scriptOpen').addEventListener('click', async () => {
  if (inStory) {
    script.open = false;
    syncField();
    // Сцен ещё нет: возвращаем текст в поле, чтобы он не пропал из виду.
    if (!script.shots.length && !single.text.trim() && script.story.trim()) { setPrompt(script.story); script.story = ''; }
  } else {
    const text = $('#prompt').value.trim();
    let take = !!text && !script.story.trim();
    if (text && !take && text !== script.story.trim() && isStory(text)) {
      take = await ask({
        title: 'Начать новый сценарий?',
        text: `Уже есть сценарий «${script.story.trim().slice(0, 60)}…». Если начать новый, его сцены пропадут из списка, а готовые ролики останутся в библиотеке.`,
        ok: 'Начать новый', no: 'Открыть прежний',
      });
      if (!take && $('#ask').returnValue !== 'no') return; // закрыли окно, ничего не выбрав
    }
    if (take) {
      Object.assign(script, { story: text, shots: [], tips: [], note: '' });
      $('#prompt').value = '';
      state.modelPrompt = null;
      renderScript();
    }
    script.open = true;
    syncField();
  }
  scriptError();
  hideError();
  analyze();
  saveDraft();
});

$('#scriptTotal').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  script.total = Number(b.dataset.v);
  paintTotal();
  saveDraft();
});
function paintTotal() {
  $('#scriptTotal').querySelectorAll('button').forEach((x) => {
    const on = Number(x.dataset.v) === script.total;
    x.classList.toggle('is-on', on);
    x.setAttribute('aria-pressed', on);
  });
}

function scriptError(msg) {
  $('#scriptError').textContent = msg || '';
  $('#scriptError').hidden = !msg;
}

async function buildScript() {
  const b = $('#scriptGo');
  if (b.disabled) return;
  const text = $('#prompt').value.trim();
  if (!text) { scriptError('Напиши историю в поле выше, а я разобью её на сцены.'); return; }
  if (text.length > MAX_PROMPT) { scriptError(tooLong(text)); return; }
  scriptError();
  const touched = script.shots.some((s) => s.videoId || s.sending || s.text !== s.ru);
  if (touched && !(await ask({ title: 'Разбить историю заново?', text: 'Сцены ниже заменятся новыми. Готовые ролики останутся в библиотеке.', ok: 'Разбить заново' }))) return;
  const run = ++scriptRun;
  b.disabled = true; b.querySelector('span').textContent = 'Пишу сценарий…';
  try {
    const r = await api('/api/assist', { method: 'POST', body: JSON.stringify({ task: 'script', text, total: script.total }) });
    if (run !== scriptRun) return;
    const shots = (r.shots || []).slice(0, 9).map((s) => {
      const ru = String(s.prompt_ru || s.prompt_en || '').trim();
      return {
        title: String(s.title || 'Сцена'), beat: BEATS.find((x) => x === String(s.beat || '').toLowerCase()) || '',
        ru, en: String(s.prompt_en || ''), text: ru, duration: Number(s.duration) || 5, videoId: null, status: null,
      };
    }).filter((s) => s.ru);
    if (!shots.length) throw new Error('Помощник не вернул сцен. Попробуй ещё раз или допиши историю.');
    script.shots = shots;
    script.tips = (r.tips || []).map(String);
    script.note = r.free ? 'сценарий бесплатно' : r.cost != null ? `сценарий стоил $${Number(r.cost).toFixed(4)}` : '';
    renderScript();
    saveDraft();
    loadBalance();
  } catch (err) { if (run === scriptRun) scriptError(err.message); }
  finally { b.disabled = false; paintShots(); }
}
$('#scriptGo').addEventListener('click', buildScript);

const shotLen = (s) => nearestLength(state.model, s.duration);
const shotPrice = (s) => VIDEO_MODELS[state.model].perSec * shotLen(s);
const shotVideo = (s) => (s.videoId ? state.videos.find((x) => x.id === s.videoId) : null);
// Русский текст не меняли — модели уходит английский, он подробнее. Изменили — уходит то, что написал автор.
const shotPrompt = (s) => (s.en && s.text.trim() === s.ru ? s.en : s.text.trim());

// Карточки рисуем один раз, дальше обновляем только статус и кнопки: иначе сбился бы курсор в тексте сцены.
function renderScript() {
  paintTotal();
  $('#shots').innerHTML = script.shots.map((s, i) => `<div class="shot" data-i="${i}">
      <div class="shot__head"><span class="shot__n">${i + 1}</span><span class="shot__t">${esc(s.title)}</span>${s.beat ? `<span class="shot__beat">${s.beat}</span>` : ''}<span class="shot__state"></span></div>
      <textarea class="input shot__text" rows="2" aria-label="Сцена ${i + 1}: описание">${esc(s.text)}</textarea>
      <p class="error shot__err" role="alert" hidden></p>
      <div class="shot__foot"><span class="shot__len muted small"></span>
        <button type="button" class="btn btn--small shot__open" data-act="open"><span>Смотреть</span></button>
        <button type="button" class="btn btn--small shot__go" data-act="shoot"><span></span><em></em></button></div>
    </div>`).join('');
  $('#scriptTips').innerHTML = script.tips.map((x) => `<li>${esc(x)}</li>`).join('');
  paintShots();
}

function paintShots() {
  const m = VIDEO_MODELS[state.model];
  document.querySelectorAll('#shots .shot').forEach((el, i) => {
    const s = script.shots[i];
    if (!s) return;
    const v = shotVideo(s);
    const busy = s.sending || BUSY.includes(s.status);
    const done = s.status === 'completed';
    const failed = !!s.status && !busy && !done;
    const q = (x) => el.querySelector(x);
    const st = q('.shot__state');
    st.textContent = s.sending ? 'Отправляю' : busy ? 'Генерирую' : done ? 'Снята' : failed ? 'Не вышло' : 'Не снята';
    st.className = `shot__state ${busy ? 'is-busy' : done ? 'is-done' : failed ? 'is-failed' : ''}`;
    q('.shot__len').textContent = `${shotLen(s)} сек`;
    q('.shot__open').hidden = !(done && v?.video_url);
    const go = q('.shot__go');
    go.disabled = busy;
    go.classList.toggle('btn--primary', !done);
    go.querySelector('span').textContent = busy ? 'Снимаю…' : done ? 'Переснять' : failed ? 'Ещё раз' : 'Снять';
    go.querySelector('em').textContent = busy ? '' : `≈ $${shotPrice(s).toFixed(2)}`;
    const err = s.error || (failed && v ? failText(v) : '');
    q('.shot__err').textContent = err;
    q('.shot__err').hidden = !err;
  });

  const n = script.shots.length;
  const made = script.shots.filter((s) => s.status === 'completed').length;
  const left = script.shots.filter((s) => s.status !== 'completed' && !BUSY.includes(s.status));
  const sum = (list, f) => list.reduce((a, s) => a + f(s), 0);
  $('#shotsSum').hidden = !n;
  $('#shotsSum').textContent = n
    ? [`Снято ${made} из ${n}`, `всего ${sum(script.shots, shotLen)} сек`,
      left.length ? `осталось снять ≈ $${sum(left, shotPrice).toFixed(2)} на ${m.name}` : '', script.note].filter(Boolean).join(' · ')
    : '';
  const go = $('#scriptGo');
  if (!go.disabled) go.querySelector('span').textContent = n ? 'Разбить заново' : 'Разбить на сцены';
  go.classList.toggle('btn--primary', !n);

  // Как удержать одно лицо во всех сценах: зависит от того, есть ли фото и как его берёт модель.
  const photo = state.mode === 'image' && (state.image || state.imageUrl);
  $('#heroHint').hidden = !n;
  $('#heroHint').textContent = photo
    ? m.aspect ? `Фото идёт в каждую сцену как образец героя.` : `Каждая сцена начнётся с этого фото. Чтобы оно было образцом героя, выбери ${MUSE.short}.`
    : `Чтобы герой не менялся от сцены к сцене: сделай его в «Новом фото», открой, нажми «Оживить» и выбери ${MUSE.short}.`;
}

// Статусы сцен берём из библиотеки: ролик готов, не вышел или удалён.
function syncShots() {
  script.shots.forEach((s) => {
    const v = shotVideo(s);
    if (v) s.status = v.status;
    else if (BUSY.includes(s.status)) Object.assign(s, { videoId: null, status: null });
  });
  paintShots();
  saveDraft();
}

async function shoot(i) {
  const s = script.shots[i];
  if (!s || s.sending || BUSY.includes(s.status)) return;
  const prompt = shotPrompt(s);
  s.error = !prompt ? 'Опиши, что происходит в сцене.'
    : prompt.length > MAX_PROMPT ? tooLong(prompt)
      : state.mode === 'image' && !state.image && !state.imageUrl ? 'Выбери фото героя выше или переключись на «Из идеи».' : '';
  if (s.error) { paintShots(); return; }
  s.sending = true;
  paintShots();
  try {
    if (!(await okPrice(shotPrice(s), shotLen(s)))) return;
    const video = await sendVideo(prompt, shotLen(s));
    Object.assign(s, { videoId: video.id, status: video.status });
    toast(`Сцена ${i + 1} в работе. Можно снимать следующую.`);
  } catch (err) { s.error = err.message; }
  finally { s.sending = false; paintShots(); saveDraft(); }
}

$('#shots').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const i = Number(b.closest('.shot').dataset.i);
  if (b.dataset.act === 'shoot') shoot(i);
  else { const v = shotVideo(script.shots[i]); if (v) openViewer(v); }
});
$('#shots').addEventListener('input', (e) => {
  const s = script.shots[Number(e.target.closest('.shot')?.dataset.i)];
  if (!s) return;
  s.text = e.target.value;
  if (s.error) { s.error = ''; paintShots(); }
  saveDraft();
});

// ---------- Десктоп: клавиши, перетаскивание, вставка ----------
// На Windows и Linux вместо ⌘ — Ctrl.
if (!/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) $('#hotkeyMod').textContent = 'Ctrl';

$('#latestMedia').addEventListener('click', () => {
  const v = state.videos.find((x) => x.id === $('#latest').dataset.id);
  if (v) openViewer(v);
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !$('#app').hidden && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    $('#genForm').requestSubmit();
  }
});

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e) || $('#app').hidden) return;
  e.preventDefault();
  dragDepth++;
  $('#dropzone').hidden = false;
});
window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $('#dropzone').hidden = true;
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $('#dropzone').hidden = true;
  const vid = [...e.dataTransfer.files].find((x) => /^video\//.test(x.type));
  if (vid) { setMode('swap'); useSwapFile(vid); return; }
  const f = [...e.dataTransfer.files].find((x) => /^image\//.test(x.type));
  if (f) usePhotoFile(f);
  else toast('Перетащи картинку (JPG, PNG, WebP) или видео (MP4, MOV)');
});
document.addEventListener('paste', (e) => {
  if ($('#app').hidden) return;
  const item = [...(e.clipboardData?.items || [])].find((x) => /^image\//.test(x.type));
  if (!item) return;
  e.preventDefault();
  usePhotoFile(item.getAsFile());
});

// ---------- Черновик: форма открывается такой, какой её оставили ----------
const DRAFT = window.__kadrDemo ? 'kadr_draft_demo' : 'kadr_draft';
const DRAFT_PHOTO = `${DRAFT}_photo`; // отдельно: фото большое, незачем переписывать его на каждую букву
let draftReady = false; // пока форма не восстановлена, не затираем сохранённое пустым

function saveDraft() {
  if (!draftReady) return;
  const { mode, model, duration, aspect, photoModel, photoAspect, sheetModel, gender, swapRes, swapTarget, style, imageUrl } = state;
  if (inStory) script.story = $('#prompt').value;
  const one = inStory ? single : { text: $('#prompt').value, modelPrompt: state.modelPrompt };
  const { open, story, total, tips, note } = script;
  const shots = script.shots.map(({ sending, error, ...s }) => s);
  try {
    localStorage.setItem(DRAFT, JSON.stringify({
      mode, model, duration, aspect, photoModel, photoAspect, sheetModel, gender, swapRes, swapTarget, style, imageUrl,
      prompt: one.text, modelPrompt: one.modelPrompt, script: { open, story, total, shots, tips, note },
    }));
  } catch {}
}

function savePhotoDraft() {
  if (!draftReady) return;
  try {
    if (state.image) localStorage.setItem(DRAFT_PHOTO, state.image);
    else localStorage.removeItem(DRAFT_PHOTO);
  } catch { localStorage.removeItem(DRAFT_PHOTO); } // не влезло: лучше без фото, чем со старым
}

function restoreDraft() {
  let d = {};
  let image = null;
  try {
    d = JSON.parse(localStorage.getItem(DRAFT)) || {};
    image = localStorage.getItem(DRAFT_PHOTO);
  } catch {}
  // Берём только то, что приложение ещё умеет: модели и форматы со временем меняются.
  if (VIDEO_MODELS[d.model]) state.model = d.model;
  if (VIDEO_MODELS[state.model].lengths.includes(d.duration)) state.duration = d.duration;
  if (VIDEO_ASPECTS.includes(d.aspect)) state.aspect = d.aspect;
  if (PHOTO_MODELS[d.photoModel]) state.photoModel = d.photoModel;
  if (PHOTO_MODELS[d.sheetModel]) state.sheetModel = d.sheetModel;
  if (['man', 'woman', 'person'].includes(d.gender)) state.gender = d.gender;
  if (SWAP.perSec[d.swapRes]) state.swapRes = d.swapRes;
  if (TARGETS.some(([t]) => t === d.swapTarget)) state.swapTarget = d.swapTarget;
  if (PHOTO_ASPECTS.includes(d.photoAspect)) state.photoAspect = d.photoAspect;
  if (STYLES.some((x) => x.id === d.style)) state.style = d.style;
  if (d.modelPrompt?.ru && d.modelPrompt.ru === d.prompt) setPrompt(d.modelPrompt.ru, d.modelPrompt.en);
  else setPrompt(d.prompt || '');
  const sc = d.script || {};
  Object.assign(script, {
    open: !!sc.open, story: sc.story || '', note: sc.note || '',
    total: [15, 30, 45].includes(sc.total) ? sc.total : 15,
    shots: Array.isArray(sc.shots) ? sc.shots.filter((s) => s && s.ru) : [],
    tips: Array.isArray(sc.tips) ? sc.tips : [],
  });
  renderScript();
  setMode(PROMPT[d.mode] ? d.mode : 'image');
  setPhoto({ image, imageUrl: d.imageUrl || null });
  draftReady = true;
}

function forgetDraft() {
  scriptRun++;
  Object.assign(script, { open: false, story: '', total: 15, shots: [], tips: [], note: '' });
  renderScript();
  syncField();
  setPrompt('');
  setPhoto();
  $('#improved').hidden = true;
  localStorage.removeItem(DRAFT);
  localStorage.removeItem(DRAFT_PHOTO);
}

// ---------- Старт ----------
// Если на сервере уже новая версия, а страница старая — перезагружаемся сами.
// Но не посреди дела: отправка, открытое окно или ответ помощника пропали бы. Проверим при следующем возврате.
function midWork() {
  return $('#go').disabled || $('#improve').disabled || $('#scriptGo').disabled || $('#findPeople').disabled || !!state.swap.file
    || !!document.querySelector('dialog[open]') || !$('#improved').hidden || script.shots.some((s) => s.sending);
}
async function checkVersion() {
  try {
    const v = await (await fetch('/api/version', { cache: 'no-store' })).json();
    $('#ver').textContent = `Версия ${v.version}${v.commit ? ' · ' + v.commit : ''}`;
    if (v.version && v.version !== APP_VERSION && !midWork() && !sessionStorage.getItem('kadr_reloaded_' + v.version)) {
      sessionStorage.setItem('kadr_reloaded_' + v.version, '1');
      location.reload();
    }
  } catch {}
}
checkVersion();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
restoreDraft();
if (!pw()) showLock();
else enter()
  .catch((err) => { if (err.message !== 'Неверный пароль') showLock(err.message); });
