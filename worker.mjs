/* ============================================================
   企查查 MCP 中转器（二合一，同一份代码两种用法）
   为什么需要它：agent.qcc.com 的 MCP 接口不返回跨域头（Access-Control-Allow-Origin=null），
   浏览器无法直接调用，必须有一个服务端中转，同时把 Key 藏在服务端。

   ── 用法 A：Cloudflare Worker（推荐，免费、无需信用卡、网页里粘贴即可）
   1. 打开 https://dash.cloudflare.com → Workers & Pages → Create → Worker
   2. 把本文件里「CF」段落以下全部代码粘进去（保留 export default 那段）
   3. Settings → Variables → 添加 QCC_TOKEN = Bearer <你的Key>
   4. 部署后得到 https://xxx.workers.dev，把这个地址填进网站「企业查询」设置

   ── 用法 B：CloudBase 云函数（Node.js 18）
   新建函数 qccProxy → 粘贴本文件里「CB」段落（exports.main）
   环境变量 QCC_TOKEN = Bearer <你的Key>
   ============================================================ */

const QCC_BASE = 'https://agent.qcc.com/mcp';
const SERVERS = ['company', 'executive', 'risk', 'ipr', 'operation', 'history'];

/* 解析 SSE / JSON 两种返回 */
async function readRpc(res) {
  const ct = res.headers.get('content-type') || '';
  const txt = await res.text();
  if (ct.includes('event-stream')) {
    const line = txt.split('\n').find(l => l.startsWith('data:'));
    if (line) { try { return JSON.parse(line.slice(5).trim()); } catch (e) { } }
    return { error: { message: 'SSE 解析失败', raw: txt.slice(0, 300) } };
  }
  try { return JSON.parse(txt); } catch (e) { return { error: { message: 'JSON 解析失败', raw: txt.slice(0, 300) } }; }
}

async function rpc(token, server, method, params, id, sessionId) {
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream',
    'Authorization': token
  };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;
  const r = await fetch(`${QCC_BASE}/${server}/stream`, {
    method: 'POST', headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: id || 1, method, params: params || {} })
  });
  const json = await readRpc(r);
  return { status: r.status, sessionId: r.headers.get('mcp-session-id') || sessionId, json };
}

/* 一次「查询公司」的完整流程：initialize → tools/call */
async function callTool(token, server, tool, args) {
  const init = await rpc(token, server, 'initialize', {
    protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'gyk-web', version: '1' }
  });
  const sid = init.sessionId;
  const out = await rpc(token, server, 'tools/call', { name: tool, arguments: args }, 2, sid);
  const j = out.json || {};
  if (j.error) return { ok: false, msg: j.error.message || '调用失败' };
  const content = (j.result && j.result.content) || [];
  const text = content.filter(c => c.type === 'text').map(c => c.text).join('\n');
  let data = text;
  try { data = JSON.parse(text); } catch (e) { }
  return { ok: true, data, isError: !!(j.result && j.result.isError) };
}

/* 便捷动作：工商登记 / 主要人员 / 股东 / 实控人 一次取回 */
async function companyBundle(token, name) {
  const tasks = [
    ['company', 'get_company_registration_info', { company_name: name, keyword: name }],
    ['company', 'get_key_personnel', { company_name: name, keyword: name }],
    ['company', 'get_actual_controller', { company_name: name, keyword: name }],
    ['company', 'get_company_profile', { company_name: name, keyword: name }]
  ];
  const res = {};
  for (const [server, tool, args] of tasks) {
    try { res[tool] = await callTool(token, server, tool, args); }
    catch (e) { res[tool] = { ok: false, msg: String(e.message || e) }; }
  }
  return res;
}

/* ============================ CF：Cloudflare Worker ============================ */
export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Methods': 'POST,OPTIONS'
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    const token = env.QCC_TOKEN || '';
    if (!token) return json({ ok: false, msg: '缺少 QCC_TOKEN 环境变量' }, cors);
    let body = {};
    try { body = await request.json(); } catch (e) { }
    const name = String(body.name || '').trim();
    if (!name) return json({ ok: false, msg: '缺少公司名 name' }, cors);
    const data = await companyBundle(token, name);
    return json({ ok: true, name, data }, cors);
  }
};
function json(o, cors) {
  return new Response(JSON.stringify(o), { headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors || {}) });
}

/* ============================ CB：CloudBase 云函数 ============================ */
/* 若部署为云函数，把下面这段保留、上面 export default 删除即可
exports.main = async (event) => {
  const token = process.env.QCC_TOKEN || '';
  if (!token) return { ok: false, msg: '缺少 QCC_TOKEN 环境变量' };
  const name = String(event.name || '').trim();
  if (!name) return { ok: false, msg: '缺少公司名 name' };
  const data = await companyBundle(token, name);
  return { ok: true, name, data };
};
*/
