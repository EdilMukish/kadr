// POST /api/assist — помощник: улучшает промпт или разбивает идею на сцены (дешёвая текстовая модель).
import { send, auth, readJson } from './_lib.js';
import { assist } from './_core.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Только POST' });
  const who = await auth(req, res);
  if (!who) return;
  try {
    send(res, 200, await assist(who, await readJson(req)));
  } catch (e) {
    send(res, e.status && e.status < 500 ? e.status : 500, { error: e.message });
  }
}
