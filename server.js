import express from 'express';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_KEY, ADMIN_PASSWORD, SESSION_SECRET, PORT = 3000 } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !ADMIN_PASSWORD || !SESSION_SECRET)
  throw new Error('Faltan variables de entorno');
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '300kb' }));
app.use(express.static('public', { extensions: ['html'] }));

const hmac = s => crypto.createHmac('sha256', SESSION_SECRET).update(s).digest('base64url');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(hmac(a)), Buffer.from(hmac(b)));
const sign = (data, days) => {
  const p = Buffer.from(JSON.stringify({ ...data, exp: Date.now() + days * 864e5 })).toString('base64url');
  return p + '.' + hmac(p);
};
const auth = role => (req, res, next) => {
  const [p, s] = (req.headers.authorization || '').replace('Bearer ', '').split('.');
  if (p && s && same(s, hmac(p))) {
    const d = JSON.parse(Buffer.from(p, 'base64url'));
    if (d.role === role && d.exp > Date.now()) { req.session = d; return next(); }
  }
  res.status(401).json({ error: 'Sesión caducada' });
};
const hash = (key, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(key, salt, 32).toString('hex');

const tries = new Map();
setInterval(() => tries.clear(), 10 * 60e3);
const limit = (req, res, next) => {
  const n = (tries.get(req.ip) || 0) + 1;
  tries.set(req.ip, n);
  n > 10 ? res.status(429).json({ error: 'Demasiados intentos, espera 10 minutos' }) : next();
};
const wrap = f => (req, res) => f(req, res).catch(e => {
  console.error(e);
  res.status(500).json({ error: 'No se pudo completar la operación' });
});
const run = async q => { const { data, error } = await q; if (error) throw error; return data; };

app.get('/health', (_, res) => res.send('ok'));

app.post('/api/login', limit, wrap(async (req, res) => {
  const { username = '', key = '' } = req.body;
  const u = await run(db.from('users').select('*').eq('username', String(username).trim().toLowerCase()).maybeSingle());
  if (!u || !same(hash(String(key), u.key_hash.split(':')[0]), u.key_hash))
    return res.status(401).json({ error: 'Usuario o clave incorrectos' });
  res.json({ token: sign({ role: 'user', id: u.id }, 30) });
}));

const account = async id => {
  const user = await run(db.from('users').select('id,name,username').eq('id', id).single());
  const movements = await run(db.from('movements').select('*').eq('user_id', id).order('created_at', { ascending: false }));
  const balance = movements.filter(m => m.status === 'ok').reduce((t, m) => t + Math.round(m.amount * 100), 0) / 100;
  return { user, movements, balance };
};
app.get('/api/me', auth('user'), wrap(async (req, res) => res.json(await account(req.session.id))));

const admin = express.Router();
app.post('/api/admin/login', limit, (req, res) =>
  same(String(req.body.password || ''), ADMIN_PASSWORD)
    ? res.json({ token: sign({ role: 'admin' }, 1) })
    : res.status(401).json({ error: 'Contraseña incorrecta' }));
admin.use(auth('admin'));
admin.get('/users', wrap(async (_, res) => res.json(await run(db.from('users').select('id,name,username').order('name')))));
admin.get('/users/:id', wrap(async (req, res) => res.json(await account(req.params.id))));
admin.post('/users', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim(), username = String(req.body.username || '').trim().toLowerCase();
  const key = String(req.body.key || '');
  if (!name || !username || key.length < 6) return res.status(400).json({ error: 'Rellena todo (clave de 6 o más)' });
  await run(db.from('users').insert({ name, username, key_hash: hash(key) }));
  res.json({ ok: true });
}));
admin.delete('/users/:id', wrap(async (req, res) => { await run(db.from('users').delete().eq('id', req.params.id)); res.json({ ok: true }); }));
admin.post('/movements', wrap(async (req, res) => {
  const { user_id, title, description, amount, status, image } = req.body;
  if (!user_id || !title || !Number.isFinite(+amount)) return res.status(400).json({ error: 'Falta nombre o importe' });
  if (image && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) return res.status(400).json({ error: 'Imagen no válida' });
  await run(db.from('movements').insert({ user_id, title, description, amount: +amount, status, image: image || null }));
  res.json({ ok: true });
}));
admin.patch('/movements/:id', wrap(async (req, res) => { await run(db.from('movements').update({ status: req.body.status }).eq('id', req.params.id)); res.json({ ok: true }); }));
admin.delete('/movements/:id', wrap(async (req, res) => { await run(db.from('movements').delete().eq('id', req.params.id)); res.json({ ok: true }); }));
app.use('/api/admin', admin);

app.listen(PORT, () => console.log('RQS en puerto ' + PORT));
