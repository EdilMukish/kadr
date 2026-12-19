// GET /api/balance — сколько осталось по лимиту ключа OpenRouter.
import { send, checkAuth, orKeyInfo } from './_lib.js';

export default async function handler(req, res) {
  if (!checkAuth(req, res)) return;
  try {
    const { data } = await orKeyInfo();
    send(res, 200, {
      limit: data?.limit ?? null,
      remaining: data?.limit_remaining ?? null,
      usage: data?.usage ?? null,
    });
  } catch (e) {
    send(res, 200, { limit: null, remaining: null, usage: null, error: e.message });
  }
}
