// Коннектор Кадра для Claude (MCP, Streamable HTTP без потоков: один запрос — один JSON-ответ).
// Вход через OAuth (страница /api/oauth/authorize) или заголовок Authorization: Bearer <пароль или код>.
import {
  MODELS, IMAGE_MODELS, ASPECTS, IMAGE_ASPECTS, STYLES, VERSION, HttpError,
  SWAP_MODEL, SWAP_PRICES, SWAP_MAX_SEC, EDIT_MODEL, EDIT_PRICE, EDIT_MAX_SEC,
  resolveWho, dbList, leftOf, orKeyInfo,
} from './_lib.js';
import {
  createVideo, createPhoto, refreshStatus, assist, checkPrompt, videoQuote, photoQuote,
  createSheet, sheetQuote, SHEET_MODEL, SHEET_GENDERS, createSwap, swapQuote,
} from './_core.js';
import { verify, whoFromPayload, origin } from './_oauth.js';

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const STYLE_IDS = Object.keys(STYLES);
const usd = (n) => `$${Number(n).toFixed(n < 0.01 ? 4 : 2)}`;

const INSTRUCTIONS = [
  'Кадр — личный генератор видео и фото пользователя. Все генерации платные и списываются с его ключа OpenRouter (у участников — с личного лимита).',
  'Порядок работы: 1) kadr_guide или check_prompt (бесплатно); 2) при необходимости improve_prompt или build_scenario (обычно бесплатно);',
  '3) quote_price, покажи цену пользователю и получи его согласие; 4) generate_photo или generate_video с confirm_price_usd, равным цене;',
  '5) для видео — check_video, пока статус не completed (обычно 1–5 минут).',
  'Советуй сначала короткий тест (5 сек), одно действие на ролик, промпт на английском 30–60 слов.',
  'Чтобы герой не менялся от кадра к кадру, сначала сделай generate_character_sheet по фото человека (лист 16:9: спереди, со спины, крупно лицо),',
  'потом передавай ссылку на лист в reference_image_url для generate_photo или в first_frame_url для generate_video.',
  'Чтобы заменить человека в готовом видео (звук и губы остаются как в оригинале), используй swap_person: quote_price с kind: swap и длиной видео, согласие пользователя, потом swap_person и check_video.',
  'Чтобы заменить предмет (например, кольцо в руке на кальян), используй replace_object: quote_price с kind: object. Людей и предмет в одном видео меняй по очереди: второй запуск — по ссылке на готовый результат первого.',
].join(' ');

// ---------- Описание инструментов ----------
const free = { readOnlyHint: true, openWorldHint: false };
const paid = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

