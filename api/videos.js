// GET /api/videos — список видео; DELETE /api/videos?id=... — удалить одно.
import { send, checkAuth, dbList, dbGet, dbDelete, storageRemove } from './_lib.js';

export default async function handler(req, res) {
  if (!checkAuth(req, res)) return;
  try {
    if (req.method === 'DELETE') {
      const id = new URL(req.url, 'http://x').searchParams.get('id');
      const row = id && await dbGet(id);
      if (!row) return send(res, 404, { error: 'Не нашёл это видео' });
      const paths = [];
      if (row.video_url) paths.push(`videos/${row.id}.mp4`);
      const m = row.image_url && /\/media\/(inputs\/.+)$/.exec(row.image_url);
      if (m) paths.push(m[1]);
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
