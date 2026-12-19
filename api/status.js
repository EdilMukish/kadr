// GET /api/status?id=... — проверяет, готово ли видео, и сохраняет его в Supabase.
import { send, auth, owns, dbGet, dbCloseOnce, dbUpdate, orJob, orDownload, storagePut, addSpent } from './_lib.js';

const DONE = ['completed', 'failed', 'cancelled', 'expired'];

export default async function handler(req, res) {
  const who = await auth(req, res);
  if (!who) return;
  const id = new URL(req.url, 'http://x').searchParams.get('id');
  if (!id) return send(res, 400, { error: 'Нет id' });

  try {
    const row = await dbGet(id);
    if (!row || !owns(who, row)) return send(res, 404, { error: 'Не нашёл это видео' });
    if (DONE.includes(row.status)) return send(res, 200, { video: row });

    const job = await orJob(row.job_id);

    if (job.status === 'completed') {
      const src = (job.unsigned_urls && job.unsigned_urls[0]) || (job.urls && job.urls[0]);
      if (!src) throw new Error('Видео готово, но ссылки на файл нет');
      const buf = await orDownload(src);
      const videoUrl = await storagePut(`videos/${row.id}.mp4`, buf, 'video/mp4');
      const cost = job.usage?.cost ?? null;
      const closed = await dbCloseOnce(row.id, { status: 'completed', video_url: videoUrl, cost });
      // Точная цена вместо примерной — только один раз.
      if (closed && row.member_id && cost != null) await addSpent(row.member_id, cost - Number(row.estimate || 0));
      return send(res, 200, { video: closed || await dbGet(row.id) });
    }

    if (DONE.includes(job.status)) {
      const err = job.error?.message || job.error || 'Генерация не удалась';
      const closed = await dbCloseOnce(row.id, {
        status: job.status, error: typeof err === 'string' ? err : JSON.stringify(err),
      });
      // Не получилось — возвращаем участнику зарезервированное.
      if (closed && row.member_id) await addSpent(row.member_id, -Number(row.estimate || 0));
      return send(res, 200, { video: closed || await dbGet(row.id) });
    }

    if (job.status && job.status !== row.status) {
      const updated = await dbUpdate(row.id, { status: job.status });
      return send(res, 200, { video: updated });
    }
    send(res, 200, { video: row });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
}