const TOOLS = [
  {
    name: 'kadr_guide',
    title: 'Модели, цены и правила',
    description: 'Бесплатно. Модели видео и фото Кадра, допустимые длины и форматы, цены, кино-стили и правила хорошего промпта.',
    inputSchema: { type: 'object', properties: {} },
    annotations: free,
  },
  {
    name: 'check_prompt',
    title: 'Проверить промпт',
    description: 'Бесплатно, без ИИ. Проверяет, есть ли в промпте объект, действие, место, камера и свет, и предупреждает о типичных ошибках, на которых теряются деньги.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Текст промпта' },
        kind: { type: 'string', enum: ['video', 'photo'], default: 'video' },
        duration: { type: 'integer', description: 'Длина видео, сек', default: 5 },
        style: { type: 'string', enum: STYLE_IDS },
      },
      required: ['text'],
    },
    annotations: free,
  },
  {
    name: 'improve_prompt',
    title: 'Улучшить промпт',
    description: 'Обычно бесплатно (бесплатная модель OpenRouter), иначе примерно $0.0003–0.002. Переписывает промпт на английском, объясняет по-русски, что исправлено, и советует модель и длину с ценой.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Черновик промпта или идея' },
        kind: { type: 'string', enum: ['video', 'photo'], default: 'video' },
        mode: { type: 'string', enum: ['idea', 'image', 'photo'], description: 'idea — видео из текста, image — видео из фото (первый кадр), photo — новое фото' },
        model: { type: 'string' },
        duration: { type: 'integer' },
        style: { type: 'string', enum: STYLE_IDS },
      },
      required: ['text'],
    },
    annotations: paid,
  },
  {
    name: 'build_scenario',
    title: 'Сценарий по сценам',
    description: 'Обычно бесплатно, иначе примерно $0.001–0.002. Разбивает идею на короткие сцены (каждая — отдельный ролик 5–10 сек) и считает общую цену для выбранной модели.',
    inputSchema: {
      type: 'object',
      properties: {
        idea: { type: 'string' },
        total_seconds: { type: 'integer', enum: [15, 30, 45], default: 15 },
        model: { type: 'string', enum: Object.keys(MODELS), default: 'alibaba/wan-3.0' },
      },
      required: ['idea'],
    },
    annotations: paid,
  },
  {
    name: 'quote_price',
    title: 'Узнать цену',
    description: 'Бесплатно. Примерная цена генерации до запуска. Эту цену нужно показать пользователю и передать в confirm_price_usd.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['video', 'photo', 'sheet', 'swap', 'object'], description: 'sheet — лист персонажа, swap — замена человека в готовом видео, object — замена предмета в готовом видео' },
        model: { type: 'string' },
        duration: { type: 'number', description: 'Для видео; для swap и object — длина исходного видео в секундах' },
        resolution: { type: 'string', enum: Object.keys(SWAP_PRICES), description: 'Только для swap, по умолчанию 720p' },
      },
      required: ['kind'],
    },
    annotations: free,
  },
  {
    name: 'generate_photo',
    title: 'Создать фото',
    description: 'ТРАТИТ ДЕНЬГИ (примерно $0.035–0.08 за фото). Сначала узнай цену через quote_price и получи согласие пользователя. Ответ приходит сразу (до минуты).',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Что на фото (лучше на английском, 30–60 слов)' },
        model: { type: 'string', enum: Object.keys(IMAGE_MODELS), default: 'bytedance-seed/seedream-5-5' },
        aspect: { type: 'string', enum: IMAGE_ASPECTS, default: '3:4' },
        style: { type: 'string', enum: STYLE_IDS.filter((s) => STYLES[s].photo) },
        reference_image_url: { type: 'string', description: 'https-ссылка на фото-образец (по желанию)' },
        confirm_price_usd: { type: 'number', description: 'Цена из quote_price, с которой согласился пользователь' },
      },
      required: ['prompt', 'confirm_price_usd'],
    },
    annotations: paid,
  },
  {
    name: 'generate_character_sheet',
    title: 'Лист персонажа',
    description: 'ТРАТИТ ДЕНЬГИ (как одно фото, примерно $0.035–0.08). Сначала quote_price с kind: sheet и согласие пользователя. По фото человека делает один лист 16:9 на сером студийном фоне: слева во весь рост спереди с размытым лицом, в центре со спины, справа крупный план лица. Лицо и причёска берутся с фото, одежда одинаковая на всех трёх. Лист потом служит референсом (reference_image_url) для кадров и первым кадром (first_frame_url) для видео.',
    inputSchema: {
      type: 'object',
      properties: {
        reference_image_url: { type: 'string', description: 'https-ссылка на фото человека (селфи, лицо хорошо видно)' },
        outfit: { type: 'string', description: 'Одежда и обувь, лучше на английском: например, a black tuxedo, a crisp white shirt, a black bow tie and black patent shoes' },
        gender: { type: 'string', enum: Object.keys(SHEET_GENDERS), default: 'man', description: 'man — мужчина, woman — женщина, person — без пола' },
        build: { type: 'string', description: 'Телосложение (по желанию), по умолчанию a lean, athletic build' },
        model: { type: 'string', enum: Object.keys(IMAGE_MODELS), default: SHEET_MODEL },
        confirm_price_usd: { type: 'number', description: 'Цена из quote_price, с которой согласился пользователь' },
      },
      required: ['reference_image_url', 'outfit', 'confirm_price_usd'],
    },
    annotations: paid,
  },
  {
    name: 'generate_video',
    title: 'Создать видео',
    description: 'ТРАТИТ ДЕНЬГИ ($0.08–0.10 за секунду: 5 сек ≈ $0.40–0.50). Сначала узнай цену через quote_price и получи согласие пользователя. Видео готовится 1–5 минут, проверяй через check_video.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Что происходит (лучше на английском, одно действие на ~5 сек)' },
        model: { type: 'string', enum: Object.keys(MODELS), default: 'alibaba/wan-3.0' },
        duration: { type: 'integer', description: 'Секунды: Wan 3.0 2–30, HappyWan 2–45, Muse 2 4–30', default: 5 },
        aspect: { type: 'string', enum: ASPECTS, default: '9:16' },
        style: { type: 'string', enum: STYLE_IDS },
        first_frame_url: { type: 'string', description: 'https-ссылка на фото, которое станет первым кадром (по желанию)' },
        confirm_price_usd: { type: 'number', description: 'Цена из quote_price, с которой согласился пользователь' },
      },
      required: ['prompt', 'confirm_price_usd'],
    },
    annotations: paid,
  },
  {
    name: 'swap_person',
    title: 'Заменить человека в видео',
    description: `ТРАТИТ ДЕНЬГИ (${SWAP_PRICES['720p']} $/сек в 720p, ${SWAP_PRICES['1080p']} $/сек в 1080p: 10 сек ≈ $0.30 / $0.60, оплата на Replicate). Сначала quote_price с kind: swap и длиной видео, потом согласие пользователя. Берёт готовое видео (https, MP4, до ${SWAP_MAX_SEC} сек) и 1–3 фото людей и возвращает то же видео, где люди заменены: движение, камера, фон и исходный звук остаются, губы двигаются под исходный звук. Предметы в руках не меняет. Готовится несколько минут, проверяй через check_video.`,
    inputSchema: {
      type: 'object',
      properties: {
        video_url: { type: 'string', description: 'https-ссылка на исходное видео (MP4)' },
        duration_seconds: { type: 'number', description: 'Длина исходного видео в секундах (как в quote_price)' },
        people: {
          type: 'array', minItems: 1, maxItems: 3,
          description: 'Кого на кого менять: по одному элементу на каждое фото, по порядку',
          items: {
            type: 'object',
            properties: {
              photo_url: { type: 'string', description: 'https-ссылка на фото нового человека (лицо хорошо видно)' },
              who_en: { type: 'string', description: 'Кого в видео заменить, на английском: например, curly-haired man in a brown vest' },
              where: { type: 'string', enum: ['left', 'center', 'right', 'foreground', 'background'] },
            },
            required: ['photo_url'],
          },
        },
        instruction: { type: 'string', description: 'Дополнительно для модели, на английском (по желанию)' },
        resolution: { type: 'string', enum: Object.keys(SWAP_PRICES), default: '720p' },
        confirm_price_usd: { type: 'number', description: 'Цена из quote_price, с которой согласился пользователь' },
      },
      required: ['video_url', 'duration_seconds', 'people', 'confirm_price_usd'],
    },
    annotations: paid,
  },
  {
    name: 'replace_object',
    title: 'Заменить предмет в видео',
    description: `ТРАТИТ ДЕНЬГИ (${EDIT_PRICE} $/сек: 10 сек ≈ $0.45, оплата на Replicate). Сначала quote_price с kind: object и длиной видео, потом согласие пользователя. Берёт готовое видео (https, MP4, до ${EDIT_MAX_SEC} сек) и меняет один предмет на другой, звук и всё остальное остаются. Предмет в движущейся руке — самый трудный случай, результат может не выйти с первого раза. Готовится несколько минут, проверяй через check_video.`,
    inputSchema: {
      type: 'object',
      properties: {
        video_url: { type: 'string', description: 'https-ссылка на исходное видео (MP4)' },
        duration_seconds: { type: 'number', description: 'Длина исходного видео в секундах (как в quote_price)' },
        what: { type: 'string', description: 'Что в видео заменить, лучше на английском: например, the gold ring in his hand' },
        to: { type: 'string', description: 'На что заменить: например, a small glass hookah' },
        object_photo_url: { type: 'string', description: 'https-ссылка на фото нового предмета (по желанию)' },
        confirm_price_usd: { type: 'number', description: 'Цена из quote_price, с которой согласился пользователь' },
      },
      required: ['video_url', 'duration_seconds', 'what', 'to', 'confirm_price_usd'],
    },
    annotations: paid,
  },
  {
    name: 'check_video',
    title: 'Проверить видео',
    description: 'Бесплатно. Статус видео по id; когда готово — ссылка на файл.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    annotations: { ...free, openWorldHint: true },
  },
  {
    name: 'list_my_media',
    title: 'Мои работы',
    description: 'Бесплатно. Последние видео и фото пользователя со ссылками и ценой.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', default: 10, maximum: 50 } } },
    annotations: free,
  },
  {
    name: 'get_balance',
    title: 'Остаток',
    description: 'Бесплатно. Сколько денег осталось: у участника — по личному лимиту, у владельца — по ключу OpenRouter.',
    inputSchema: { type: 'object', properties: {} },
    annotations: free,
  },
];

