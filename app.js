(() => {
'use strict';

// Não roda dentro de iframe de outro site (proteção contra clickjacking).
if (window.top !== window.self) { document.documentElement.textContent = ''; return; }

const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const NOME_DIA = { Seg: 'Segunda', Ter: 'Terça', Qua: 'Quarta', Qui: 'Quinta', Sex: 'Sexta', Sáb: 'Sábado' };
const META = 42 * 60, TOL = 10;
const COLS = ['filial', 'unidade', 'setor', 'colaborador', 'dia', 'entrada', 'saida_almoco', 'retorno_almoco', 'saida'];

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '').trim()); return m ? +m[1] * 60 + +m[2] : null; };
const normT = (t) => { const m = toMin(t); return m == null ? '' : pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
// Dias vindos do banco passam por aqui: só Seg..Sáb, 4 horários HH:MM (o resto é descartado).
const limparDias = (dias) => {
  const out = {};
  if (dias && typeof dias === 'object' && !Array.isArray(dias))
    for (const d of DIAS) { const v = dias[d]; if (Array.isArray(v)) out[d] = [0, 1, 2, 3].map((i) => normT(v[i])); }
  return out;
};
const fh = (m) => { const s = m < 0 ? '−' : ''; m = Math.abs(Math.round(m)); return s + Math.floor(m / 60) + 'h' + pad(m % 60); };
const fsaldo = (m) => (m > 0 ? '+' : '') + fh(m);
const hoje = () => new Date().toLocaleDateString('pt-BR');
const quando = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2600);
}

// ---------- Supabase
const cfg = window.ESCALA_CONFIG || {};
if (!cfg.supabaseUrl || cfg.supabaseUrl.includes('SEU-PROJETO')) {
  document.body.innerHTML = '<div class="auth"><div class="auth-box"><h1>Configuração pendente</h1><p>Preencha <b>config.js</b> com a URL e a chave pública do projeto no Supabase.</p></div></div>';
  return;
}
const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);

// ---------- Estado
const st = { user: null, admin: false, filiais: [], colabs: [], unidadeSel: null, setorSel: '', editando: null };
const COD = () => Object.fromEntries(st.filiais.map((f) => [f.nome, f.codigo]));
const FIL = () => st.filiais.map((f) => f.nome);

// ---------- Cálculo (mesmas regras do dashboard)
function calcDia(v) {
  if (!Array.isArray(v)) return null;
  const [e, sa, ra, s] = v.map(toMin);
  if (e == null || s == null) return { min: 0, ok: false, st: 'Horário incompleto' };
  const alm = sa != null && ra != null ? ra - sa : null;
  const min = s - e - (alm || 0);
  let msg = 'Ok';
  if (min > 360) { if (!alm) msg = 'Sem almoço'; else if (alm < 60) msg = 'Almoço abaixo de 1h'; else if (alm > 120) msg = 'Almoço acima de 2h'; }
  else if (alm != null && alm > 0 && alm < 15) msg = 'Intervalo abaixo de 15 min';
  return { min, alm, ok: msg === 'Ok', st: msg };
}
function calc(c) {
  const dias = {}; let total = 0; const problemas = [];
  for (const d of DIAS) {
    const r = calcDia(c.dias && c.dias[d]); dias[d] = r;
    if (r) { total += r.min; if (!r.ok) problemas.push(d + ': ' + r.st); }
  }
  const saldo = total - META;
  return { dias, total, saldo, status: Math.abs(saldo) <= TOL ? 'Dentro' : saldo < 0 ? 'Abaixo' : 'Acima', problemas, semSetor: !String(c.setor || '').trim(), folgas: DIAS.filter((d) => !(c.dias || {})[d]) };
}
function resumo(cs) {
  const r = { n: cs.length, dentro: 0, abaixo: 0, acima: 0, alm: 0, sem: 0 };
  for (const c of cs) { const k = calc(c); r[k.status.toLowerCase()]++; if (k.problemas.length) r.alm++; if (k.semSetor) r.sem++; }
  r.erros = r.abaixo + r.acima + r.alm + r.sem;
  return r;
}
const ukey = (c) => c.filial + '|' + c.unidade;
const nomeU = (u) => u.filial + (u.unidade === 'Loja' ? '' : ' · ' + u.unidade);
function unidades() {
  const m = new Map();
  for (const f of FIL()) m.set(f + '|Loja', { filial: f, unidade: 'Loja', colabs: [] });
  for (const c of st.colabs) { if (!m.has(ukey(c))) m.set(ukey(c), { filial: c.filial, unidade: c.unidade, colabs: [] }); m.get(ukey(c)).colabs.push(c); }
  const ord = (u) => (FIL().indexOf(u.filial) + 1 || 99) * 2 + (u.unidade === 'Loja' ? 0 : 1);
  return [...m.values()].filter((u) => u.unidade === 'Loja' || u.colabs.length).sort((a, b) => ord(a) - ord(b));
}
const pill = (s) => `<span class="pill ${s === 'Dentro' ? 'ok' : 'bad'}">${s} de 42h</span>`;
function cellDia(v, r) {
  if (!v) return '<div class="day off">Folga</div>';
  const [e, sa, ra, s] = Array.isArray(v) ? v.map(esc) : ['', '', '', ''];
  const faixa = sa && ra ? `${e}–${sa}<br>${ra}–${s}` : `${e}–${s}`;
  return `<div class="day${r && !r.ok ? ' alert' : ''}">${faixa}<br><span class="h">${fh(r ? r.min : 0)}</span>${r && !r.ok ? `<br><i>${esc(r.st)}</i>` : ''}</div>`;
}

