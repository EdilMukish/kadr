// Кадр — клиент. Без фреймворков.
const $ = (s) => document.querySelector(s);
const APP_VERSION = 'v7'; // менять вместе с VERSION в api/_lib.js
// $ за секунду при 720p и доступные длины — из OpenRouter (19 дек 2026).
const PRICE = { 'alibaba/wan-3.0': 0.10, 'alibaba/happywan': 0.10, 'meta/muse-video-2': 0.08 };
const LENGTHS = {
  'alibaba/wan-3.0': [5, 10, 15, 20, 30],
  'alibaba/happywan': [5, 10, 15, 20, 30, 45],
  'meta/muse-video-2': [5, 10, 15, 20, 30],
};
const MODEL_NAME = { 'alibaba/wan-3.0': 'Wan 3.0', 'alibaba/happywan': 'HappyWan', 'meta/muse-video-2': 'Muse Video 2' };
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
  if (r.status === 401) { showLock('Неверный пароль'); throw new Error('Неверный пароль'); }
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
    await loadVideos();
    $('#lock').hidden = true;
    $('#app').hidden = false;
    loadBalance();
  } catch (err) {
    if (err.message !== 'Неверный пароль') showLock(err.message);
  }
});

// ---------- Режимы и настройки ----------
document.querySelectorAll('.mode').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.mode').forEach((b) => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', on);
  });
  $('#photoBlock').hidden = mode !== 'image';
  updateAspectRow();
  $('#promptLabel').textContent = mode === 'image' ? 'Что происходит в кадре' : 'Опиши идею';
  $('#prompt').placeholder = mode === 'image'
    ? 'Медленный пролёт дрона, золотой час'
    : 'Бегун на рассвете в горах Алматы, камера летит следом';
  hideError();
}

document.querySelectorAll('.seg').forEach((seg) => {
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    seg.querySelectorAll('button').forEach((x) => x.classList.toggle('is-on', x === b));
    const name = seg.dataset.name;
    state[name] = name === 'duration' ? Number(b.dataset.v) : b.dataset.v;
    if (name === 'model') renderLengths();
    updateCost();
  });
});

// Длины зависят от модели.
function renderLengths() {
  const list = LENGTHS[state.model];
  if (!list.includes(state.duration)) state.duration = list.filter((x) => x <= state.duration).pop() || list[0];
  $('[data-name=duration]').innerHTML = list
    .map((s) => `<button type="button" data-v="${s}" class="${s === state.duration ? 'is-on' : ''}">${s}</button>`)
    .join('');
}

// Формат нужен для идеи и для Muse (у неё фото — образец, а не первый кадр).
function updateAspectRow() {
  $('#aspectRow').hidden = !(state.mode === 'idea' || state.model === 'meta/muse-video-2');
}

function updateCost() {
  updateAspectRow();
  const c = PRICE[state.model] * state.duration;
  $('#cost').textContent = `≈ $${c.toFixed(2)}`;
}

$('#ideas').innerHTML = IDEAS.map((t) => `<button type="button" class="chip"><span>${t}</span></button>`).join('');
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
  if (state.mode === 'image' && !state.image) return showError('Сначала выбери фото.');
  if (state.mode === 'idea' && !prompt) return showError('Опиши идею для видео.');

  const go = $('#go');
  go.disabled = true;
  go.querySelector('span').textContent = 'Отправляю…';
  try {
    const { video } = await api('/api/generate', {
      method: 'POST',
      body: JSON.stringify({
        prompt,
        image: state.mode === 'image' ? state.image : null,
        aspect: state.aspect,
        duration: state.duration,
        model: state.model,
      }),
    });
    state.videos.unshift(video);
    renderGrid();
    watch(video);
    toast('Видео в работе. Обычно это от 1 до 5 минут, длинные дольше.');
    $('.library').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    showError(err.message);
  } finally {
    go.disabled = false;
    go.querySelector('span').textContent = 'Создать видео';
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
    if (v.status === 'completed' && v.video_url) {
      media = `<video src="${esc(v.video_url)}#t=0.1" muted playsinline preload="metadata"></video>`;
    } else if (v.image_url) {
      media = `<img src="${esc(v.image_url)}" alt="" loading="lazy">`;
    } else {
      media = `<div class="card__idea">${esc((v.prompt || '').slice(0, 60))}</div>`;
    }
    const label = busy ? 'Генерирую' : failed ? 'Ошибка' : '';
    return `<button class="${cls}" data-id="${v.id}">${media}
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
  if (v.status === 'completed') openViewer(v);
  else if (BUSY.includes(v.status)) toast('Ещё генерируется. Я обновлю карточку, когда будет готово.');
  else openFailed(v);
});

function openFailed(v) {
  if (confirm(`Не получилось: ${v.error || v.status}\n\nУдалить эту карточку?`)) removeVideo(v);
}

// ---------- Просмотр ----------
function openViewer(v) {
  state.open = v;
  $('#player').src = v.video_url;
  $('#vPrompt').textContent = v.prompt || 'Без описания';
  const model = MODEL_NAME[v.model] || v.model;
  const date = new Date(v.created_at).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const cost = v.cost != null ? ` · $${Number(v.cost).toFixed(2)}` : '';
  $('#vMeta').textContent = `${model} · ${v.duration} сек · ${date}${cost}`;
  $('#viewer').hidden = false;
  $('#player').play().catch(() => {});
}

function closeViewer() {
  $('#player').pause();
  $('#player').removeAttribute('src');
  $('#viewer').hidden = true;
  state.open = null;
}
$('#close').addEventListener('click', closeViewer);

$('#save').addEventListener('click', async () => {
  const v = state.open;
  if (!v) return;
  try {
    const blob = await (await fetch(v.video_url)).blob();
    const file = new File([blob], `kadr-${v.id.slice(0, 8)}.mp4`, { type: 'video/mp4' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] }); // на айфоне: «Сохранить видео»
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

$('#again').addEventListener('click', () => {
  const v = state.open;
  if (!v) return;
  closeViewer();
  setMode(v.mode === 'image' ? 'image' : 'idea');
  $('#prompt').value = v.prompt || '';
  if (v.mode === 'image' && v.image_url) {
    toast('Выбери фото ещё раз, текст я подставил');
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
renderLengths();
updateCost();
if (!pw()) showLock();
else loadVideos()
  .then(() => { $('#app').hidden = false; loadBalance(); })
  .catch((err) => { if (err.message !== 'Неверный пароль') showLock(err.message); });