// ---------- Выполнение ----------
const text = (t) => ({ content: [{ type: 'text', text: t }] });
const json = (o, note = '') => ({ content: [{ type: 'text', text: (note ? `${note}\n\n` : '') + JSON.stringify(o, null, 2) }], structuredContent: o });

function mediaSummary(v) {
  return {
    id: v.id, kind: v.mode === 'photo' ? 'photo' : 'video', status: v.status, prompt: v.prompt, model: v.model,
    duration: v.duration, aspect: v.aspect, url: v.video_url || null, cost_usd: v.cost, error: v.error || null, created_at: v.created_at,
  };
}

function needConfirm(price, given) {
  if (given == null || Number(given) + 1e-9 < price) {
    return text(`Цена: около ${usd(price)}. Ничего не потрачено. Покажи цену пользователю и, если он согласен, вызови снова с confirm_price_usd: ${price}.`);
  }
  return null;
}

async function runTool(who, name, a = {}) {
  switch (name) {
    case 'kadr_guide':
      return json({
        video_models: Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, { name: m.label, usd_per_second: m.perSec, seconds: [m.min, m.max], photo_as: m.imageAs === 'reference' ? 'образец' : 'первый кадр' }])),
        photo_models: Object.fromEntries(Object.entries(IMAGE_MODELS).map(([k, m]) => [k, { name: m.label, approx_usd: m.price, resolution: m.resolution }])),
        video_aspects: ASPECTS, photo_aspects: IMAGE_ASPECTS,
        styles: Object.fromEntries(Object.entries(STYLES).map(([k, s]) => [k, { name: s.label, video: !!s.video, photo: !!s.photo }])),
        character_sheet: { tool: 'generate_character_sheet', default_model: SHEET_MODEL, aspect: '16:9', genders: Object.keys(SHEET_GENDERS), use: 'Лист из 3 ракурсов по фото человека; потом ссылка на него идёт в reference_image_url или first_frame_url, чтобы лицо не менялось' },
        person_swap: { tool: 'swap_person', model: SWAP_MODEL, usd_per_second: SWAP_PRICES, max_seconds: SWAP_MAX_SEC, photos: '1–3', keeps: 'движение, камеру, фон, исходный звук и губы', not: 'предметы в руках не меняет' },
        object_swap: { tool: 'replace_object', model: EDIT_MODEL, usd_per_second: EDIT_PRICE, max_seconds: EDIT_MAX_SEC, photo: 'по желанию, 1', keeps: 'всё, кроме выбранного предмета, и звук' },
        rules: ['Один объект и одно действие на ~5 сек', 'Место, камера, свет, настроение', '30–60 слов, лучше на английском', 'Без надписей в кадре', 'Сначала тест 5 сек на дешёвой модели'],
      });
    case 'check_prompt':
      return json(checkPrompt(a));
    case 'quote_price': {
      if (a.kind === 'photo') { const q = photoQuote(a); return json({ ...q, price_usd: q.price }, `Фото: около ${usd(q.price)}.`); }
      if (a.kind === 'object') { const q = swapQuote({ ...a, target: 'object' }); return json({ ...q, price_usd: q.price }, `Замена предмета, ${q.duration} сек: около ${usd(q.price)}.`); }
      if (a.kind === 'swap') { const q = swapQuote(a); return json({ ...q, price_usd: q.price }, `Замена человека, ${q.duration} сек в ${q.resolution}: около ${usd(q.price)}.`); }
      if (a.kind === 'sheet') { const q = sheetQuote(a); return json({ ...q, price_usd: q.price }, `Лист персонажа (${IMAGE_MODELS[q.model].label}): около ${usd(q.price)}.`); }
      const q = videoQuote(a);
      return json({ ...q, price_usd: q.price }, `Видео ${q.duration} сек: около ${usd(q.price)}.`);
    }
    case 'improve_prompt': {
      const r = await assist(who, { task: 'improve', text: a.text, kind: a.kind, mode: a.mode, model: a.model, duration: a.duration, style: a.style });
      if (r.model && MODELS[r.model]) {
        const q = videoQuote({ model: r.model, duration: r.duration });
        r.recommended = { model: q.model, duration: q.duration, price_usd: q.price };
      } else if (r.model && IMAGE_MODELS[r.model]) {
        r.recommended = { model: r.model, price_usd: IMAGE_MODELS[r.model].price };
      }
      return json(r, r.free ? 'Помощник: бесплатно.' : `${r.free ? 'Помощник: бесплатно.' : `Помощник стоил ${r.cost != null ? usd(r.cost) : 'меньше цента'}.`}`);
    }
    case 'build_scenario': {
      const r = await assist(who, { task: 'script', text: a.idea, total: a.total_seconds });
      const model = MODELS[a.model] ? a.model : 'alibaba/wan-3.0';
      const shots = (r.shots || []).map((s) => ({ ...s, ...videoQuote({ model, duration: s.duration }) }));
      const total = shots.reduce((x, s) => x + s.price, 0);
      return json({ model, shots, total_price_usd: Math.round(total * 100) / 100, tips: r.tips, cost: r.cost },
        `Сценарий из ${shots.length} сцен, все на ${MODELS[model].label}: около ${usd(total)}. ${r.free ? 'Помощник: бесплатно.' : `Помощник стоил ${r.cost != null ? usd(r.cost) : 'меньше цента'}.`}`);
    }
    case 'generate_photo': {
      const q = photoQuote(a);
      const stop = needConfirm(q.price, a.confirm_price_usd);
      if (stop) return stop;
      const v = await createPhoto(who, { prompt: a.prompt, model: q.model, aspect: a.aspect, style: a.style, image_url: a.reference_image_url });
      const r = json(mediaSummary(v), `Фото готово: ${v.video_url}`);
      r.content.push({ type: 'resource_link', uri: v.video_url, name: 'Фото из Кадра', mimeType: 'image/png' });
      return r;
    }
    case 'generate_character_sheet': {
      const q = sheetQuote(a);
      const stop = needConfirm(q.price, a.confirm_price_usd);
      if (stop) return stop;
      const v = await createSheet(who, { outfit: a.outfit, gender: a.gender, build: a.build, model: q.model, image_url: a.reference_image_url });
      const r = json(mediaSummary(v), `Лист персонажа готов: ${v.video_url}\nДальше передавай эту ссылку в reference_image_url (фото) или first_frame_url (видео).`);
      r.content.push({ type: 'resource_link', uri: v.video_url, name: 'Лист персонажа из Кадра', mimeType: 'image/png' });
      return r;
    }
    case 'generate_video': {
      const q = videoQuote(a);
      const stop = needConfirm(q.price, a.confirm_price_usd);
      if (stop) return stop;
      const v = await createVideo(who, { prompt: a.prompt, model: q.model, duration: q.duration, aspect: a.aspect, style: a.style, image_url: a.first_frame_url });
      return json(mediaSummary(v), `Видео запущено (около ${usd(q.price)}). Проверяй через check_video с id ${v.id}, обычно 1–5 минут.`);
    }
    case 'swap_person': {
      const q = swapQuote({ duration: a.duration_seconds, resolution: a.resolution });
      const stop = needConfirm(q.price, a.confirm_price_usd);
      if (stop) return stop;
      const people = (Array.isArray(a.people) ? a.people : []).map((p) => ({ image_url: p?.photo_url, look: p?.who_en, look_en: p?.who_en, where: p?.where }));
      const v = await createSwap(who, { video_url: a.video_url, duration: a.duration_seconds, resolution: q.resolution, people, instruction: a.instruction });
      return json(mediaSummary(v), `Замена запущена (около ${usd(q.price)}). Проверяй через check_video с id ${v.id}, обычно несколько минут.`);
    }
    case 'replace_object': {
      const q = swapQuote({ duration: a.duration_seconds, target: 'object' });
      const stop = needConfirm(q.price, a.confirm_price_usd);
      if (stop) return stop;
      const v = await createSwap(who, { target: 'object', video_url: a.video_url, duration: a.duration_seconds, what: a.what, to: a.to, image_url: a.object_photo_url });
      return json(mediaSummary(v), `Замена предмета запущена (около ${usd(q.price)}). Проверяй через check_video с id ${v.id}, обычно несколько минут.`);
    }
    case 'check_video': {
      const v = await refreshStatus(who, a.id);
      const r = json(mediaSummary(v), v.status === 'completed' ? `Готово: ${v.video_url}` : `Статус: ${v.status}`);
      if (v.status === 'completed' && v.video_url) r.content.push({ type: 'resource_link', uri: v.video_url, name: 'Видео из Кадра', mimeType: 'video/mp4' });
      return r;
    }
    case 'list_my_media': {
      const rows = await dbList(who, Math.min(50, Math.max(1, Number(a.limit) || 10)));
      return json({ items: rows.map(mediaSummary) });
    }
    case 'get_balance': {
      if (who.role === 'member') {
        return json({ remaining_usd: leftOf(who.member), limit_usd: Number(who.member.limit_usd), spent_usd: Number(who.member.spent_usd) });
      }
      const { data } = await orKeyInfo();
      return json({ remaining_usd: data?.limit_remaining ?? null, limit_usd: data?.limit ?? null, spent_usd: data?.usage ?? null });
    }
    default:
      throw new HttpError(404, `Нет инструмента ${name}`);
  }
}