// ---------- Telas
function mostrar(id) { ['login', 'criar', 'senha', 'negado', 'app'].forEach((v) => $('#v-' + v).classList.toggle('hidden', v !== id)); }
function aba(t) {
  document.querySelectorAll('nav.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  ['painel', 'escalas', 'historico', 'relatorios', 'equipe'].forEach((x) => $('#t-' + x).classList.toggle('hidden', x !== t));
  if (t === 'historico') carregarHistorico();
  if (t === 'equipe') carregarEquipe();
}
document.querySelectorAll('nav.tabs button').forEach((b) => b.addEventListener('click', () => aba(b.dataset.tab)));

// ---------- Autenticação
const hashTipo = new URLSearchParams(location.hash.slice(1)).get('type');
let precisaSenha = hashTipo === 'invite' || hashTipo === 'recovery';

$('#f-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = $('#l-msg'); m.className = 'msg'; m.textContent = 'Entrando…';
  const { error } = await sb.auth.signInWithPassword({ email: $('#l-email').value.trim(), password: $('#l-senha').value });
  if (error) { m.className = 'msg bad'; m.textContent = 'E-mail ou senha incorretos.'; }
});
$('#b-esqueci').addEventListener('click', async () => {
  const email = $('#l-email').value.trim(), m = $('#l-msg');
  if (!email) { m.className = 'msg bad'; m.textContent = 'Digite seu e-mail acima e clique de novo.'; return; }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  m.className = error ? 'msg bad' : 'msg ok';
  m.textContent = error ? 'Não foi possível enviar agora. Tente de novo em alguns minutos.' : 'Enviamos um link para redefinir a senha.';
});
$('#f-senha').addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = $('#s-msg');
  const { error } = await sb.auth.updateUser({ password: $('#s-senha').value });
  if (error) { m.className = 'msg bad'; m.textContent = /password|senha/i.test(error.message) ? 'Senha fraca: use pelo menos 8 caracteres, com letras e números.' : 'Não foi possível salvar a senha. Tente de novo.'; return; }
  precisaSenha = false; history.replaceState(null, '', location.pathname); iniciar();
});
$('#b-ir-criar').addEventListener('click', () => { $('#c-email').value = $('#l-email').value; mostrar('criar'); $('#c-nome').focus(); });
$('#b-ir-login').addEventListener('click', () => mostrar('login'));
$('#f-criar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = $('#c-msg'); m.className = 'msg'; m.textContent = 'Criando…';
  const email = $('#c-email').value.trim().toLowerCase();
  const { data, error } = await sb.auth.signUp({
    email, password: $('#c-senha').value,
    options: { data: { nome: $('#c-nome').value.trim() }, emailRedirectTo: location.origin + location.pathname },
  });
  if (error) {
    m.className = 'msg bad';
    m.textContent = /registered|exists/i.test(error.message) ? 'Não foi possível criar com esse e-mail. Se você já tem login, use “Entrar” ou “Esqueci a senha”.'
      : /password/i.test(error.message) ? 'Senha fraca: use pelo menos 8 caracteres.' : 'Não foi possível criar: ' + error.message;
    return;
  }
  if (data.session) return; // confirmação de e-mail desligada: já entra
  m.className = 'msg ok';
  m.textContent = 'Login criado. Enviamos um e-mail de confirmação: clique no link e depois entre com seu e-mail e senha.';
});
$('#b-verificar').addEventListener('click', () => iniciar());
const sair = async () => { await sb.auth.signOut(); location.reload(); };
$('#b-sair').addEventListener('click', sair); $('#b-sair2').addEventListener('click', sair);

sb.auth.onAuthStateChange((ev, session) => {
  if (ev === 'PASSWORD_RECOVERY') precisaSenha = true;
  if (ev === 'SIGNED_IN' || ev === 'INITIAL_SESSION' || ev === 'PASSWORD_RECOVERY') {
    if (session) { st.user = session.user; setTimeout(iniciar, 0); } else mostrar('login');
  }
  if (ev === 'SIGNED_OUT') mostrar('login');
});

