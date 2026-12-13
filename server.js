import express from 'express';
import webpush from 'web-push';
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
    if (d.role === role && d.exp > Date.now() && (role !== 'user' || d.pinVerified === true)) { req.session = d; return next(); }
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
  res.json({ token: sign({ role: 'pin', id: u.id }, 5/1440), setup: !u.pin_hash });
}));

app.post('/api/pin', auth('pin'), limit, wrap(async (req,res) => {
  const pin = String(req.body.pin || '');
  if (!/^\d{6}$/.test(pin)) return res.status(400).json({error:'Introduce seis números'});
  const u = await run(db.from('users').select('pin_hash,pin_locked_until').eq('id',req.session.id).single());
  if (u.pin_locked_until && Date.parse(u.pin_locked_until)>Date.now()) return res.status(429).json({error:'PIN bloqueado temporalmente'});
  if (!u.pin_hash) {
    if (pin !== String(req.body.confirm || '')) return res.status(400).json({error:'Los PIN no coinciden'});
    const updated = await run(db.from('users').update({pin_hash:hash(hmac(pin))}).eq('id',req.session.id).is('pin_hash',null).select('id'));
    if (!updated.length) return res.status(409).json({error:'Vuelve a iniciar sesión'});
  } else if (!same(hash(hmac(pin),u.pin_hash.split(':')[0]),u.pin_hash)) {
    await run(db.from('users').update({pin_locked_until:new Date(Date.now()+30000).toISOString()}).eq('id',req.session.id));
    return res.status(401).json({error:'PIN incorrecto. Espera 30 segundos'});
  }
  res.json({token:sign({role:'user',id:req.session.id,pinVerified:true},1/24)});
}));
const account = async id => {
  const user = await run(db.from('users').select('id,name,username,tag,lang,card_requested_at').eq('id', id).single());
  const movements = await run(db.from('movements').select('*').eq('user_id', id).order('created_at', { ascending: false }));
  const balance = movements.filter(m => m.status === 'ok').reduce((t, m) => t + Math.round(m.amount * 100), 0) / 100;
  const {data:card,error:cardError} = await db.from('rqs_cards').select('reference,expiry,test_number,test_cvv').eq('user_id',id).maybeSingle();
  if(cardError && !['42P01','PGRST205'].includes(cardError.code)) throw cardError;
  return { user, movements, balance, card: card ? { last4:(card.test_number||card.reference).slice(-4), ready:!!(card.expiry&&card.test_number&&card.test_cvv) } : null };
};
app.get('/api/me', auth('user'), wrap(async (req, res) => {
  const messages = await run(db.from('messages').select('*').eq('user_id', req.session.id).order('created_at', { ascending: false }).limit(50));
  const done = await run(db.from('answers').select('form_id').eq('user_id', req.session.id));
  res.json({ ...await account(req.session.id), messages, answered: done.map(a => a.form_id) });
}));

