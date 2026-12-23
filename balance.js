// GET /api/balance — участнику: его лимит; админу: сколько осталось по ключу OpenRouter.
import { send, auth, orKeyInfo, leftOf } from './_lib.js';

export default async function handler(req, res) {
  const who = await auth(req, res);
  if (!who) return;
  if (who.role === 'member') {
    return send(res, 200, {
      member: true, limit: Number(who.member.limit_usd), usage: Number(who.member.spent_usd), remaining: leftOf(who.member),
    });
  }
  try {
    const { data } = await orKeyInfo();
    send(res, 200, { limit: data?.limit ?? null, remaining: data?.limit_remaining ?? null, usage: data?.usage ?? null });
  } catch (e) {
    send(res, 200, { limit: null, remaining: null, usage: null, error: e.message });
  }
}
