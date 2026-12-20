// POST /api/image — делает фото по описанию (можно с фото-образцом) или лист персонажа (kind: 'sheet'). Ответ сразу.
import { send, auth, readJson } from './_lib.js';
import { createPhoto, createSheet } from './_core.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Только POST' });
  const who = await auth(req, res);
  if (!who) return;
  try {
    const body = await readJson(req);
    const video = body.kind === 'sheet' ? await createSheet(who, body) : await createPhoto(who, body);
    send(res, 200, { video });
  } catch (e) {
    send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message });
  }
}