// ---------- JSON-RPC ----------
async function handleMessage(who, msg) {
  const { id, method, params = {} } = msg || {};
  const isNote = id === undefined || id === null;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const error = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

  if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return error(-32600, 'Invalid Request');
  if (isNote) return null; // notifications/initialized и т.п. — ответ не нужен

  try {
    if (method === 'initialize') {
      const want = params.protocolVersion;
      return reply({
        protocolVersion: PROTOCOLS.includes(want) ? want : '2025-06-18',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'kadr', title: 'Кадр', version: VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    if (method === 'ping') return reply({});
    if (method === 'tools/list') return reply({ tools: TOOLS });
    if (method === 'tools/call') {
      try {
        return reply(await runTool(who, params.name, params.arguments || {}));
      } catch (e) {
        return reply({ content: [{ type: 'text', text: e.message || 'Ошибка' }], isError: true });
      }
    }
    if (method === 'resources/list') return reply({ resources: [] });
    if (method === 'prompts/list') return reply({ prompts: [] });
    return error(-32601, `Method not found: ${method}`);
  } catch (e) {
    return error(-32603, e.message);
  }
}

async function whoFromRequest(req) {
  const h = String(req.headers.authorization || '');
  const token = /^Bearer\s+(.+)$/i.exec(h)?.[1]?.trim();
  if (!token) return null;
  const p = verify(token, 'a');
  if (p) return whoFromPayload(p);
  return resolveWho(token); // запасной путь: сам пароль или код в заголовке
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = typeof req.body === 'string' ? req.body : '';
  if (!raw) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    raw = Buffer.concat(chunks).toString('utf8');
  }
  return JSON.parse(raw || 'null');
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Allow', 'POST');
    return res.end();
  }

  const who = await whoFromRequest(req);
  if (!who) {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${origin(req)}/.well-known/oauth-protected-resource", scope="kadr"`);
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Нужен вход в Кадр' } }));
  }

  let body;
  try { body = await readBody(req); } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
  }

  const batch = Array.isArray(body);
  const out = (await Promise.all((batch ? body : [body]).map((m) => handleMessage(who, m)))).filter(Boolean);
  if (!out.length) { res.statusCode = 202; return res.end(); }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(batch ? out : out[0]));
}
