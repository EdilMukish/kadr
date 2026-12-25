// POST /api/assist — помощник: улучшает промпт или разбивает идею на сцены (дешёвая текстовая модель).
// task: 'people' — находит людей на кадре из видео (для замены человека).
import { send, auth, readJson } from './_lib.js';
import { assist, findPeople } from './_core.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Только POST' });
  const who = await auth(req, res);
  if (!who) return;
  try {
    const body = await readJson(req);
    send(res, 200, body.task === 'people' ? await findPeople(who, body) : await assist(who, body));
  } catch (e) {
    send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message });
  }
}
