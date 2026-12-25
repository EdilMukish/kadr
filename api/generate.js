// POST /api/generate — запускает генерацию видео.
// kind: 'swap_upload' — ссылка для загрузки своего видео; kind: 'swap' — замена человека в нём.
import { send, auth, readJson } from './_lib.js';
import { createVideo, createSwap, swapUpload } from './_core.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Только POST' });
  const who = await auth(req, res);
  if (!who) return;
  try {
    const body = await readJson(req);
    if (body.kind === 'swap_upload') return send(res, 200, await swapUpload(who, body));
    const video = body.kind === 'swap' ? await createSwap(who, body) : await createVideo(who, body);
    send(res, 202, { video });
  } catch (e) {
    send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message });
  }
}
