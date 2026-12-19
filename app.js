// Кадр — клиент. Без фреймворков.
const $ = (s) => document.querySelector(s);
const APP_VERSION = 'v15'; // менять вместе с VERSION в api/_lib.js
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
const MODEL_NAME = Object.fromEntries(
  [...Object.entries(VIDEO_MODELS), ...Object.entries(PHOTO_MODELS)].map(([k, v]) => [k, v.name]),
);
const VIDEO_ASPECTS = ['9:16', '1:1', '16:9'];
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
function ask({ title, text = '', ok, danger = false }) {
  const d = $('#ask');
  $('#askTitle').textContent = title;
  $('#askText').textContent = text;
  $('#askText').hidden = !text;
  $('#askOk').querySelector('span').textContent = ok;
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
  showLock();
});

// ---------- Режимы и настройки ----------
document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

const PROMPT = {
  image: ['Что происходит в кадре', 'Медленный пролёт дрона, золотой час'],
  idea: ['Опиши идею', 'Бегун на рассвете в горах Алматы, камера летит следом'],
  photo: ['Что на фото', 'Портрет бегуна на рассвете, горы Алматы на фоне'],
};

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.mode').forEach((b) => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on);
  });
  const photo = mode === 'photo';
  $('#photoBlock').hidden = mode === 'idea';
  $('#photoBlock').classList.toggle('is-compact', photo);
  $('#pickTitle').textContent = photo ? 'Добавить фото-образец' : 'Выбери фото';
  $('#pickHint').textContent = photo ? 'по желанию' : 'оно станет первым кадром';
  $('#durationRow').hidden = photo;
  $('#promptLabel').textContent = PROMPT[mode][0];
  $('#prompt').placeholder = PROMPT[mode][1];
  renderIdeas();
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
  if (photo) {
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
  updateCost();
}

document.querySelectorAll('.seg').forEach((seg) => {
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const name = seg.dataset.name;
    const v = b.dataset.v;
    const photo = state.mode === 'photo';
    if (name === 'model') photo ? (state.photoModel = v) : (state.model = v);
    else if (name === 'aspect') photo ? (state.photoAspect = v) : (state.aspect = v);
    else if (name === 'duration') state.duration = Number(v);
    renderSettings();
  });
});

function updateCost() {
  analyze();
  const c = state.mode === 'photo'
    ? PHOTO_MODELS[state.photoModel].price
    : VIDEO_MODELS[state.model].perSec * state.duration;
  $('#cost').textContent = `≈ $${c.toFixed(2)}`;
  $('#go').querySelector('span').textContent = state.mode === 'photo' ? 'Создать фото' : 'Создать видео';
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
});

function renderIdeas() {
  const list = state.mode === 'photo' ? PHOTO_IDEAS : IDEAS;
  $('#ideas').innerHTML = list.map((t) => `<button type="button" class="chip"><span>${t}</span></button>`).join('');
}

$('#ideas').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  setPrompt(b.textContent);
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

