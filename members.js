// /api/members — только для админа: список участников, добавить, изменить лимит, выключить, новый код.
import { send, auth, readJson, sbRest, newCode, hashCode } from './_lib.js';

const FIELDS = 'id,created_at,name,limit_usd,spent_usd,active';

export default async function handler(req, res) {
  const who = await auth(req, res, { admin: true });
  if (!who) return;
  try {
    if (req.method === 'GET') {
      const members = await sbRest(`members?select=${FIELDS}&order=created_at.desc`);
      return send(res, 200, { members });
    }
    const body = await readJson(req);
    if (req.method === 'POST') {
      const name = String(body.name || '').trim().slice(0, 60);
      const limit = Math.max(0, Math.min(1000, Number(body.limit) || 0));
      if (!name) return send(res, 400, { error: 'Напиши имя' });
      const code = newCode();
      const rows = await sbRest(`members?select=${FIELDS}`, {
        method: 'POST', body: JSON.stringify({ name, code_hash: hashCode(code), limit_usd: limit }),
      });
      return send(res, 200, { member: rows[0], code });
    }
    if (req.method === 'PATCH') {
      if (!body.id) return send(res, 400, { error: 'Нет id' });
      const patch = {};
      let code = null;
      if (body.limit != null) patch.limit_usd = Math.max(0, Math.min(1000, Number(body.limit) || 0));
      if (body.active != null) patch.active = !!body.active;
      if (body.resetSpent) patch.spent_usd = 0;
      if (body.newCode) { code = newCode(); patch.code_hash = hashCode(code); }
      const rows = await sbRest(`members?id=eq.${encodeURIComponent(body.id)}&select=${FIELDS}`, {
        method: 'PATCH', body: JSON.stringify(patch),
      });
      return send(res, 200, { member: rows[0], code });
    }
    send(res, 405, { error: 'Не поддерживается' });
  } catch (e) {
    const missing = /members|kadr_/.test(e.message) && /(does not exist|schema cache|PGRST20)/.test(e.message);
    send(res, 500, { error: missing ? 'Сначала выполни в Supabase файл migrations/002_members.sql' : e.message });
  }
}