async function iniciar() {
  if (!st.user) return mostrar('login');
  if (precisaSenha) return mostrar('senha');
  const { data: eu } = await sb.from('rh_usuarios').select('email,nome,admin').eq('email', st.user.email.toLowerCase()).maybeSingle();
  if (!eu) { $('#n-email').textContent = st.user.email; return mostrar('negado'); }
  st.admin = !!eu.admin;
  $('#u-info').textContent = `${eu.nome || st.user.email}${st.admin ? ' · administrador' : ''}`;
  $('#tab-equipe').classList.toggle('hidden', !st.admin);
  mostrar('app');
  await carregar();
}

// ---------- Dados
async function carregar() {
  const [f, c] = await Promise.all([
    sb.from('filiais').select('*').order('ordem'),
    sb.from('colaboradores').select('*').order('nome').range(0, 4999),
  ]);
  if (f.error || c.error) { toast('Erro ao carregar dados: ' + (f.error || c.error).message); return; }
  st.filiais = f.data; st.colabs = c.data.map((x) => ({ ...x, dias: limparDias(x.dias) }));
  renderTudo();
}
sb.channel('colabs').on('postgres_changes', { event: '*', schema: 'public', table: 'colaboradores' }, () => {
  clearTimeout(carregar.t); carregar.t = setTimeout(carregar, 800);
}).subscribe();

