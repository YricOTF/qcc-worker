const http = require('http');
const crypto = require('crypto');
const cloud = require('@cloudbase/node-sdk');

const TOKEN = process.env.QCC_TOKEN || '';
const app = cloud.init({ env: cloud.SYMBOL_CURRENT_ENV });
const db = app.database();
const TOOLS = [
  ['company', 'get_company_registration_info'],
  ['company', 'get_key_personnel'],
  ['company', 'get_actual_controller'],
  ['company', 'get_company_profile']
];
function sha(s) { return crypto.createHash('sha256').update(String(s || '')).digest('hex'); }

async function rpc(server, method, params, id, sid) {
  const h = { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'Authorization': TOKEN };
  if (sid) h['Mcp-Session-Id'] = sid;
  const r = await fetch('https://agent.qcc.com/mcp/' + server + '/stream', {
    method: 'POST', headers: h,
    body: JSON.stringify({ jsonrpc: '2.0', id: id || 1, method, params: params || {} })
  });
  const ct = r.headers.get('content-type') || '';
  const t = await r.text();
  let j = null;
  if (ct.includes('event-stream')) {
    const line = t.split('\n').find(l => l.startsWith('data:'));
    if (line) { try { j = JSON.parse(line.slice(5).trim()); } catch (e) {} }
  } else { try { j = JSON.parse(t); } catch (e) {} }
  return { j, sid: r.headers.get('mcp-session-id') || sid };
}
async function call(server, tool, args) {
  const a = await rpc(server, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'gyk', version: '1' } });
  const b = await rpc(server, 'tools/call', { name: tool, arguments: args }, 2, a.sid);
  const j = b.j || {};
  if (j.error) return { ok: false, msg: j.error.message };
  const c = (j.result && j.result.content) || [];
  const txt = c.filter(x => x.type === 'text').map(x => x.text).join('\n');
  let data = txt;
  try { data = JSON.parse(txt); } catch (e) {}
  return { ok: true, data };
}
async function qcc(name) {
  const out = {};
  for (const [s, t] of TOOLS) {
    try {
      out[t] = await call(s, t, { searchKey: name });
      if (!out[t].ok) out[t] = await call(s, t, { company_name: name });
    } catch (e) { out[t] = { ok: false, msg: String(e.message || e) }; }
  }
  return { ok: true, name, data: out };
}
function idOf(pass) { return 'u' + sha(pass).slice(0, 16); }
async function readDoc(id) {
  try {
    const r = await db.collection('gyk_data').doc(id).get();
    const d = r.data;
    return Array.isArray(d) ? d[0] : d;
  } catch (e) { return null; }
}
async function syncDoc(pass, payload) {
  const id = idOf(pass);
  const old = await readDoc(id);
  const doc = { _id: id, updatedAt: Date.now(), payload: payload, reports: (old && old.reports) || [] };
  if (old) { await db.collection('gyk_data').doc(id).update(doc); }
  else { doc.createdAt = Date.now(); await db.collection('gyk_data').add(doc); }
  return { ok: true, at: doc.updatedAt, id };
}
async function fetchDoc(pass) {
  const id = idOf(pass);
  const d = await readDoc(id);
  return { ok: true, id, data: d || null };
}
async function saveReport(pass, rep) {
  const id = idOf(pass);
  const d = await readDoc(id);
  const list = (d && d.reports) || [];
  list.unshift(rep);
  if (d) await db.collection('gyk_data').doc(id).update({ reports: list.slice(0, 40) });
  return { ok: true, count: list.length };
}
async function reportsDoc(pass) {
  const id = idOf(pass);
  const d = await readDoc(id);
  return { ok: true, list: (d && d.reports) || [] };
}

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  let raw = '';
  req.on('data', d => raw += d);
  req.on('end', async () => {
    const send = o => res.end(JSON.stringify(o));
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch (e) {}
    const action = b.action || 'qcc';
    try {
      if (action === 'qcc') {
        const name = String(b.name || '').trim();
        if (!TOKEN) return send({ ok: false, msg: 'missing QCC_TOKEN' });
        if (!name) return send({ ok: false, msg: 'missing name' });
        return send(await qcc(name));
      }
      const pass = String(b.pass || '');
      if (!pass) return send({ ok: false, msg: 'missing pass' });
      if (action === 'sync') return send(await syncDoc(pass, b.payload || {}));
      if (action === 'fetch') return send(await fetchDoc(pass));
      if (action === 'reportSave') return send(await saveReport(pass, b.report || {}));
      if (action === 'reports') return send(await reportsDoc(pass));
      return send({ ok: false, msg: 'unknown action' });
    } catch (e) {
      return send({ ok: false, msg: String(e.message || e) });
    }
  });
}).listen(9000);
