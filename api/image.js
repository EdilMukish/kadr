// POST /api/image — делает фото по описанию (можно с фото-образцом). Ответ сразу, без ожидания.
import { randomUUID } from 'node:crypto';
import {
  send, checkAuth, readJson, IMAGE_MODELS, IMAGE_ASPECTS,
  withStyle, orImage, dbInsert, storagePut,
} from './_lib.js';

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Только POST' });
  if (!checkAuth(req, res)) return;

  try {
    const body = await readJson(req);
    const prompt = String(body.prompt || '').trim().slice(0, 2000);
    if (!prompt) return send(res, 400, { error: 'Опиши, что должно быть на фото' });
    const model = IMAGE_MODELS[body.model] ? body.model : 'bytedance-seed/seedream-5-5';
    const aspect = IMAGE_ASPECTS.includes(body.aspect) ? body.aspect : '3:4';

    let refUrl = null;
    if (body.image) {
      const m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(body.image);
      if (!m) return send(res, 400, { error: 'Фото должно быть JPG, PNG или WebP' });
      const buf = Buffer.from(m[3], 'base64');
      if (buf.length > 4 * 1024 * 1024) return send(res, 413, { error: 'Фото слишком большое' });
      refUrl = await storagePut(`inputs/${randomUUID()}.${m[2] === 'jpeg' ? 'jpg' : m[2]}`, buf, m[1]);
    }

    const styled = withStyle(prompt, body.style, 'photo');
    const request = {
      model,
      prompt: styled.prompt,
      aspect_ratio: aspect,
      resolution: IMAGE_MODELS[model].resolution,
      n: 1,
    };
    if (refUrl) request.input_references = [{ type: 'image_url', image_url: { url: refUrl } }];

    const out = await orImage(request);
    const item = out?.data?.[0];
    if (!item?.b64_json) throw new Error('Модель не вернула картинку. Попробуй другое описание.');
    const type = item.media_type || 'image/png';
    const url = await storagePut(`images/${randomUUID()}.${EXT[type] || 'png'}`, Buffer.from(item.b64_json, 'base64'), type);

    const row = await dbInsert({
      mode: 'photo', prompt: styled.label, model, duration: null, aspect,
      image_url: refUrl, job_id: null, status: 'completed', video_url: url, cost: out.usage?.cost ?? null,
    });
    send(res, 200, { video: row });
  } catch (e) {
    send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message });
  }
}
