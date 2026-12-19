// POST /api/generate — запускает генерацию видео.
import { send, auth, readJson } from './_lib.js';
import { createVideo } from './_core.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Только POST' });
  const who = await auth(req, res);
  if (!who) return;
  try {
    const video = await createVideo(who, await readJson(req));
    send(res, 202, { video });
  } catch (e) {
    send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message });
  }
}