let vapid;
const keys = async () => {
  if (vapid) return vapid;
  await run(db.from('config').upsert({ key: 'vapid', value: webpush.generateVAPIDKeys() }, { onConflict: 'key', ignoreDuplicates: true }));
  vapid = (await run(db.from('config').select('value').eq('key', 'vapid').single())).value;
  webpush.setVapidDetails(process.env.RENDER_EXTERNAL_URL || 'https://example.com', vapid.publicKey, vapid.privateKey);
  return vapid;
};
const user = auth('user');
const myForm = async req => {
  const sent = await run(db.from('messages').select('id').eq('user_id', req.session.id).eq('form_id', req.params.id).limit(1));
  return sent.length ? run(db.from('forms').select('*').eq('id', req.params.id).single()) : null;
};
app.get('/api/forms/:id', user, wrap(async (req, res) => {
  const f = await myForm(req);
  f ? res.json(f) : res.status(404).json({ error: 'No disponible' });
}));
app.post('/api/forms/:id', user, wrap(async (req, res) => {
  const f = await myForm(req);
  if (!f) return res.status(404).json({ error: 'No disponible' });
  const answers = f.questions.map((q, i) => ({ q: q.q, a: String(req.body.answers?.[i] || '').slice(0, 500) }));
  const { error } = await db.from('answers').insert({ form_id: f.id, user_id: req.session.id, answers });
  if (error && error.code !== '23505') throw error;
  res.json({ ok: true });
}));
app.patch('/api/settings', user, wrap(async (req, res) => {
  const tag = String(req.body.tag || '').replace(/^@/, '').toLowerCase(), lang = req.body.lang === 'en' ? 'en' : 'es';
  if (tag && !/^[a-z0-9_]{3,20}$/.test(tag)) return res.status(400).json({ error: '@tag: 3-20 (a-z, 0-9, _)' });
  const { error } = await db.from('users').update({ tag: tag || null, lang }).eq('id', req.session.id);
  if (error?.code === '23505') return res.status(409).json({ error: 'Ese @tag ya está en uso / Tag taken' });
  if (error) throw error;
  res.json({ ok: true });
}));
app.post('/api/card', user, wrap(async (req, res) => {
  await run(db.from('users').update({ card_requested_at: new Date().toISOString() }).eq('id', req.session.id).is('card_requested_at', null));
  res.json({ ok: true });
}));
app.post('/api/card/details', user, limit, wrap(async (req,res)=>{
  const u=await run(db.from('users').select('pin_hash').eq('id',req.session.id).single());
  const pin=String(req.body.pin||'');
  if (!/^\d{6}$/.test(pin)||!u.pin_hash||!same(hash(hmac(pin),u.pin_hash.split(':')[0]),u.pin_hash)) return res.status(403).json({error:'PIN incorrecto'});
  const card=await run(db.from('rqs_cards').select('reference,expiry,test_number,test_cvv').eq('user_id',req.session.id).maybeSingle());
  if(!card||!card.expiry||!card.test_number||!card.test_cvv)return res.status(404).json({error:'Tarjeta sin configurar'});
  res.set('Cache-Control','no-store').json(card);
}));
app.post('/api/read', user, wrap(async (req, res) => { await run(db.from('messages').update({ read: true }).eq('user_id', req.session.id)); res.json({ ok: true }); }));
app.get('/api/push-key', user, wrap(async (_, res) => res.json({ key: (await keys()).publicKey })));
app.post('/api/subscribe', user, wrap(async (req, res) => {
  const s = req.body.sub;
  let url; try { url = new URL(s.endpoint); } catch {}
  if (url?.protocol !== 'https:' || !/(^|\.)(fcm\.googleapis\.com|push\.apple\.com|mozilla\.com|notify\.windows\.com)$/.test(url.hostname))
    return res.status(400).json({ error: 'Suscripción no válida' });
  await run(db.from('push_subs').upsert({ endpoint: s.endpoint, user_id: req.session.id, sub: s }));
  res.json({ ok: true });
}));
app.delete('/api/subscribe', user, wrap(async (req, res) => { await run(db.from('push_subs').delete().eq('endpoint', String(req.body.endpoint)).eq('user_id', req.session.id)); res.json({ ok: true }); }));

const admin = express.Router();
app.post('/api/admin/login', limit, (req, res) =>
  same(String(req.body.password || ''), ADMIN_PASSWORD)
    ? res.json({ token: sign({ role: 'admin' }, 1) })
    : res.status(401).json({ error: 'Contraseña incorrecta' }));
