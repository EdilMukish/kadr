// GET /api/me — кто вошёл: админ или участник.
import { send, auth } from './_lib.js';

export default async function handler(req, res) {
  const who = await auth(req, res);
  if (!who) return;
  send(res, 200, { role: who.role, name: who.name });
}
