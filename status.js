// GET /api/status?id=... — проверяет, готово ли видео, и сохраняет его в Supabase.
import { send, auth } from './_lib.js';
import { refreshStatus } from './_core.js';

export default async function handler(req, res) {
  const who = await auth(req, res);
  if (!who) return;
  const id = new URL(req.url, 'http://x').searchParams.get('id');
  if (!id) return send(res, 400, { error: 'Нет id' });
  try {
    send(res, 200, { video: await refreshStatus(who, id) });
  } catch (e) {
    send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message });
  }
}
