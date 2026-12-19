// GET /api/videos — список видео; DELETE /api/videos?id=... — удалить одно.
import { send, checkAuth, dbList, dbGet, dbDelete, storageRemove } from './_lib.js';

export default async function handler(req, res) {
  if (!checkAuth(req, res)) return;
  try {
    if (req.method === 'DELETE') {
      const id = new URL(req.url, 'http://x').searchParams.get('id');
      const row = id && await dbGet(id);
      if (!row) return send(res, 404, { error: 'Не нашёл это видео' });
      // Пути файлов берём прямо из ссылок: videos/…, images/…, inputs/…
      const paths = [row.video_url, row.image_url]
        .map((u) => u && /\/object\/public\/media\/(.+)$/.exec(u))
        .filter(Boolean)
        .map((m) => m[1]);
      await storageRemove(paths);
      await dbDelete(id);
      return send(res, 200, { ok: true });
    }
    const videos = await dbList();
    send(res, 200, { videos });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
}
