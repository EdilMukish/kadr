// Кадр — клиент. Без фреймворков.
const $ = (s) => document.querySelector(s);
const APP_VERSION = 'v9'; // менять вместе с VERSION в api/_lib.js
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

// ---------- API ----------
function pw() { return localStorage.getItem('kadr_pw') || ''; }

async function api(path, opts = {}) {
  const r = await fetch(path, {
    cache: 'no-store',
    ...opts,
    headers: { 'Content-Type': 'application/json', 'x-app-password': pw(), ...(opts.headers || {}) },
  });
  let data = {};
  try { data = await r.json(); } catch {}
  if (r.status === 401) { showLock(data.error || 'Неверный пароль или код'); throw new Error('Неверный пароль'); }
  if (!r.ok) throw new Error(data.error || `Ошибка ${r.status}`);
  return data;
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
    b.setAttribute('aria-selected', on);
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
  return items.map(([v, label]) => `<button type="button" data-v="${v}" class="${v === current ? 'is-on' : ''}">${label}</button>`).join('');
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
  const c = state.mode === 'photo'
    ? PHOTO_MODELS[state.photoModel].price
    : VIDEO_MODELS[state.model].perSec * state.duration;
  $('#cost').textContent = `≈ $${c.toFixed(2)}`;
  $('#go').querySelector('span').textContent = state.mode === 'photo' ? 'Создать фото' : 'Создать видео';
}

// ---------- Кино-стили ----------
function renderStyles() {
  const list = STYLES.filter((x) => state.mode !== 'photo' || x.photo !== false);
  $('#styles').innerHTML = `<button type="button" class="style style--none ${state.style ? '' : 'is-on'}" data-id="">Без стиля</button>`
    + list.map((x, i) => `<button type="button" class="style ${state.style === x.id ? 'is-on' : ''}" data-id="${x.id}"><i>${String(i + 1).padStart(2, '0')}</i>${x.label}</button>`).join('');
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
  $('#prompt').value = b.textContent;
  $('#prompt').focus();
});

// ---------- Фото ----------
$('#pick').addEventListener('click', () => $('#file').click());
$('#replace').addEventListener('click', () => $('#file').click());
$('#file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    state.image = await shrink(f);
    $('#previewImg').src = state.image;
    $('#preview').hidden = false;
    $('#pick').hidden = true;
    hideError();
  } catch {
    showError('Не получилось открыть это фото. Попробуй другое.');
  }
});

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
  const prompt = $('#prompt').value.trim();
  const photo = state.mode === 'photo';
  if (state.mode === 'image' && !state.image) return showError('Сначала выбери фото.');
  if (state.mode !== 'image' && !prompt) return showError(photo ? 'Опиши, что должно быть на фото.' : 'Опиши идею для видео.');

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
        else toast('Не получилось: ' + (video.error || video.status));
        return;
      }
    } catch {}
    state.timers.set(v.id, setTimeout(tick, 8000));
  };
  state.timers.set(v.id, setTimeout(tick, 5000));
}

function replace(video) {
  const i = state.videos.findIndex((x) => x.id === video.id);
  if (i >= 0) state.videos[i] = video;
  renderGrid();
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

function renderGrid() {
  const g = $('#grid');
  $('#empty').hidden = state.videos.length > 0;
  $('#count').textContent = state.videos.length ? String(state.videos.length) : '';
  g.innerHTML = state.videos.map((v) => {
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
    return `<button class="${cls}" data-id="${v.id}">${media}${kind}
      ${label ? `<span class="card__state">${label}</span>` : ''}
      ${v.prompt ? `<span class="card__shade">${esc(v.prompt)}</span>` : ''}
    </button>`;
  }).join('');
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

function openFailed(v) {
  if (confirm(`Не получилось: ${v.error || v.status}\n\nУдалить эту карточку?`)) removeVideo(v);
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
  $('#viewer').hidden = false;
  if (!photo) $('#player').play().catch(() => {});
}

function closeViewer() {
  $('#player').pause();
  $('#player').removeAttribute('src');
  $('#still').removeAttribute('src');
  $('#viewer').hidden = true;
  state.open = null;
}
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
      $('#previewImg').src = state.image;
      $('#preview').hidden = false;
      $('#pick').hidden = true;
      $('#prompt').value = '';
      toast('Фото уже в кадре. Опиши движение и выбери стиль.');
    } catch {
      toast('Не получилось взять это фото');
    }
  } else {
    setMode(v.mode === 'image' ? 'image' : 'idea');
    $('#prompt').value = (v.prompt || '').replace(/ · [^·]+$/, '');
    if (v.mode === 'image' && v.image_url) toast('Выбери фото ещё раз, текст я подставил');
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

$('#del').addEventListener('click', () => {
  const v = state.open;
  if (v && confirm('Удалить это видео?')) { closeViewer(); removeVideo(v); }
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

// ---------- Люди (только админ) ----------
let lastCode = null;

$('#peopleBtn').addEventListener('click', () => { $('#people').hidden = false; $('#codeBox').hidden = true; loadPeople(); });
$('#peopleClose').addEventListener('click', () => { $('#people').hidden = true; });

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
    if (!confirm(`Сделать новый код для «${m.name}»? Старый перестанет работать.`)) return;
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