// Фото из выбора, перетаскивания или вставки (Cmd+V).
async function usePhotoFile(f) {
  if (!f || !/^image\//.test(f.type)) return;
  if (state.mode === 'idea') setMode('image');
  try {
    state.image = await shrink(f);
    state.imageUrl = null;
    $('#previewImg').src = state.image;
    $('#preview').hidden = false;
    $('#pick').hidden = true;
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

// ---------- Генерация ----------
$('#genForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  hideError();
  const prompt = promptForModel();
  const photo = state.mode === 'photo';
  if (state.mode === 'image' && !state.image && !state.imageUrl) return showError('Сначала выбери фото.');
  if (state.mode !== 'image' && !prompt) return showError(photo ? 'Опиши, что должно быть на фото.' : 'Опиши идею для видео.');

  // Ролик дороже $1 запускаем только после вопроса: одно случайное нажатие не должно стоить $4.
  const price = photo ? PHOTO_MODELS[state.photoModel].price : VIDEO_MODELS[state.model].perSec * state.duration;
  if (price >= 1) {
    const m = VIDEO_MODELS[state.model];
    const yes = await ask({
      title: `Создать видео за $${price.toFixed(2)}?`,
      text: `${m.name} · ${state.duration} сек. Сумма спишется с лимита.`,
      ok: `Создать за $${price.toFixed(2)}`,
    });
    if (!yes) return;
  }

  const go = $('#go');
  go.disabled = true;
  go.querySelector('span').textContent = photo ? 'Рисую… до минуты' : 'Отправляю…';
  try {
    if (photo) {
      const { video } = await api('/api/image', {
        method: 'POST',
        body: JSON.stringify({
          prompt, image: state.image, aspect: state.photoAspect, model: state.photoModel, style: state.style,
        }),
      });
      state.videos.unshift(video);
      renderGrid();
      loadBalance();
      openViewer(video);
    } else {
      const { video } = await api('/api/generate', {
        method: 'POST',
        body: JSON.stringify({
          prompt,
          image: state.mode === 'image' ? state.image : null,
          image_url: state.mode === 'image' && !state.image ? state.imageUrl : null,
          aspect: state.aspect,
          duration: state.duration,
          model: state.model,
          style: state.style,
        }),
      });
      state.videos.unshift(video);
      renderGrid();
      watch(video);
      loadBalance();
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
  $('#again').querySelector('span').textContent = photo ? 'Оживить' : 'Повторить';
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
  if (v.mode === 'photo') {
    // «Оживить»: готовое фото становится первым кадром видео.
    setMode('image');
    try {
      const blob = await (await fetch(v.video_url)).blob();
      state.image = await shrink(blob);
      state.imageUrl = null;
      $('#previewImg').src = state.image;
      $('#preview').hidden = false;
      $('#pick').hidden = true;
      setPrompt('');
      toast('Фото уже в кадре. Опиши движение и выбери стиль.');
    } catch {
      toast('Не получилось взять это фото');
    }
  } else {
    setMode(v.mode === 'image' ? 'image' : 'idea');
    setPrompt((v.prompt || '').replace(/ · [^·]+$/, ''));
    if (v.mode === 'image' && v.image_url) {
      // То же фото уже лежит на сервере: берём его, выбирать заново не нужно.
      state.image = null;
      state.imageUrl = v.image_url;
      $('#previewImg').src = v.image_url;
      $('#preview').hidden = false;
      $('#pick').hidden = true;
      toast('Фото и описание вернул в поле, можно править.');
    }
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

$('#del').addEventListener('click', async () => {
  const v = state.open;
  if (!v) return;
  if (await ask({ title: 'Удалить эту работу?', text: 'Вернуть её не получится.', ok: 'Удалить', danger: true })) { closeViewer(); removeVideo(v); }
});

async function removeVideo(v) {
  try {
    await api(`/api/videos?id=${v.id}`, { method: 'DELETE' });
    state.videos = state.videos.filter((x) => x.id !== v.id);
    renderGrid();
  } catch (err) { toast(err.message); }
}

// ---------- Мелочи ----------
function showError(msg) { $('#formError').textContent = msg; $('#formError').hidden = false; }
function hideError() { $('#formError').hidden = true; }
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3200);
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

function analyze() {
  if (!$('#checks')) return;
  const t = $('#prompt').value.trim();
  const photo = state.mode === 'photo';
  const list = CHECKS.filter((c) => !(state.mode === 'image' && c.id === 'where'));
  const res = list.map((c) => ({ ...c, ok: !!t && c.test(t, state.style) }));
  $('#checks').innerHTML = res.map((c) => `<span class="check ${c.ok ? 'is-ok' : ''}"><span>${c.ok ? '✓ ' : ''}${c.label}</span></span>`).join('');
  const words = t ? t.split(/\s+/).length : 0;
  const steps = (t.match(new RegExp(RX.steps.source, 'giu')) || []).length;
  let warn = '';
  if (!t) warn = '';
  else if (words < 5) warn = 'Слишком коротко: модель додумает сама, и часто приходится переделывать. Добавь детали.';
  else if (words > 90) warn = 'Длинно: после 60–70 слов модели теряют детали. Оставь главное.';
  else if (!photo && steps >= 1 && state.duration <= 5) warn = 'Для 5 секунд хватит одного действия. Убери «потом» или возьми 10 сек. Несколько сцен лучше разбить кнопкой «Сценарий по сценам».';
  else if (!photo && steps >= 2) warn = 'Несколько сцен в одном ролике модели путают. Разбей на сцены: одну сцену переснять дешевле.';
  else if (RX.text.test(t)) warn = 'Надписи модели часто искажают. Добавь текст потом при монтаже.';
  $('#warn').textContent = warn;
  $('#warn').hidden = !warn;
  $('#coach').classList.toggle('is-good', !!t && !warn && res.every((c) => c.ok));
  // Пока поле пустое, помощник не занимает место и не отодвигает кнопку «Создать».
  $('#coach').classList.toggle('is-idle', !t && $('#improved').hidden && $('#script').hidden);
}
$('#prompt').addEventListener('input', () => {
  if (state.modelPrompt && $('#prompt').value !== state.modelPrompt.ru) state.modelPrompt = null;
  analyze();
});

// В поле всегда русский текст. Если помощник дал английскую версию для модели, она уходит при создании.
function setPrompt(ru, en) {
  $('#prompt').value = ru || en || '';
  state.modelPrompt = ru && en ? { ru, en } : null;
  analyze();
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
  if (suggestion.prompt_ru || suggestion.prompt_en) setPrompt(suggestion.prompt_ru, suggestion.prompt_en);
  const photo = state.mode === 'photo';
  if (photo && PHOTO_MODELS[suggestion.model]) state.photoModel = suggestion.model;
  if (!photo && VIDEO_MODELS[suggestion.model]) {
    state.model = suggestion.model;
    state.duration = nearestLength(suggestion.model, suggestion.duration);
  }
  renderSettings();
  $('#improved').hidden = true;
  toast('Описание и настройки подставил');
});
$('#impClose').addEventListener('click', () => { $('#improved').hidden = true; analyze(); });

// ---------- Помощник: сценарий по сценам ----------
let scriptTotal = 15;
$('#scriptOpen').addEventListener('click', () => {
  $('#script').hidden = !$('#script').hidden;
  $('#improved').hidden = true;
  analyze();
});
$('#scriptTotal').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  scriptTotal = Number(b.dataset.v);
  $('#scriptTotal').querySelectorAll('button').forEach((x) => { x.classList.toggle('is-on', x === b); x.setAttribute('aria-pressed', x === b); });
});

let shots = [];
$('#scriptGo').addEventListener('click', async () => {
  const text = $('#prompt').value.trim();
  if (!text) { showError('Напиши идею в поле выше, а я разобью её на сцены.'); return; }
  hideError();
  const b = $('#scriptGo');
  b.disabled = true; b.querySelector('span').textContent = 'Пишу сценарий…';
  try {
    const r = await api('/api/assist', { method: 'POST', body: JSON.stringify({ task: 'script', text, total: scriptTotal }) });
    shots = (r.shots || []).slice(0, 9);
    const m = VIDEO_MODELS[state.model];
    const total = shots.reduce((a, s) => a + nearestLength(state.model, s.duration), 0);
    $('#shots').innerHTML = shots.map((s, i) => `<div class="shot">
        <span class="shot__n">${i + 1}</span>
        <div><div class="shot__t">${esc(s.title || 'Сцена')}</div><div class="shot__d">${nearestLength(state.model, s.duration)} сек · ${esc(s.prompt_ru || '')}</div></div>
        <button type="button" data-i="${i}">Взять</button>
      </div>`).join('')
      + (shots.length ? `<p class="shots__sum">Все сцены на ${m.name}: ${total} сек ≈ $${(m.perSec * total).toFixed(2)}${r.free ? ' · сценарий бесплатно' : r.cost != null ? ` · сценарий стоил $${Number(r.cost).toFixed(4)}` : ''}</p>` : '');
    $('#scriptTips').innerHTML = (r.tips || []).map((x) => `<li>${esc(x)}</li>`).join('');
    loadBalance();
  } catch (err) { showError(err.message); }
  finally { b.disabled = false; b.querySelector('span').textContent = 'Разбить на сцены'; }
});

$('#shots').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-i]');
  if (!b) return;
  const s = shots[Number(b.dataset.i)];
  if (!s) return;
  if (state.mode === 'photo') setMode('idea');
  setPrompt(s.prompt_ru, s.prompt_en);
  state.duration = nearestLength(state.model, s.duration);
  renderSettings();
  b.textContent = 'Взято';
  toast(`Сцена ${Number(b.dataset.i) + 1} в поле. Жми «Создать видео».`);
  $('#prompt').scrollIntoView({ behavior: 'smooth', block: 'center' });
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
  const f = [...e.dataTransfer.files].find((x) => /^image\//.test(x.type));
  if (f) usePhotoFile(f);
  else toast('Перетащи картинку: JPG, PNG или WebP');
});
document.addEventListener('paste', (e) => {
  if ($('#app').hidden) return;
  const item = [...(e.clipboardData?.items || [])].find((x) => /^image\//.test(x.type));
  if (!item) return;
  e.preventDefault();
  usePhotoFile(item.getAsFile());
});

// ---------- Старт ----------
// Если на сервере уже новая версия, а страница старая — перезагружаемся сами.
async function checkVersion() {
  try {
    const v = await (await fetch('/api/version', { cache: 'no-store' })).json();
    $('#ver').textContent = `Версия ${v.version}${v.commit ? ' · ' + v.commit : ''}`;
    if (v.version && v.version !== APP_VERSION && !sessionStorage.getItem('kadr_reloaded_' + v.version)) {
      sessionStorage.setItem('kadr_reloaded_' + v.version, '1');
      location.reload();
    }
  } catch {}
}
checkVersion();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
setMode('image');
if (!pw()) showLock();
else enter()
  .catch((err) => { if (err.message !== 'Неверный пароль') showLock(err.message); });
