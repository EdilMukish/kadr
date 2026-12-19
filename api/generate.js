// POST /api/generate — запускает генерацию видео.
import { randomUUID } from 'node:crypto';
import {
  send, auth, readJson, MODELS, ASPECTS,
  orSubmit, dbInsert, storagePut, withStyle, reserve, addSpent, leftOf,
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Только POST' });
  const who = await auth(req, res);
  if (!who) return;
  let reserved = 0;

  try {
    const body = await readJson(req);
    const prompt = String(body.prompt || '').trim().slice(0, 2000);
    const model = MODELS[body.model] ? body.model : 'alibaba/wan-3.0';
    const m = MODELS[model];
    const d = Math.round(Number(body.duration) || 5);
    const duration = Math.min(m.max, Math.max(m.min, d));
    const aspect = ASPECTS.includes(body.aspect) ? body.aspect : '9:16';
    const mode = body.image ? 'image' : 'idea';

    if (!prompt && mode === 'idea') return send(res, 400, { error: 'Опиши идею для видео' });

    // Фото кладём в Supabase и даём модели публичную ссылку на него.
    let imageUrl = null;
    if (mode === 'image') {
      const m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(body.image);
      if (!m) return send(res, 400, { error: 'Фото должно быть JPG, PNG или WebP' });
      const buf = Buffer.from(m[3], 'base64');
      if (buf.length > 4 * 1024 * 1024) return send(res, 413, { error: 'Фото слишком большое' });
      const ext = m[2] === 'jpeg' ? 'jpg' : m[2];
      imageUrl = await storagePut(`inputs/${randomUUID()}.${ext}`, buf, m[1]);
    }

    const base = prompt || 'Оживи это фото: плавное естественное движение, кинематографичная камера';
    const styled = withStyle(base, body.style, 'video');
    const request = {
      model,
      prompt: styled.prompt,
      duration,
      resolution: '720p',
    };
    if (imageUrl && MODELS[model].imageAs === 'reference') {
      request.input_references = [{ type: 'image_url', image_url: { url: imageUrl } }];
      request.aspect_ratio = aspect;
    } else if (imageUrl) {
      request.frame_images = [{ type: 'image_url', image_url: { url: imageUrl }, frame_type: 'first_frame' }];
    } else {
      request.aspect_ratio = aspect;
    }

    // Участник платит из своего лимита: резервируем примерную цену заранее.
    const estimate = Math.round(m.perSec * duration * 100) / 100;
    if (!(await reserve(who, estimate))) {
      return send(res, 402, { error: `Не хватает лимита: ролик стоит около $${estimate.toFixed(2)}, осталось $${leftOf(who.member).toFixed(2)}.` });
    }
    if (who.role === 'member') reserved = estimate;

    const job = await orSubmit(request);

    const row = await dbInsert({
      mode, prompt: body.style ? styled.label : prompt, model, duration, aspect: request.aspect_ratio || null,
      image_url: imageUrl, job_id: job.id, status: job.status || 'pending',
      ...(who.id ? { member_id: who.id, estimate } : {}),
    });
    reserved = 0;

    send(res, 202, { video: row });
  } catch (e) {
    if (reserved) await addSpent(who.id, -reserved);
    send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message });
  }
}
