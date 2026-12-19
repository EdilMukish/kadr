// POST /api/assist — помощник: улучшает промпт или разбивает идею на сцены.
// Работает на дешёвой текстовой модели через OpenRouter (доли цента за раз).
import { send, auth, readJson, orChat, reserve, addSpent, leftOf } from './_lib.js';

// Дешёвые модели с запасным вариантом (OpenRouter сам переключится, если первая недоступна).
const TEXT_MODELS = ['deepseek/deepseek-v4.1-flash-1214', 'mistralai/mistral-5-flash', 'meta/muse-ember-1.1'];
const ESTIMATE = 0.01; // резерв для участника; реальная цена обычно меньше $0.002

const GUIDE = `Ты — режиссёр и промпт-инженер для генерации ИИ-видео и фото. Пишешь для начинающего автора, по-русски, коротко и по делу.
Модели видео (цены при 720p):
- alibaba/wan-3.0 — Wan 3.0, $0.10/сек, 2–30 сек, лучше всех держит фото как первый кадр.
- alibaba/happywan — HappyWan, $0.10/сек, до 45 сек одним дублем.
- meta/muse-video-2 — Muse 2, $0.08/сек, 4–30 сек, сама делает звук; фото берёт только как образец.
Модели фото: bytedance-seed/seedream-5-5 (~$0.035), x-ai/grok-imagine-image-2.0 (~$0.05), google/gemini-3.1-flash-image (~$0.08, лучше всех правит по фото-образцу).
Правила хорошего промпта: один главный объект, одно понятное действие на каждые ~5 сек, место, движение камеры, свет, настроение, стиль. 30–60 слов. Без надписей и логотипов в кадре. Конкретные детали вместо общих слов ("красивый").
Как экономить: сначала короткий тест 5 сек, потом длинная версия; не просить в одном ролике несколько сцен; выбирать самую дешёвую модель, которая подходит.
Промпт для модели пиши на английском (модели понимают его лучше), а пояснение — на русском.
Отвечай только JSON без пояснений вокруг.`;

function improveTask(b) {
  const kind = b.kind === 'photo' ? 'фото' : 'видео';
  return `Улучши промпт для ${kind}. Режим: ${b.mode === 'image' ? 'видео из фото (фото = первый кадр, опиши только движение и камеру)' : b.mode === 'photo' ? 'новое фото' : 'видео из идеи'}.
Сейчас выбрано: модель ${b.model || '—'}, длина ${b.duration || '—'} сек, стиль ${b.style || 'нет'}.
Текст автора: """${b.text}"""
Верни JSON:
{"prompt_en": "готовый промпт на английском, 30–60 слов",
 "prompt_ru": "то же по-русски, коротко",
 "tips": ["2–4 коротких совета, что было не так и как сэкономить"],
 ${b.kind === 'photo' ? '"model": "id модели фото"' : '"model": "id модели видео", "duration": число секунд'},
 "why": "одна фраза, почему такая модель${b.kind === 'photo' ? '' : ' и длина'}"}`;
}

function scriptTask(b) {
  const total = Math.min(60, Math.max(5, Number(b.total) || 15));
  return `Разбей идею на короткий сценарий из отдельных роликов общей длиной около ${total} сек. Каждая сцена — отдельная генерация 5–10 сек, одно действие, свой ракурс камеры. Сцены должны складываться в историю (крючок в начале, финал в конце) и сохранять одного и того же героя и стиль.
Идея автора: """${b.text}"""
Верни JSON:
{"shots": [{"title": "2–4 слова по-русски", "prompt_en": "промпт на английском, 25–50 слов, герой описан одинаково во всех сценах", "prompt_ru": "одна фраза по-русски", "duration": 5 или 10}],
 "tips": ["2–3 совета, как снять это дешевле и лучше"]}`;
}

function parseJson(text) {
  try { return JSON.parse(text); } catch {}
  const m = /\{[\s\S]*\}/.exec(text || '');
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  throw new Error('Помощник ответил непонятно. Попробуй ещё раз.');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Только POST' });
  const who = await auth(req, res);
  if (!who) return;
  let reserved = 0;
  try {
    const b = await readJson(req);
    b.text = String(b.text || '').trim().slice(0, 1500);
    if (!b.text) return send(res, 400, { error: 'Напиши хотя бы пару слов идеи' });
    const task = b.task === 'script' ? scriptTask(b) : improveTask(b);

    if (!(await reserve(who, ESTIMATE))) {
      return send(res, 402, { error: `Не хватает лимита: осталось $${leftOf(who.member).toFixed(2)}.` });
    }
    if (who.role === 'member') reserved = ESTIMATE;

    const out = await orChat({
      models: TEXT_MODELS,
      messages: [{ role: 'system', content: GUIDE }, { role: 'user', content: task }],
      response_format: { type: 'json_object' },
      temperature: 0.6,
      max_tokens: 1600,
      usage: { include: true },
    });
    const text = out?.choices?.[0]?.message?.content || '';
    const data = parseJson(text);
    const cost = out?.usage?.cost ?? null;
    if (reserved) await addSpent(who.id, (cost ?? ESTIMATE) - reserved);
    reserved = 0;
    send(res, 200, { ...data, cost, used: out?.model || null });
  } catch (e) {
    if (reserved) await addSpent(who.id, -reserved);
    send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message });
  }
}