admin.use(auth('admin'));
admin.get('/users', wrap(async (_, res) => res.json(await run(db.from('users').select('id,name,username,card_requested_at').order('name')))));
admin.put('/users/:id/card', wrap(async(req,res)=>{
  const existing=await run(db.from('rqs_cards').select('reference').eq('user_id',req.params.id).maybeSingle());
  const reference=existing?.reference || 'RQS-'+crypto.randomBytes(8).toString('hex').toUpperCase(), expiry=String(req.body.expiry||'').trim();
  if(!/^RQS-[A-Z0-9]{4,24}$/.test(reference)|| (expiry&&!/^(0[1-9]|1[0-2])\/\d{2}$/.test(expiry))) return res.status(400).json({error:'Usa una referencia interna RQS- y una fecha MM/AA'});
  const test_number=String(req.body.test_number||'').replace(/\s/g,''), test_cvv=String(req.body.test_cvv||'');
  if(test_number && !['5424029106566199','5555555555554444','4000000000000002'].includes(test_number)) return res.status(400).json({error:'Utiliza un número de prueba permitido'});
  if(test_cvv && !/^\d{3}$/.test(test_cvv)) return res.status(400).json({error:'CVV de prueba: tres dígitos'});
  await run(db.from('rqs_cards').upsert({user_id:req.params.id,reference,expiry:expiry||null,test_number:test_number||null,test_cvv:test_cvv||null}));
  res.json({ok:true});
}));
admin.delete('/users/:id/card',wrap(async(req,res)=>{await run(db.from('rqs_cards').delete().eq('user_id',req.params.id));res.json({ok:true});}));
admin.get('/users/:id', wrap(async (req, res) => res.json(await account(req.params.id))));
admin.post('/users', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim(), username = String(req.body.username || '').trim().toLowerCase();
  const key = String(req.body.key || '');
  if (!name || !username || key.length < 6) return res.status(400).json({ error: 'Rellena todo (clave de 6 o más)' });
  await run(db.from('users').insert({ name, username, key_hash: hash(key) }));
  res.json({ ok: true });
}));
admin.delete('/users/:id', wrap(async (req, res) => { await run(db.from('users').delete().eq('id', req.params.id)); res.json({ ok: true }); }));
const customStatus = body => {
  const label=String(body.status_label??'').trim().slice(0,60);
  const color=String(body.status_color??'');
  return {status_label:label||null,status_color:label&&/^#[0-9a-f]{6}$/i.test(color)?color:null};
};
admin.post('/movements', wrap(async (req, res) => {
  const { user_id, title, description, amount, status, image } = req.body;
  if (!user_id || !title || !Number.isFinite(+amount)) return res.status(400).json({ error: 'Falta nombre o importe' });
  if (image && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) return res.status(400).json({ error: 'Imagen no válida' });
  await run(db.from('movements').insert({ user_id, title, description, amount: +amount, status, image: image || null, ...customStatus(req.body) }));
  res.json({ ok: true });
}));
admin.patch('/movements/:id', wrap(async (req, res) => { await run(db.from('movements').update({ ...(req.body.status!==undefined?{status:req.body.status}:{}), ...(req.body.status_label!==undefined?customStatus(req.body):{}) }).eq('id', req.params.id)); res.json({ ok: true }); }));
admin.delete('/movements/:id', wrap(async (req, res) => { await run(db.from('movements').delete().eq('id', req.params.id)); res.json({ ok: true }); }));
admin.post('/messages', wrap(async (req, res) => {
  const { user_id, form_id = null } = req.body, title = String(req.body.title || '').slice(0, 80), body = String(req.body.body || '').slice(0, 500);
  if (!user_id || !title || !body) return res.status(400).json({ error: 'Faltan datos' });
  const ids = user_id === 'all' ? (await run(db.from('users').select('id'))).map(u => u.id) : [user_id];
  if (ids.length) await run(db.from('messages').insert(ids.map(id => ({ user_id: id, title, body, form_id: form_id || null }))));
  await keys();
  let q = db.from('push_subs').select('*');
  if (user_id !== 'all') q = q.eq('user_id', user_id);
  let pushed = 0;
  await Promise.all((await run(q)).map(async r => {
    try { await webpush.sendNotification(r.sub, JSON.stringify({ title, body }), { timeout: 8000 }); pushed++; }
    catch (e) { if ([404, 410].includes(e.statusCode)) await db.from('push_subs').delete().eq('endpoint', r.endpoint); }
  }));
  res.json({ inbox: ids.length, pushed });
}));
admin.get('/forms', wrap(async (_, res) => res.json(await run(db.from('forms').select('*').order('created_at', { ascending: false })))));
admin.post('/forms', wrap(async (req, res) => {
  const { id, title, questions } = req.body;
  if (!title || !Array.isArray(questions) || !questions.length) return res.status(400).json({ error: 'Pon un título y al menos una pregunta' });
  await run(id ? db.from('forms').update({ title, questions }).eq('id', id) : db.from('forms').insert({ title, questions }));
  res.json({ ok: true });
}));
admin.delete('/forms/:id', wrap(async (req, res) => { await run(db.from('forms').delete().eq('id', req.params.id)); res.json({ ok: true }); }));
admin.get('/forms/:id/answers', wrap(async (req, res) => res.json(await run(db.from('answers').select('answers,users(name)').eq('form_id', req.params.id)))));
app.use('/api/admin', admin);

app.listen(PORT, () => console.log('RQS en puerto ' + PORT));
