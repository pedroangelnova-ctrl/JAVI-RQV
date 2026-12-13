const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const eur = n => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(n);
const STATUS = { pending: 'Pendiente', ok: 'Acreditado al saldo', error: 'Error' };
const row = m => `<div class="mov">
  ${m.image ? `<img class="ico" alt="" src="${esc(m.image)}">` : '<span class="ico">€</span>'}
  <div class="mid"><strong>${esc(m.title)}</strong>${m.description ? `<small>${esc(m.description)}</small>` : ''}
  <span class="${m.status_label ? 'custom-status' : esc(m.status)}" ${m.status_label && /^#[0-9a-f]{6}$/i.test(m.status_color||'') ? 'style="color:'+m.status_color+'"' : ''}>${esc(m.status_label || STATUS[m.status])}</span></div>
  <span class="amt">${eur(m.amount)}</span></div>`;
async function api(path, token, method = 'GET', body) {
  const r = await fetch('/api' + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Error de conexión'), { status: r.status });
  return d;
}