// ---------- Painel
function renderPainel() {
  const g = resumo(st.colabs);
  const env = FIL().filter((f) => st.colabs.some((c) => c.filial === f)).length;
  $('#kpis').innerHTML = [
    [`${env}/${FIL().length}`, 'filiais com escala', env < FIL().length ? 'a' : ''], [g.n, 'colaboradores', ''], [g.dentro, 'dentro de 42h', 'g'],
    [g.abaixo, 'abaixo de 42h', g.abaixo ? 'r' : ''], [g.acima, 'acima de 42h', g.acima ? 'r' : ''],
    [g.alm, 'almoço fora da regra', g.alm ? 'r' : ''], [g.sem, 'sem setor', g.sem ? 'r' : ''],
  ].map(([v, l, c]) => `<div class="kpi ${c}"><b>${v}</b><span>${l}</span></div>`).join('');
  const cod = COD();
  $('#tb-unidades').innerHTML = '<thead><tr><th>Cód.</th><th>Filial</th><th class="n">Colab.</th><th class="n">Dentro</th><th class="n">Abaixo</th><th class="n">Acima</th><th class="n">Almoço</th><th class="n">Sem setor</th><th>Situação</th></tr></thead><tbody>' +
    unidades().map((u) => { const r = resumo(u.colabs); return `<tr class="click" data-u="${esc(u.filial + '|' + u.unidade)}"><td class="note">${esc(cod[u.filial] || '')}</td><td><b>${esc(nomeU(u))}</b></td><td class="n">${r.n}</td><td class="n">${r.dentro}</td>
      <td class="n${r.abaixo ? ' err' : ''}">${r.abaixo}</td><td class="n${r.acima ? ' err' : ''}">${r.acima}</td><td class="n${r.alm ? ' err' : ''}">${r.alm}</td><td class="n${r.sem ? ' err' : ''}">${r.sem}</td>
      <td>${!r.n ? '<span class="pill warn">Sem escala</span>' : r.erros ? '<span class="pill bad">Com pendências</span>' : '<span class="pill ok">Tudo certo</span>'}</td></tr>`; }).join('') + '</tbody>';
  const pend = st.colabs.map((c) => [c, calc(c)]).filter(([, k]) => k.status !== 'Dentro' || k.problemas.length || k.semSetor);
  $('#pend-tit').textContent = `Pendências (${pend.length})`;
  $('#tb-pend').innerHTML = pend.length ? '<thead><tr><th>Filial</th><th>Colaborador</th><th>Setor</th><th class="n">Total</th><th class="n">Saldo</th><th>Situação</th></tr></thead><tbody>' +
    pend.map(([c, k]) => `<tr class="click" data-id="${c.id}"><td>${esc(nomeU(c))}</td><td><b>${esc(c.nome)}</b></td><td>${k.semSetor ? '<span class="err">Sem setor</span>' : esc(c.setor)}</td><td class="n">${fh(k.total)}</td>
      <td class="n${k.status !== 'Dentro' ? ' err' : ''}">${fsaldo(k.saldo)}</td><td>${pill(k.status)} ${k.problemas.map((p) => `<span class="pill bad">${esc(p)}</span>`).join(' ')}</td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="note">Nenhuma pendência.</td></tr></tbody>';
}

// ---------- Escalas
function renderSelects() {
  const us = unidades();
  if (!st.unidadeSel || !us.some((u) => u.filial + '|' + u.unidade === st.unidadeSel)) st.unidadeSel = us[0] && us[0].filial + '|' + us[0].unidade;
  $('#s-unidade').innerHTML = us.map((u) => { const k = u.filial + '|' + u.unidade; return `<option value="${esc(k)}"${k === st.unidadeSel ? ' selected' : ''}>${esc(nomeU(u))} (${u.colabs.length})</option>`; }).join('');
  const rf = $('#s-rel-filial').value;
  $('#s-rel-filial').innerHTML = FIL().map((f) => `<option${f === rf ? ' selected' : ''}>${esc(f)}</option>`).join('');
  $('#m-filial').innerHTML = FIL().map((f) => `<option>${esc(f)}</option>`).join('');
  const setores = setoresLista();
  $('#dl-setores').innerHTML = setores.map((s) => `<option value="${esc(s)}">`).join('');
  if (st.setorSel && !setores.includes(st.setorSel)) st.setorSel = '';
  $('#s-setor').innerHTML = '<option value="">Todos os setores</option>' + setores.map((s) => `<option${s === st.setorSel ? ' selected' : ''}>${esc(s)}</option>`).join('');
}
function setoresLista() { return [...new Set(st.colabs.map((c) => c.setor).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt')); }
function renderEscalas() {
  const q = $('#q').value.trim().toLowerCase();
  let l = q ? st.colabs.filter((c) => (c.nome + ' ' + c.setor + ' ' + c.filial).toLowerCase().includes(q)) : st.colabs.filter((c) => ukey(c) === st.unidadeSel);
  if (st.setorSel) l = l.filter((c) => c.setor === st.setorSel);
  l = l.slice().sort((a, b) => (a.setor || '').localeCompare(b.setor || '', 'pt') || a.nome.localeCompare(b.nome, 'pt'));
  $('#tb-colabs').innerHTML = `<thead><tr>${q ? '<th>Filial</th>' : ''}<th>Colaborador</th><th>Setor</th>${DIAS.map((d) => `<th>${d}</th>`).join('')}<th class="n">Total</th><th>Status</th></tr></thead><tbody>` +
    (l.map((c) => { const k = calc(c); return `<tr class="click" data-id="${c.id}">${q ? `<td>${esc(nomeU(c))}</td>` : ''}<td><b>${esc(c.nome)}</b>${c.atualizado_por ? `<div class="note">${esc(c.atualizado_por.split('@')[0])} · ${quando(c.atualizado_em)}</div>` : ''}</td>
      <td>${k.semSetor ? '<span class="pill bad">Sem setor</span>' : esc(c.setor)}</td>${DIAS.map((d) => `<td>${cellDia(c.dias[d], k.dias[d])}</td>`).join('')}
      <td class="n"><b>${fh(k.total)}</b><div class="note">${fsaldo(k.saldo)}</div></td><td>${pill(k.status)}</td></tr>`; }).join('')
      || `<tr><td colspan="11" class="note">${q || st.setorSel ? 'Nenhum colaborador encontrado com esse filtro.' : 'Esta filial ainda não tem colaboradores.'}</td></tr>`) + '</tbody>';
}
$('#s-unidade').addEventListener('change', (e) => { st.unidadeSel = e.target.value; $('#q').value = ''; renderEscalas(); });
$('#q').addEventListener('input', renderEscalas);
$('#s-setor').addEventListener('change', (e) => { st.setorSel = e.target.value; renderEscalas(); });
$('#tb-unidades').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-u]'); if (!tr) return; st.unidadeSel = tr.dataset.u; $('#q').value = ''; renderSelects(); renderEscalas(); aba('escalas'); });
['#tb-pend', '#tb-colabs'].forEach((s) => $(s).addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) abrir(st.colabs.find((c) => c.id === tr.dataset.id)); }));
$('#b-novo').addEventListener('click', () => abrir(null));

// ---------- Editor
function abrir(c) {
  st.editando = c ? c.id : null;
  const [fil, uni] = (st.unidadeSel || (FIL()[0] + '|Loja')).split('|');
  const b = c || { nome: '', setor: '', filial: fil, unidade: uni, dias: {} };
  $('#m-tit').textContent = c ? 'Editar colaborador' : 'Novo colaborador';
  $('#m-nome').value = b.nome; $('#m-filial').value = b.filial; $('#m-unidade').value = b.unidade;
  const setores = setoresLista();
  if (b.setor && !setores.includes(b.setor)) setores.push(b.setor);
  $('#m-setor-sel').innerHTML = '<option value="">— Sem setor —</option>' + setores.map((s) => `<option${s === b.setor ? ' selected' : ''}>${esc(s)}</option>`).join('') + '<option value="__novo__">+ Novo setor…</option>';
  $('#m-setor').value = ''; $('#m-setor').classList.add('hidden');
  $('#m-excluir').classList.toggle('hidden', !c); $('#m-excluir').textContent = 'Excluir'; $('#m-msg').textContent = '';
  $('#m-dias').innerHTML = DIAS.map((d) => {
    const v = b.dias[d] || ['', '', '', ''];
    return `<tr data-d="${d}"><td><b>${NOME_DIA[d]}</b></td><td><input type="checkbox" class="m-on" aria-label="Trabalha ${NOME_DIA[d]}"${b.dias[d] || !c ? ' checked' : ''}></td>
      ${v.map((t, i) => `<td><input type="time" class="m-t" data-i="${i}" value="${esc(t)}"></td>`).join('')}<td class="n tot"></td></tr>`;
  }).join('');
  atualizarModal(); $('#modal').classList.remove('hidden'); $('#m-nome').focus();
}
function lerModal() {
  const dias = {};
  for (const tr of $('#m-dias').querySelectorAll('tr')) {
    const on = tr.querySelector('.m-on').checked;
    tr.querySelectorAll('.m-t').forEach((i) => { i.disabled = !on; });
    if (on) dias[tr.dataset.d] = [...tr.querySelectorAll('.m-t')].map((i) => normT(i.value));
  }
  const sel = $('#m-setor-sel').value;
  return { nome: $('#m-nome').value.trim(), setor: (sel === '__novo__' ? $('#m-setor').value : sel).trim(), filial: $('#m-filial').value, unidade: $('#m-unidade').value, dias };
}
function atualizarModal() {
  const c = lerModal(), k = calc(c);
  for (const tr of $('#m-dias').querySelectorAll('tr')) {
    const r = k.dias[tr.dataset.d];
    tr.querySelector('.tot').innerHTML = r ? `${fh(r.min)}${r.ok ? '' : `<div class="err sm-err">${esc(r.st)}</div>`}` : '<span class="note">Folga</span>';
  }
  $('#m-resumo').innerHTML = `Total <b>${fh(k.total)}</b> (${fsaldo(k.saldo)}) ${pill(k.status)}`;
}
const fechar = () => { $('#modal').classList.add('hidden'); st.editando = null; };
$('#m-dias').addEventListener('input', atualizarModal); $('#m-dias').addEventListener('change', atualizarModal);
$('#m-cancelar').addEventListener('click', fechar);
$('#m-setor-sel').addEventListener('change', (e) => {
  const novo = e.target.value === '__novo__';
  $('#m-setor').classList.toggle('hidden', !novo); if (novo) $('#m-setor').focus();
});
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') fechar(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').classList.contains('hidden')) fechar(); });
$('#m-copiar').addEventListener('click', () => {
  const trs = [...$('#m-dias').querySelectorAll('tr')];
  const src = trs.find((t) => t.querySelector('.m-on').checked && t.dataset.d !== 'Sáb'); if (!src) return;
  const vals = [...src.querySelectorAll('.m-t')].map((i) => i.value);
  trs.forEach((t) => { if (t !== src && t.dataset.d !== 'Sáb' && t.querySelector('.m-on').checked) t.querySelectorAll('.m-t').forEach((i, j) => { i.value = vals[j]; }); });
  atualizarModal();
});
$('#m-salvar').addEventListener('click', async () => {
  const v = lerModal(), m = $('#m-msg'); m.className = 'msg bad';
  if (!v.nome) { m.textContent = 'Informe o nome do colaborador.'; return; }
  for (const [d, t] of Object.entries(v.dias)) {
    if (!t[0] || !t[3]) { m.textContent = `${NOME_DIA[d]}: informe entrada e saída, ou desmarque "Trabalha".`; return; }
    if (!!t[1] !== !!t[2]) { m.textContent = `${NOME_DIA[d]}: informe a saída e o retorno do almoço, ou deixe os dois vazios.`; return; }
  }
  m.className = 'msg'; m.textContent = 'Salvando…';
  const r = st.editando ? await sb.from('colaboradores').update(v).eq('id', st.editando).select().single() : await sb.from('colaboradores').insert(v).select().single();
  if (r.error) { m.className = 'msg bad'; m.textContent = r.error.code === '23505' ? 'Já existe um colaborador com esse nome nesta filial/unidade.' : 'Não foi possível salvar: ' + r.error.message; return; }
  const i = st.colabs.findIndex((c) => c.id === r.data.id);
  const salvo = { ...r.data, dias: limparDias(r.data.dias) };
  if (i >= 0) st.colabs[i] = salvo; else st.colabs.push(salvo);
  st.unidadeSel = v.filial + '|' + v.unidade; fechar(); renderTudo(); toast('Alteração salva');
});
$('#m-excluir').addEventListener('click', async () => {
  const b = $('#m-excluir');
  if (b.textContent === 'Excluir') { b.textContent = 'Confirmar exclusão'; return; }
  const { error } = await sb.from('colaboradores').delete().eq('id', st.editando);
  if (error) { $('#m-msg').className = 'msg bad'; $('#m-msg').textContent = 'Não foi possível excluir: ' + error.message; return; }
  st.colabs = st.colabs.filter((c) => c.id !== st.editando); fechar(); renderTudo(); toast('Colaborador excluído');
});

// ---------- Histórico
function difs(a, d, acao) {
  if (/^(rh_usuarios|filiais):/.test(acao || '')) {
    const x = d || a || {};
    const quem = /^rh_usuarios/.test(acao) ? `acesso de ${esc(x.email)}${x.admin ? ' (administrador)' : ''}` : `filial ${esc(x.nome)}`;
    return (/insert/.test(acao) ? 'Liberou ' : /delete/.test(acao) ? 'Removeu ' : 'Alterou ') + quem;
  }
  if (!a) return 'Novo colaborador';
  if (!d) return 'Removido';
  const out = [];
  for (const k of ['nome', 'setor', 'filial', 'unidade']) if (a[k] !== d[k]) out.push(`${k}: ${esc(a[k] || '—')} → ${esc(d[k] || '—')}`);
  const da = limparDias(a.dias), dd = limparDias(d.dias);
  for (const dia of DIAS) {
    const x = da[dia], y = dd[dia];
    const f = (v) => !v ? 'folga' : v[1] ? `${v[0]}–${v[1]} · ${v[2]}–${v[3]}` : `${v[0]}–${v[3]}`;
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push(`${dia}: ${esc(f(x))} → ${esc(f(y))}`);
  }
  return out.join('<br>') || '—';
}
async function carregarHistorico() {
  const { data, error } = await sb.from('historico').select('*').order('em', { ascending: false }).limit(300);
  if (error) { $('#tb-hist').innerHTML = `<tbody><tr><td class="err">${esc(error.message)}</td></tr></tbody>`; return; }
  $('#tb-hist').innerHTML = '<thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Colaborador</th><th>O que mudou</th></tr></thead><tbody>' +
    (data.map((h) => `<tr><td class="note">${quando(h.em)}</td><td>${esc(h.por || '—')}</td><td>${esc(h.acao)}</td><td><b>${esc(h.nome)}</b><div class="note">${esc(nomeU(h))}</div></td><td class="day">${difs(h.antes, h.depois, h.acao)}</td></tr>`).join('')
      || '<tr><td colspan="5" class="note">Nenhuma alteração ainda.</td></tr>') + '</tbody>';
}

// ---------- Equipe RH (admin)
async function carregarEquipe() {
  const { data, error } = await sb.from('rh_usuarios').select('*').order('email');
  if (error) return;
  $('#tb-rh').innerHTML = '<thead><tr><th>E-mail</th><th>Nome</th><th>Perfil</th><th></th></tr></thead><tbody>' +
    data.map((u) => `<tr><td>${esc(u.email)}</td><td>${esc(u.nome || '')}</td><td>${u.admin ? 'Administrador' : 'RH'}</td><td>${u.email === st.user.email ? '' : `<button class="btn sm danger" data-del="${esc(u.email)}">Remover</button>`}</td></tr>`).join('') +
    `</tbody><tfoot><tr><td colspan="4"><label class="btn">Importar CSV (substitui todas as escalas)<input type="file" id="f-import" accept=".csv" hidden></label> <span class="note" id="imp-msg"></span></td></tr></tfoot>`;
  $('#f-import').addEventListener('change', importar);
}
$('#f-rh').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { error } = await sb.from('rh_usuarios').insert({ email: $('#rh-email').value.trim().toLowerCase(), nome: $('#rh-nome').value.trim(), admin: $('#rh-admin').checked });
  if (error) { toast('Não foi possível adicionar: ' + error.message); return; }
  e.target.reset(); carregarEquipe(); toast('Acesso liberado. Agora envie o convite pelo Supabase.');
});
$('#tb-rh').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-del]'); if (!b) return;
  if (b.textContent === 'Remover') { b.textContent = 'Confirmar'; return; }
  await sb.from('rh_usuarios').delete().eq('email', b.dataset.del); carregarEquipe();
});

// ---------- CSV
function parseCSV(txt) {
  txt = txt.replace(/^﻿/, '');
  const first = txt.split(/\r?\n/, 1)[0], sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (q) { if (ch === '"') { if (txt[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === sep) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const head = rows.shift().map((h) => h.trim().toLowerCase());
  return rows.filter((r) => r.some((v) => v.trim())).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}
function linhasParaColabs(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = r.filial + '|' + (r.unidade || 'Loja') + '|' + r.colaborador;
    if (!m.has(k)) m.set(k, { filial: r.filial, unidade: r.unidade || 'Loja', setor: r.setor || '', nome: r.colaborador, dias: {} });
    const d = DIAS.find((x) => x.toLowerCase() === String(r.dia).toLowerCase());
    if (d) m.get(k).dias[d] = [normT(r.entrada), normT(r.saida_almoco), normT(r.retorno_almoco), normT(r.saida)];
  }
  return [...m.values()];
}
async function importar(e) {
  const f = e.target.files[0]; if (!f) return;
  const msg = $('#imp-msg');
  try {
    const novos = linhasParaColabs(parseCSV(await f.text()));
    const faltam = [...new Set(novos.map((c) => c.filial))].filter((x) => !FIL().includes(x));
    if (faltam.length) throw new Error('Filiais não cadastradas: ' + faltam.join(', '));
    if (!confirm(`Substituir todas as escalas por ${novos.length} colaboradores de "${f.name}"?`)) return;
    msg.textContent = 'Importando…';
    const r = await sb.rpc('substituir_escalas', { novos }); // tudo ou nada, só administrador
    if (r.error) throw r.error;
    msg.textContent = `${novos.length} colaboradores importados.`; await carregar();
  } catch (err) { msg.textContent = 'Erro: ' + err.message; }
}
// Neutraliza fórmulas ao abrir no Excel (=, +, -, @) e põe aspas quando preciso.
const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",;\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
$('#b-csv').addEventListener('click', () => {
  const linhas = [COLS.join(',')];
  for (const c of st.colabs) for (const d of DIAS) if (c.dias[d]) linhas.push([c.filial, c.unidade, c.setor, c.nome, d, ...c.dias[d]].map((v) => csvCell(v || '')).join(','));
  const a = document.createElement('a'); const dt = new Date();
  a.href = URL.createObjectURL(new Blob(['﻿' + linhas.join('\n') + '\n'], { type: 'text/csv;charset=utf-8' }));
  a.download = `escalas_${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- Relatórios
const CRIT = '<p class="note">Critérios: meta de 42h semanais (tolerância de 10 min) · horas do dia = saída − entrada − almoço · almoço entre 1h e 2h nas jornadas acima de 6h · até 6h, sem intervalo ou intervalo de 15 min · domingo é folga para todos.</p>';
function kpisRel(r, extra) {
  return `<div class="kpis">${(extra || []).concat([[r.n, 'colaboradores', ''], [r.dentro, 'dentro de 42h', 'g'], [r.abaixo, 'abaixo de 42h', r.abaixo ? 'r' : ''], [r.acima, 'acima de 42h', r.acima ? 'r' : ''], [r.alm + r.sem, 'almoço / setor pendente', r.alm + r.sem ? 'r' : '']]).slice(0, 6)
    .map(([v, l, c]) => `<div class="kpi ${c}"><b>${v}</b><span>${l}</span></div>`).join('')}</div>`;
}
function tabelaColabs(cs) {
  const l = cs.slice().sort((a, b) => (a.setor || '').localeCompare(b.setor || '', 'pt') || a.nome.localeCompare(b.nome, 'pt'));
  return `<table><thead><tr><th>Colaborador</th><th>Setor</th>${DIAS.map((d) => `<th>${d}</th>`).join('')}<th class="n">Total</th><th>Status</th></tr></thead><tbody>` +
    l.map((c) => { const k = calc(c); return `<tr><td><b>${esc(c.nome)}</b></td><td>${k.semSetor ? '<span class="err">Sem setor</span>' : esc(c.setor)}</td>${DIAS.map((d) => `<td>${cellDia(c.dias[d], k.dias[d])}</td>`).join('')}
      <td class="n"><b>${fh(k.total)}</b><div class="note">${fsaldo(k.saldo)}</div></td><td>${pill(k.status)}</td></tr>`; }).join('') + '</tbody></table>';
}
function pendRel(cs) {
  const p = cs.map((c) => [c, calc(c)]).filter(([, k]) => k.status !== 'Dentro' || k.problemas.length || k.semSetor);
  if (!p.length) return '<p>Nenhuma pendência.</p>';
  return '<table><thead><tr><th>Filial</th><th>Colaborador</th><th>Setor</th><th class="n">Total</th><th class="n">Saldo</th><th>Situação</th></tr></thead><tbody>' +
    p.map(([c, k]) => `<tr><td>${esc(nomeU(c))}</td><td><b>${esc(c.nome)}</b></td><td>${esc(c.setor)}</td><td class="n">${fh(k.total)}</td><td class="n err">${fsaldo(k.saldo)}</td><td>${pill(k.status)} ${k.problemas.map((x) => `<span class="pill bad">${esc(x)}</span>`).join(' ')}</td></tr>`).join('') + '</tbody></table>';
}
const rodape = (t) => `<div class="foot">Controle de Escala 5x2 · 42h · ${esc(t)} · gerado em ${hoje()} por ${esc(st.user.email)}</div>`;
function relGeral() {
  const us = unidades(), g = resumo(st.colabs), cod = COD();
  const env = FIL().filter((f) => st.colabs.some((c) => c.filial === f));
  let h = `<img class="rel-logo" src="img/logo-moveletro.png" alt="Moveletro"><h1>Relatório geral · Escala 5x2 · 42h</h1><div class="sub">Gerado em ${hoje()}</div><br>${kpisRel(g, [[`${env.length}/${FIL().length}`, 'filiais com escala', '']])}${CRIT}`;
  h += `<h2>Situação de envio</h2><div class="grid4">${FIL().map((f) => `<div><span class="pill ${env.includes(f) ? 'ok' : 'bad'}">${esc(cod[f])}</span> ${esc(f)}</div>`).join('')}</div>`;
  h += '<h2>Resumo por filial</h2><table><thead><tr><th>Filial</th><th class="n">Colab.</th><th class="n">Dentro</th><th class="n">Abaixo</th><th class="n">Acima</th><th class="n">Almoço</th><th class="n">Sem setor</th></tr></thead><tbody>' +
    us.map((u) => { const r = resumo(u.colabs); return `<tr><td><b>${esc(nomeU(u))}</b></td><td class="n">${r.n}</td><td class="n">${r.dentro}</td><td class="n">${r.abaixo}</td><td class="n">${r.acima}</td><td class="n">${r.alm}</td><td class="n">${r.sem}</td></tr>`; }).join('') + '</tbody></table>';
  h += `<h2>Pendências</h2>${pendRel(st.colabs)}`;
  if ($('#c-detalhe').checked) { h += '<h2 class="pb">Colaboradores por filial</h2>'; for (const u of us) if (u.colabs.length) h += `<h3>${esc(nomeU(u))} <span class="note">· ${u.colabs.length}</span></h3>${tabelaColabs(u.colabs)}`; }
  return h + rodape('relatório geral');
}
function relFilial(f) {
  const us = unidades().filter((u) => u.filial === f), todos = us.flatMap((u) => u.colabs);
  let h = `<img class="rel-logo" src="img/logo-moveletro.png" alt="Moveletro"><h1>${esc(f)} · Escala 5x2 · 42h</h1><div class="sub">${esc(COD()[f] || '')} · relatório da filial · ${hoje()}</div><br>`;
  if (!todos.length) return h + '<p>Sem escala lançada.</p>';
  h += kpisRel(resumo(todos)) + CRIT + `<h2>Pendências</h2>${pendRel(todos)}`;
  for (const u of us) if (u.colabs.length) h += `<h2>${esc(nomeU(u))} <span class="note">· ${u.colabs.length} colaboradores</span></h2>${tabelaColabs(u.colabs)}`;
  return h + rodape(f);
}
function relSetor(termo) {
  const t = termo.trim().toLowerCase(); const l = st.colabs.filter((c) => (c.setor || '').toLowerCase().includes(t));
  let h = `<img class="rel-logo" src="img/logo-moveletro.png" alt="Moveletro"><h1>Setor: ${esc(termo)} · Escala 5x2 · 42h</h1><div class="sub">Todas as filiais · ${hoje()}</div><br>`;
  if (!l.length) return h + '<p>Nenhum colaborador nesse setor.</p>';
  h += kpisRel(resumo(l), [[new Set(l.map((c) => c.filial)).size, 'filiais', '']]) + CRIT;
  for (const u of unidades()) { const cs = l.filter((c) => ukey(c) === u.filial + '|' + u.unidade); if (cs.length) h += `<h3>${esc(nomeU(u))} <span class="note">· ${cs.length}</span></h3>${tabelaColabs(cs)}`; }
  return h + rodape('setor ' + termo);
}
const mostrarRel = (html) => { $('#rel').innerHTML = html; $('#b-imprimir').disabled = false; };
$('#b-rel-geral').addEventListener('click', () => mostrarRel(relGeral()));
$('#b-rel-filial').addEventListener('click', () => mostrarRel(relFilial($('#s-rel-filial').value)));
$('#b-rel-setor').addEventListener('click', () => { const v = $('#i-rel-setor').value; if (v.trim()) mostrarRel(relSetor(v)); });
$('#b-imprimir').addEventListener('click', () => window.print());

function renderTudo() { renderSelects(); renderPainel(); renderEscalas(); }
})();
