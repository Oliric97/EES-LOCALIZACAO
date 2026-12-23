// Telas e navegação.
import * as R from './regras.js';
import * as BD from './dados.js';
import { abrirPlanilha } from './planilha.js';
import { abrirMapa } from './mapa.js';

const $ = s => document.querySelector(s);
const tela = $('#tela');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

let E;                 // estado lido do banco
let eu = null;         // usuário logado
let convite = null;    // pedido de instalação do navegador
let aoSair = null;     // limpeza da tela atual (ex.: desligar o GPS)
let planoCarteira = null, planoEnderecos = null;
const lista = { municipio: '', busca: '', rolagem: 0 };
let vistaMapa = null;  // onde o mapa estava, para voltar ao mesmo ponto depois de abrir um EES

const souAdmin = () => eu?.perfil === 'admin';
const recarregar = async () => {
  E = await BD.carregar();
  eu = E.usuarios.find(u => u.usuario === E.ajustes.sessao) || null;
  const antigas = eu ? [...E.visitas.values()].filter(v => !v.ts) : []; // roteiro de quando ele ainda não era trocado com a equipe
  if (antigas.length) { await BD.salvarRoteiro(antigas.map(v => ({ ...novaVisita(v.cod), ...v })), eu); E = await BD.carregar(); }
};
const visiveis = () => E.ajustes.so_ativos ? E.carteira.filter(R.ehAtivo) : E.carteira;
const acharEes = cod => E.carteira.find(e => e.cod === cod);

/* ---------- Peças de tela ---------- */

const svg = (d, t = 24) => `<svg width="${t}" height="${t}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONE = {
  voltar: svg('<path d="m15 18-6-6 6-6"/>'),
  ir: svg('<path d="m3 11 19-9-9 19-2-8-8-2z"/>', 22),
  pino: svg('<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>', 20),
  busca: svg('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>', 20),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>', 20),
};

const topo = (texto = '') => `<div class="topo"><button class="voltar" data-acao="voltar" aria-label="Voltar">${ICONE.voltar}</button><span class="sub">${esc(texto)}</span></div>`;
const cabeca = (titulo, extra = '') => `<div class="cabeca"><h1 tabindex="-1">${esc(titulo)}</h1>${extra}</div>`;
const chip = t => `<span class="chip"><i></i>${esc(t)}</span>`;
const seloPerfil = () => chip(`Perfil: ${souAdmin() ? 'Admin' : 'Técnico'}`);
const campo = (rotulo, valor) => `<div class="campo"><span class="rotulo">${rotulo}</span><span class="valor">${valor ? esc(valor) : '<span class="vazio">Não informado</span>'}</span></div>`;
const entrada = (rotulo, nome, attrs = '', valor = '') => `<label class="campo"><span class="rotulo">${rotulo}</span><input name="${nome}" value="${esc(valor)}" ${attrs}></label>`;
const seletor = (rotulo, id, classe = '') => `<label class="btn ${classe}">${rotulo}<input type="file" id="${id}" class="oculto"></label>`;
const situacao = r => R.temLocalizacao(r) ? '<span class="ok">Localização registrada</span>' : '<span class="falta">Sem localização</span>';
const selo = e => R.ehAtivo(e) ? '' : `<span class="selo">${esc(e.situacao)}</span>`;
const linkRota = (e, classe, dentro) => {
  const l = R.linkMapa(e, E.registros.get(e.cod), navigator.userAgent);
  return l ? `<a class="${classe}" href="${esc(l)}" ${l.startsWith('https') ? 'target="_blank" rel="noopener"' : ''} aria-label="Como chegar: ${esc(e.nome)}">${dentro}</a>` : '';
};

let relogio;
function avisar(texto) {
  const a = $('#aviso');
  a.textContent = texto;
  a.classList.add('visivel');
  clearTimeout(relogio);
  relogio = setTimeout(() => a.classList.remove('visivel'), Math.max(2500, texto.length * 70)); // tempo de leitura
}

function perguntar({ titulo, html = '', sim, nao = 'Cancelar' }) {
  const d = $('#pergunta');
  d.innerHTML = `<h2>${esc(titulo)}</h2><div class="msg">${html}</div><button class="btn p" value="sim">${esc(sim)}</button>${nao ? `<button class="btn t" value="nao">${esc(nao)}</button>` : ''}`;
  d.showModal();
  // Responde 'sim', 'nao' ou '' (fechou sem escolher). O evento "close" pode chegar atrasado,
  // já com outra pergunta aberta; por isso o toque responde na hora e o atrasado é ignorado.
  return new Promise(ok => {
    d.onclick = e => { const b = e.target.closest('button'); if (b) { d.close(); ok(b.value); } };
    d.onclose = () => { if (!d.open) ok(''); };
  });
}

/* ---------- Navegação: cada tela tem um endereço, então o "voltar" do celular funciona ---------- */

let passo = history.state?.passo || 0;
const ir = h => { location.hash = h; };
const trocar = h => { location.replace(h); };
const voltar = pai => { if (passo > 0) history.back(); else trocar(pai); };
const rotaPai = () => { const p = location.hash.split('/'); return p[1] === 'roteiro' && p[2] ? '#/roteiro' : p[1] === 'ees' && p[3] ? `#/ees/${p[2]}` : p[1] === 'usuarios' ? '#/dados' : '#/'; };

addEventListener('hashchange', () => {
  if (history.state?.passo == null) history.replaceState({ passo: ++passo }, ''); else passo = history.state.passo;
  if ($('#pergunta').open) $('#pergunta').close();
  desenhar();
});

function desenhar() {
  aoSair?.();
  aoSair = null;
  planoCarteira = planoEnderecos = null;
  if (!E.usuarios.length) telaInicio();
  else if (!eu) telaLogin();
  else {
    const [, nome, cod, acao] = location.hash.split('/').map(decodeURIComponent);
    const ees = nome === 'ees' && acharEes(cod);
    if (ees) ({ gps: telaGps, editar: telaEditar }[acao] || telaDetalhe)(ees);
    else if (nome === 'roteiro' && cod === 'nova') telaEscolherVisita();
    else if (nome === 'roteiro' && acharEes(cod)) telaVisita(acharEes(cod));
    else if (nome === 'roteiro') telaRoteiro();
    else if (nome === 'mapa') telaMapa();
    else if (nome === 'dados') telaDados();
    else if (nome === 'painel' && souAdmin()) telaPainel();
    else if (nome === 'usuarios' && souAdmin()) telaUsuarios();
    else return telaLista();
  }
  scrollTo(0, 0);
  tela.querySelector('h1')?.focus({ preventScroll: true });
}

/* ---------- Primeiro uso e login ---------- */

const botaoInstalar = () => convite ? '<button class="btn" data-acao="instalar">Instalar no celular</button>' : '';

function telaInicio() {
  tela.innerHTML = cabeca('Bem-vindo', '<p class="sub">Localização dos EES · CESOL Sertão São Francisco</p>') + `<div class="pilha">
    ${botaoInstalar()}
    <h2>Sou da equipe técnica</h2>
    <p class="msg">Escolha o arquivo que a coordenação enviou por WhatsApp ou e-mail.</p>
    ${seletor('Abrir arquivo da coordenação', 'arq-base', 'p')}
    <h2 class="separa">Sou da coordenação</h2>
    <p class="msg">Crie o acesso de admin deste aparelho.</p>
    <button class="btn" data-acao="abrir-admin">Criar acesso de admin</button>
    <form id="f-admin" class="pilha dentro" hidden>${camposUsuario()}<button class="btn p">Criar e entrar</button></form>
  </div>`;
}

const camposUsuario = () => entrada('Nome', 'nome', 'required maxlength="60" autocomplete="name" placeholder="Nome e sobrenome"') +
  entrada('Usuário', 'usuario', 'required maxlength="30" autocapitalize="none" autocomplete="username" placeholder="Ex.: maria"') +
  entrada('Senha ou PIN', 'senha', 'type="password" required minlength="4" autocomplete="new-password" placeholder="Pelo menos 4 números ou letras"');

function telaLogin() {
  tela.innerHTML = cabeca('Entrar', '<p class="sub">Localização dos EES · CESOL Sertão São Francisco</p>') + `<form id="f-login" class="pilha">
    ${entrada('Usuário', 'usuario', 'required autocapitalize="none" autocomplete="username" placeholder="Seu usuário"', E.ajustes.ultimo_usuario)}
    ${entrada('Senha', 'senha', 'type="password" required autocomplete="current-password" placeholder="Sua senha"')}
    <p class="erro" role="alert"></p>
    <button class="btn p">Entrar</button>
    <p class="msg centro">Acesso restrito à equipe do CESOL.</p>
    ${botaoInstalar()}</form>
    ${E.usuarios.some(u => u.perfil === 'admin') ? '' : `<div class="pilha"><p class="msg centro">Não consegue entrar? Abra o arquivo mais novo da coordenação.</p>${seletor('Abrir arquivo da coordenação', 'arq-base')}</div>`}`;
}

async function entrar(usuario) {
  await BD.salvarAjuste('ultimo_usuario', usuario);
  await BD.salvarAjuste('sessao', usuario);
  await recarregar();
  Object.assign(lista, { municipio: '', busca: '', rolagem: 0 });
  vistaMapa = null;
  if (location.hash && location.hash !== '#/') trocar('#/'); else desenhar();
}

const chaveUsuario = t => R.normalizar(t).toLowerCase().replace(/\s/g, '.');

async function lerNovoUsuario(form, perfil) {
  const f = Object.fromEntries(new FormData(form));
  const u = { nome: R.limpar(f.nome), usuario: chaveUsuario(f.usuario), senha: f.senha, perfil };
  if (!u.nome || !u.usuario) { avisar('Preencha o nome e o usuário.'); return null; }
  if (E.usuarios.some(x => x.usuario === u.usuario)) { avisar('Já existe alguém com esse usuário.'); return null; }
  await BD.salvarUsuario(u);
  return u;
}

/* ---------- Lista ---------- */

function telaLista() {
  tela.innerHTML = cabeca('Localização dos EES', `<p class="sub">CESOL Sertão São Francisco</p>${chip('Off-line: dados salvos no aparelho')}`) + `
    <div class="linha"><button class="btn-s cresce" data-ir="#/dados">Importar / exportar dados</button><button class="btn-s" data-acao="sair">Sair</button></div>
    <div class="linha"><button class="btn-s cresce" data-ir="#/roteiro">Roteiro da semana (${roteiroAtual().length})</button>${souAdmin() ? '<button class="btn-s cresce" data-ir="#/painel">Painel de preenchimento</button>' : ''}</div>
    ${E.carteira.some(e => !R.ehAtivo(e)) ? `<label class="chave"><input type="checkbox" role="switch" id="so-ativos" ${E.ajustes.so_ativos ? 'checked' : ''}><span>Mostrar só os ativos (${E.carteira.filter(R.ehAtivo).length} de ${E.carteira.length})</span></label>` : ''}
    ${E.carteira.length ? `<div class="abas" role="group" aria-label="Município"></div>
    <div class="linha busca-mapa"><label class="busca cresce">${ICONE.busca}<input id="busca" type="search" enterkeyhint="search" aria-label="Buscar por nome ou produto" placeholder="Nome ou produto" value="${esc(lista.busca)}"></label><button class="btn-s" data-ir="#/mapa">${ICONE.pino} Mapa</button></div>
    <div class="pilha" id="cards"></div>` : `<div class="pilha"><p class="msg">A lista de empreendimentos ainda está vazia. ${souAdmin()
      ? 'Comece pela planilha do raio-x.</p><button class="btn p" data-ir="#/dados">Carregar a carteira</button>'
      : 'Importe o arquivo que a coordenação enviou.</p><button class="btn p" data-ir="#/dados">Importar base do admin</button>'}</div>`}`;
  if (E.carteira.length) {
    desenharAbas();
    desenharCards();
    tela.querySelector('.aba[aria-pressed=true]').scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  scrollTo(0, lista.rolagem);
  aoSair = () => { lista.rolagem = scrollY; };
}

// A rolagem precisa ser lida antes de a próxima tela entrar.
addEventListener('scroll', () => { if ($('#cards')) lista.rolagem = scrollY; }, { passive: true });

function desenharAbas() {
  const municipios = R.listarMunicipios(visiveis());
  if (!municipios.some(m => m.nome === lista.municipio)) lista.municipio = '';
  $('.abas').innerHTML = [{ nome: '', qtd: visiveis().length }, ...municipios].map(m =>
    `<button class="aba" data-municipio="${esc(m.nome)}" aria-pressed="${m.nome === lista.municipio}">${esc(m.nome || 'Todos')} · ${m.qtd}</button>`).join('');
}

function desenharCards() {
  const achados = R.filtrar(visiveis(), lista.municipio, lista.busca);
  const fora = lista.busca ? R.filtrar(E.carteira, '', lista.busca).length - achados.length : 0;
  $('#cards').innerHTML = achados.map(e => `<div class="card"><a class="card-corpo" href="#/ees/${encodeURIComponent(e.cod)}">
      <span class="nome">${esc(e.nome)}</span>
      <span class="sub">${esc([e.produto, e.zona, lista.municipio ? '' : e.municipio].filter(Boolean).join(' · '))}</span>
      ${selo(e)}${situacao(E.registros.get(e.cod))}</a>${linkRota(e, 'navegar', ICONE.ir)}</div>`).join('') +
    (achados.length ? '' : `<p class="msg">Nenhum empreendimento encontrado${lista.municipio ? ` em ${esc(lista.municipio)}` : ''}.</p>`) +
    (fora ? `<button class="btn" data-acao="ver-todos">Ver ${plural(fora, 'resultado', 'resultados')} fora deste filtro</button>` : '');
}

/* ---------- Mapa ---------- */

function telaMapa() {
  const { municipio } = lista;
  const comGps = R.filtrar(visiveis(), municipio, '').filter(e => R.temGps(E.registros.get(e.cod)));
  tela.innerHTML = topo((municipio || 'Todos os municípios') + (E.ajustes.so_ativos ? ' · só ativos' : '')) + cabeca('Mapa', `<p class="sub">${comGps.length
    ? `${plural(comGps.length, 'empreendimento', 'empreendimentos')} com GPS. Toque em um pino.` : 'Nenhum empreendimento com GPS neste filtro ainda'}</p>`) + `<div class="pilha">
    <div id="mapa-aviso" class="campo" role="status" hidden><span class="valor">O mapa precisa de internet. Sem sinal, use a lista e o botão Como chegar.</span>
      <button class="btn-s" data-acao="tentar-mapa">Tentar de novo</button></div>
    <div id="mapa" class="mapa" role="region" aria-label="Mapa dos empreendimentos"></div></div>`;
  const pontos = comGps.map(e => {
    const { latitude, longitude } = E.registros.get(e.cod);
    const balao = document.createElement('div');
    balao.className = 'balao';
    balao.innerHTML = `<span class="nome">${esc(e.nome)}</span><span class="sub">${esc(e.municipio)}</span><a class="btn p" href="#/ees/${encodeURIComponent(e.cod)}">Abrir detalhes</a>`;
    return { latitude, longitude, nome: e.nome, balao };
  });
  const encerrar = abrirMapa($('#mapa'), pontos, {
    vista: vistaMapa?.municipio === municipio ? vistaMapa : null,
    aoMover: v => { vistaMapa = { municipio, ...v }; },
    semInternet: sim => { $('#mapa-aviso').hidden = !sim; },
  });
  addEventListener('online', desenhar);
  aoSair = () => { removeEventListener('online', desenhar); encerrar(); };
}

/* ---------- Detalhe ---------- */

function telaDetalhe(e) {
  const r = E.registros.get(e.cod) || {};
  const rota = linkRota(e, 'btn p', `${ICONE.ir} Como chegar`);
  const zap = R.linkWhatsapp(r.responsavel_contato);
  tela.innerHTML = topo(e.municipio) + cabeca(e.nome, selo(e) + situacao(r)) + `<div class="pilha">
    ${campo('Produto · tipo · formalização', [e.produto, e.zona, e.formalizacao].filter(Boolean).join(' · '))}
    ${campo('Endereço / comunidade', r.endereco)}
    ${campo('Ponto de referência', r.ponto_referencia)}
    <div class="campo"><span class="rotulo">Responsável</span>${r.responsavel_nome || r.responsavel_contato
      ? `<span class="valor forte">${esc(r.responsavel_nome)}</span><span class="valor">${esc(r.responsavel_contato)}</span>` : '<span class="valor vazio">Não informado</span>'}${zap
      ? `<a class="btn-s" id="zap" href="${zap}" target="_blank" rel="noopener">Conversar no WhatsApp</a>`
      : r.responsavel_contato ? '<span class="msg">Para conversar no WhatsApp, inclua o DDD no telefone.</span>' : ''}</div>
    ${campo('Notas da visita', r.nota)}
    ${campo('Última visita técnica', R.dataBr(e.ultima_visita))}
    ${campo('GPS', R.temGps(r) ? textoGps(r) + (r.precisao != null ? ` (± ${r.precisao} m)` : '') : '')}
    ${campo('Última atualização', [R.dataBr(r.atualizado_em), r.atualizado_por].filter(Boolean).join(' · '))}
    ${rota}
    <button class="btn" data-acao="roteiro" data-cod="${esc(e.cod)}">${E.roteiro.has(e.cod) ? 'Remover do roteiro da semana' : 'Adicionar ao roteiro da semana'}</button>
    <button class="btn" data-ir="#/ees/${encodeURIComponent(e.cod)}/gps">${ICONE.pino} Registrar localização agora</button>
    <button class="btn" data-ir="#/ees/${encodeURIComponent(e.cod)}/editar">${souAdmin() ? 'Editar endereço, GPS e responsável' : 'Editar endereço e responsável'}</button>
  </div>`;
}

const grau = n => n.toFixed(5).replace('.', ',').replace('-', '−');
const textoGps = r => `${grau(r.latitude)} · ${grau(r.longitude)}`;

/* ---------- GPS ---------- */

function telaGps(e) {
  const tinha = R.temGps(E.registros.get(e.cod));
  tela.innerHTML = topo(e.nome) + cabeca('Registrar localização', '<p class="sub">Fique no local do empreendimento e aguarde o GPS.</p>') + `<div class="pilha">
    <div class="alvo buscando">${svg('<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>', 56)}</div>
    <p class="gps-estado" role="status">Buscando o GPS…</p>
    <div class="campo"><span class="rotulo">Latitude · Longitude</span><span class="valor" id="g-pos">—</span></div>
    <div class="campo"><span class="rotulo">Precisão</span><span class="valor" id="g-prec">—</span></div>
    <p class="msg centro">${tinha ? 'Este empreendimento já tem GPS. Ao salvar, o novo ponto substitui o anterior.' : 'Sem internet? Tudo bem: a localização fica salva no aparelho.'}</p>
    <button class="btn p" id="g-salvar" disabled>Salvar localização</button>
    <button class="btn t" data-acao="voltar">Cancelar</button></div>`;
  const estado = (t, classe = '') => { $('.gps-estado').textContent = t; $('.gps-estado').className = `gps-estado ${classe}`; };
  if (!navigator.geolocation) return estado('Este aparelho não tem GPS disponível.', 'falta');

  let melhor = null;
  const vigia = navigator.geolocation.watchPosition(p => {
    // Fica com a leitura mais precisa dos últimos 20 segundos, para não guardar um lugar por onde a pessoa só passou.
    if (melhor && p.coords.accuracy > melhor.coords.accuracy && p.timestamp - melhor.timestamp < 20000) return;
    melhor = p;
    $('.alvo').classList.remove('buscando');
    const m = Math.round(p.coords.accuracy);
    if (m > 100) estado('Sinal fraco. Espere um pouco, em lugar aberto.', 'falta'); else estado('GPS encontrado', 'ok');
    $('#g-pos').textContent = textoGps(p.coords);
    $('#g-prec').textContent = `± ${plural(m, 'metro', 'metros')}`;
    $('#g-salvar').disabled = false;
  }, erro => {
    if (melhor) return;
    if (erro.code === 1) {
      $('.alvo').classList.remove('buscando');
      estado('O app não tem permissão para usar o GPS. Libere a localização nas configurações do celular e tente de novo.', 'falta');
    } else estado('Ainda sem sinal. Ligue a localização do celular e vá para um lugar aberto.', 'falta');
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  aoSair = () => navigator.geolocation.clearWatch(vigia);

  $('#g-salvar').onclick = async ev => {
    ev.currentTarget.disabled = true;
    const { latitude, longitude, accuracy } = melhor.coords;
    await BD.salvarEdicoes([{ cod: e.cod, campos: { latitude: +latitude.toFixed(6), longitude: +longitude.toFixed(6), precisao: Math.round(accuracy) } }], eu);
    await recarregar();
    avisar('Localização salva no aparelho.');
    voltar(rotaPai());
  };
}

/* ---------- Edição ---------- */

function telaEditar(e) {
  const r = E.registros.get(e.cod) || {};
  const guardado = E.ajustes.rascunho;
  const rascunho = guardado?.cod === e.cod && guardado.usuario === eu.usuario ? guardado.campos : null;
  const v = rascunho || { ...r, ...gpsEscrito(r) };
  tela.innerHTML = topo(e.nome) + cabeca('Editar informações', '<p class="sub">Endereço, responsável e notas do empreendimento.</p>') + `<form id="f-editar" class="pilha" data-cod="${esc(e.cod)}">
    ${rascunho ? '<p class="msg">Recuperamos o que você estava digitando. Confira e toque em Salvar.</p>' : ''}
    ${entrada('Endereço / comunidade', 'endereco', 'maxlength="300" autocomplete="off" placeholder="Rua, nº · Comunidade"', v.endereco)}
    ${entrada('Ponto de referência', 'ponto_referencia', 'maxlength="300" autocomplete="off" placeholder="Ex.: perto da escola"', v.ponto_referencia)}
    ${souAdmin() ? `<div class="dupla">${entrada('Latitude', 'lat', 'maxlength="60" autocomplete="off" placeholder="-9,41234"', v.lat)}${entrada('Longitude', 'lon', 'maxlength="60" autocomplete="off" placeholder="-40,50321"', v.lon)}</div>
    <p class="msg">No Google Maps, segure o dedo no local, copie os números e cole no campo Latitude.</p>` : ''}
    ${entrada('Nome do responsável', 'responsavel_nome', 'maxlength="120" autocomplete="off" autocapitalize="words" placeholder="Nome e sobrenome"', v.responsavel_nome)}
    ${entrada('Telefone / WhatsApp', 'responsavel_contato', 'type="tel" maxlength="60" autocomplete="off" placeholder="(74) 9xxxx-xxxx"', v.responsavel_contato)}
    <label class="campo"><span class="rotulo">Notas da visita</span><textarea name="nota" rows="4" maxlength="2000" placeholder="Como chegar, melhor horário, cuidados…">${esc(v.nota)}</textarea></label>
    <p class="msg">Esses dados ficam salvos no aparelho, mesmo sem internet.</p>
    <button class="btn p">Salvar</button>
    <button type="button" class="btn t" data-acao="cancelar-edicao">Cancelar</button></form>`;
}

const escreverGrau = n => String(n).replace('.', ',');
const gpsEscrito = r => R.temGps(r) ? { lat: escreverGrau(r.latitude), lon: escreverGrau(r.longitude) } : { lat: '', lon: '' };

/** GPS digitado pelo admin. Devolve os campos a gravar, ou null se a pessoa quis voltar e corrigir. */
async function gpsDigitado(atual, lat, lon) {
  const antes = gpsEscrito(atual);
  if (lat === antes.lat && lon === antes.lon) return {};
  const p = R.lerCoordenadas(lat, lon);
  const pergunta = !p ? { titulo: 'Apagar o GPS deste empreendimento?', html: '<p>A latitude e a longitude ficaram vazias.</p>', sim: 'Apagar GPS' }
    : !R.pertoDaBahia(p) ? { titulo: 'Este ponto fica fora da Bahia', html: '<p>Confira se os dois números têm o sinal de menos e se não estão trocados.</p>', sim: 'Salvar assim mesmo', nao: 'Corrigir' } : null;
  if (pergunta && await perguntar(pergunta) !== 'sim') return null;
  return { ...(p || { latitude: null, longitude: null }), precisao: null }; // digitado não tem precisão medida
}

const camposEdicao = form => {
  const f = Object.fromEntries(new FormData(form));
  for (const c in f) f[c] = f[c].trim();
  return f;
};
const guardarRascunho = async valor => { E.ajustes.rascunho = valor; await BD.salvarAjuste('rascunho', valor); };

/* ---------- Roteiro ---------- */

const roteiroAtual = () => E.carteira.filter(e => E.roteiro.has(e.cod));
const novaVisita = cod => ({ cod, visitado: false, data: '', hora: '', tecnico: souAdmin() ? '' : eu.usuario, tecnico_nome: souAdmin() ? '' : eu.nome });

/** A chave "só as minhas" aparece quando há visitas minhas e de outras pessoas. */
function roteiroVisivel() {
  const itens = roteiroAtual(), minha = e => E.roteiro.get(e.cod).tecnico === eu.usuario, minhas = itens.filter(minha);
  const chave = minhas.length > 0 && minhas.length < itens.length;
  return { chave, total: itens.length, minhas: minhas.length, itens: chave && E.ajustes.so_minhas ? minhas : itens };
}

function telaRoteiro() {
  const { chave, total, minhas, itens } = roteiroVisivel(), hoje = new Date().toLocaleDateString('sv');
  tela.innerHTML = topo() + cabeca('Roteiro da semana', '<p class="sub">Visitas da equipe. Vai junto nos arquivos de troca.</p>') +
    (chave ? `<label class="chave"><input type="checkbox" role="switch" id="so-minhas" ${E.ajustes.so_minhas ? 'checked' : ''}><span>Mostrar só as minhas (${minhas} de ${total})</span></label>` : '') + `<div class="pilha">
    ${E.carteira.length ? '<button class="btn p" data-ir="#/roteiro/nova">Adicionar visita</button>' : ''}${itens.length ? R.agruparRoteiro(itens, E.roteiro).map(g =>
    `<h2>${esc(g.titulo)}</h2>` + g.itens.map(e => {
      const { visitado, data, hora, tecnico_nome } = E.roteiro.get(e.cod), cod = esc(e.cod);
      return `<div class="card coluna${visitado ? ' visitado' : ''}"><a class="card-corpo" href="#/ees/${encodeURIComponent(e.cod)}">
        ${hora ? `<span class="hora">${esc(hora)}</span>` : ''}<span class="nome">${esc(e.nome)}</span><span class="sub">${esc([e.municipio, e.produto || e.setor].filter(Boolean).join(' · '))}</span>
        <span class="sub">Quem vai: ${esc(tecnico_nome || 'a definir')}</span><span class="sub">Última visita: ${esc(R.dataBr(e.ultima_visita) || '—')}</span>${visitado ? '<span class="ok">Visitado</span>' : data && data < hoje ? '<span class="falta">A data já passou</span>' : ''}</a>
        <div class="pilha dentro"><div class="linha justa"><button class="btn-s cresce" data-acao="visitado" data-cod="${cod}">${visitado ? 'Desmarcar visita' : 'Marcar como visitado'}</button>
        ${linkRota(e, 'btn-s cresce', 'Como chegar')}<button class="btn-s" data-acao="tirar" data-cod="${cod}" aria-label="Remover do roteiro: ${esc(e.nome)}">${ICONE.x}</button></div>
        <button class="btn-s" data-ir="#/roteiro/${encodeURIComponent(e.cod)}">${data ? 'Mudar data, horário ou técnico' : 'Marcar data e horário'}</button></div></div>`;
    }).join('')).join('') + (itens.some(e => E.roteiro.get(e.cod).visitado) ? '<button class="btn t" data-acao="limpar-visitados">Limpar visitados</button>' : '')
    : '<p class="msg">Nenhum empreendimento no roteiro. Toque em “Adicionar visita” para escolher o empreendimento, a data e o horário.</p>'}</div>`;
}

function telaEscolherVisita() {
  tela.innerHTML = topo('Roteiro da semana') + cabeca('Adicionar visita', '<p class="sub">Escolha o empreendimento.</p>') +
    `<label class="busca">${ICONE.busca}<input id="busca-visita" type="search" enterkeyhint="search" aria-label="Buscar por nome ou produto" placeholder="Nome ou produto"></label><div class="pilha" id="escolhas"></div>`;
  desenharEscolhas();
}

function desenharEscolhas() {
  const achados = R.filtrar(visiveis(), '', $('#busca-visita').value);
  $('#escolhas').innerHTML = achados.map(e => `<button class="card escolha" data-acao="escolher-visita" data-cod="${esc(e.cod)}"><span class="card-corpo"><span class="nome">${esc(e.nome)}</span>
    <span class="sub">${esc([e.municipio, e.produto].filter(Boolean).join(' · '))}</span>${selo(e)}${E.roteiro.has(e.cod) ? '<span class="ok">Já está no roteiro</span>' : ''}</span></button>`).join('')
    || `<p class="msg">Nenhum empreendimento encontrado${E.ajustes.so_ativos ? ' entre os ativos' : ''}.</p>`;
}

function telaVisita(e) {
  const v = E.roteiro.get(e.cod), { tecnico, tecnico_nome } = v || novaVisita(e.cod);
  const equipe = E.usuarios.map(u => [u.usuario, u.nome]);
  if (tecnico && !equipe.some(([u]) => u === tecnico)) equipe.push([tecnico, tecnico_nome]);
  tela.innerHTML = topo('Roteiro da semana') + cabeca(e.nome, `<p class="sub">${esc(e.municipio)}</p>`) + `<form id="f-visita" class="pilha" data-cod="${esc(e.cod)}">
    ${entrada('Data da visita', 'data', 'type="date"', v?.data)}
    ${entrada('Horário', 'hora', 'type="time"', v?.hora)}
    <label class="campo"><span class="rotulo">Quem vai</span><select name="tecnico"><option value="">A definir</option>${equipe.map(([u, nome]) => `<option value="${esc(u)}" ${u === tecnico ? 'selected' : ''}>${esc(nome)}</option>`).join('')}</select></label>
    <p class="msg">Se ainda não souber, deixe em branco e marque depois.</p>
    <button class="btn p">${v ? 'Salvar' : 'Adicionar ao roteiro'}</button>
    <button type="button" class="btn t" data-acao="voltar">Cancelar</button></form>`;
}

/* ---------- Painel ---------- */
/* ---------- Painel ---------- */

function telaPainel() {
  const itens = visiveis();
  const barra = (rotulo, n, total, pct) => `<span class="rotulo">${rotulo}: ${n} de ${total} (${pct}%)</span><div class="barra"><div style="width:${pct}%"></div></div>`;
  const bloco = (titulo, itens) => {
    const p = R.preenchimento(itens, E.registros);
    return `<div class="campo"><span class="nome">${esc(titulo)}</span>${barra('Localização', p.local, p.total, p.localPct)}${barra('Responsável', p.resp, p.total, p.respPct)}</div>`;
  };
  tela.innerHTML = topo() + cabeca('Painel de preenchimento', `${seloPerfil()}<p class="sub">${E.ajustes.so_ativos ? 'Só os ativos' : 'Todos os empreendimentos'}, conforme o que já foi cadastrado neste aparelho.</p>`) +
    `<div class="pilha">${bloco('Total', itens)}${R.listarMunicipios(itens).map(m => bloco(m.nome, itens.filter(e => e.municipio === m.nome))).join('')}</div>`;
}

/* ---------- Importar / exportar ---------- */

// O técnico envia o que ele mudou e a coordenação ainda não devolveu na base.
const minhasVisitas = () => [...E.visitas.values()].filter(v => v.usuario === eu.usuario);
const minhasAlteracoes = () => [...E.pendentes.values()].filter(p => p.usuario === eu.usuario);

function telaDados() {
  tela.innerHTML = topo() + cabeca('Importar / exportar', seloPerfil()) + `<div class="pilha">${souAdmin() ? dadosAdmin() : dadosTecnico()}</div>`;
}

const dadosAdmin = () => `
  <button class="btn p" data-acao="exportar-base">Exportar base para a equipe</button>
  <p class="msg">Gera um arquivo com todos os dados e o roteiro da equipe, para enviar por WhatsApp ou e-mail.</p>
  ${seletor('Importar alterações dos técnicos', 'arq-alteracoes')}
  <p class="msg">Receba o arquivo que o técnico enviou e junte ao seu.</p>
  ${seletor('Atualizar carteira (planilha do raio-x)', 'arq-carteira')}
  <p class="msg">Lê a aba 00_CADASTRO e atualiza a lista, mantendo endereços e responsáveis já cadastrados.</p>
  <div id="resumo" class="pilha dentro" role="status"></div>
  <h2 class="separa">Outras opções</h2>
  <button class="btn-s" data-ir="#/usuarios">Usuários da equipe</button>
  <label class="btn-s">Importar endereços de uma planilha<input type="file" id="arq-enderecos" class="oculto"></label>
  <div id="resumo-enderecos" class="pilha dentro" role="status"></div>
  <button class="btn-s" data-acao="exportar-csv">Exportar para Excel (CSV)</button>`;

function dadosTecnico() {
  const minhas = [...minhasAlteracoes(), ...minhasVisitas()], novas = minhas.filter(p => !p.enviado_em).length;
  return `${seletor('Importar base do admin', 'arq-base', 'p')}
  <p class="msg">Receba o arquivo enviado pela coordenação.</p>
  <button class="btn" data-acao="enviar-alteracoes" ${minhas.length ? '' : 'disabled'}>Enviar minhas alterações${novas ? ` (${novas})` : ''}</button>
  <p class="msg">${!minhas.length ? 'Você não tem alterações para enviar.' : novas ? 'Gera um arquivo só com o que você mudou nas fichas e no roteiro, para entregar ao admin.'
    : 'Tudo já foi enviado. Se o arquivo se perdeu, toque para gerar de novo.'}</p>`;
}

/** Abre o "Compartilhar" do celular quando ele aceita o arquivo; se não, baixa. Devolve false se a pessoa cancelou. */
async function entregar(nome, conteudo, tipo) {
  const arquivo = new File([conteudo], nome, { type: tipo });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [arquivo] })) {
    try { await navigator.share({ files: [arquivo] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(arquivo), download: nome });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  await perguntar({ titulo: 'Arquivo gerado', html: `<p><b>${esc(nome)}</b></p><p>Ele está na pasta Downloads. No WhatsApp, toque em anexar, escolha Documento e selecione o arquivo.</p>`, sim: 'Entendi', nao: '' });
  return true;
}

async function exportar(tipo) {
  const base = tipo === 'base';
  if (base && !souAdmin()) return;
  const registros = base ? [...E.registros.values()] : minhasAlteracoes().map(p => E.registros.get(p.cod)).filter(Boolean);
  const visitas = base ? [...E.visitas.values()] : minhasVisitas();
  const agora = new Date();
  const pacote = {
    tipo, de: eu.nome, em: agora.toISOString(), dados: Object.fromEntries(registros.map(r => [r.cod, r])), roteiro: visitas.map(R.visitaDeTroca),
    ...(base && { carteira: E.carteira, carteira_em: E.ajustes.carteira_em || 0, usuarios: E.usuarios.filter(u => u.perfil === 'tecnico') }),
  };
  const dia = new Date(agora - agora.getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace('T', '-').replace(':', 'h');
  const nome = `cesol-ssf-${base ? 'base' : `alteracoes-${eu.usuario.replace(/[^a-z0-9.-]/g, '')}`}-${dia}.json`;
  if (!await entregar(nome, JSON.stringify(pacote), 'application/json')) return avisar('Envio cancelado.');
  await BD.marcarEnviados(registros, visitas);
  await recarregar();
  desenhar();
}

async function importarTroca(arquivo, esperado) {
  const a = R.lerArquivo(await arquivo.text());
  const primeiroUso = !E.usuarios.length;
  if (esperado === 'base' && a.tipo !== 'base') throw new Error('Este é um arquivo de alterações. Peça à coordenação o arquivo da base.');
  if (primeiroUso && !a.usuarios.length) throw new Error('Este arquivo não tem usuários. A coordenação precisa cadastrar os técnicos e exportar a base de novo.');

  const plano = R.planejarMesclagem(E.registros, E.pendentes, a.registros);
  const mudadas = new Map([...E.visitas].filter(([, v]) => v.usuario));
  const planoVisitas = R.planejarMesclagem(E.visitas, mudadas, a.roteiro, R.mesmaVisita);
  // Voltou igual: a coordenação já tem a minha versão, e a marca de "falta enviar" sai.
  const visitas = [...planoVisitas.aplicar, ...a.roteiro.filter(v => planoVisitas.confirmados.includes(v.cod))];
  const manter = [], manterVisitas = [];
  if (plano.conflitos.length || planoVisitas.conflitos.length) {
    const item = extra => c => `<li>${esc(acharEes(c.local.cod)?.nome || c.local.cod)}${extra}</li>`;
    const nomes = plano.conflitos.map(item('')).join('') + planoVisitas.conflitos.map(item(' (visita do roteiro)')).join('');
    const r = await perguntar({
      titulo: 'Você tem edições ainda não enviadas',
      html: `<p>O arquivo traz dados mais novos destes empreendimentos que você também editou:</p><ul>${nomes}</ul><p>Qual versão deve valer?</p>`,
      sim: 'Manter as minhas edições', nao: 'Usar as do arquivo',
    });
    if (!r) return avisar('Importação cancelada. Nada mudou.');
    if (r === 'sim') { manter.push(...plano.conflitos); manterVisitas.push(...planoVisitas.conflitos); }
    else { plano.aplicar.push(...plano.conflitos.map(c => c.recebido)); visitas.push(...planoVisitas.conflitos.map(c => c.recebido)); }
  }
  const novaCarteira = a.carteira?.length && (!E.carteira.length || a.carteira_em > (E.ajustes.carteira_em || 0));
  await BD.aplicarImportacao({
    aplicar: plano.aplicar, confirmados: plano.confirmados, manter, visitas, manterVisitas,
    carteira: novaCarteira ? a.carteira : null, carteira_em: a.carteira_em,
    usuarios: a.usuarios, trocarTecnicos: !souAdmin(),
  });
  await recarregar();
  desenhar();
  await perguntar({
    titulo: 'Importação concluída', sim: 'Entendi', nao: '',
    html: `${a.de ? `<p>Arquivo de ${esc(a.de)}, ${esc(R.dataBr(a.em))}.</p>` : ''}<ul>
      <li>${plural(plano.aplicar.length, 'empreendimento atualizado', 'empreendimentos atualizados')}</li>
      ${plano.antigos ? `<li>${plural(plano.antigos, 'registro do arquivo era mais antigo', 'registros do arquivo eram mais antigos')} e não ${plano.antigos === 1 ? 'entrou' : 'entraram'}</li>` : ''}
      ${visitas.length > planoVisitas.confirmados.length ? `<li>${plural(visitas.length - planoVisitas.confirmados.length, 'visita do roteiro atualizada', 'visitas do roteiro atualizadas')}</li>` : ''}
      ${manter.length + manterVisitas.length ? `<li>${plural(manter.length + manterVisitas.length, 'edição sua mantida', 'edições suas mantidas')}</li>` : ''}
      ${novaCarteira ? `<li>Lista com ${E.carteira.length} empreendimentos</li>` : ''}</ul>${primeiroUso ? '<p>Agora entre com o usuário e a senha que a coordenação passou.</p>' : ''}`,
  });
}

async function lerPlanilhaCarteira(arquivo) {
  const p = await abrirPlanilha(arquivo);
  const achar = re => p.abas.find(n => re.test(n.trim()));
  const aba = achar(/^00_CADASTRO/i), abaTrimestre = achar(/^03_CARTEIRA/i);
  if (!aba) throw new Error('Não encontrei a aba 00_CADASTRO nesta planilha.');
  const { carteira: lida, avisos } = R.extrairCadastro(await p.ler(aba));
  const visitas = abaTrimestre ? R.extrairVisitas(await p.ler(abaTrimestre)) : new Map();
  const carteira = R.completarVisitas(lida, visitas, E.carteira);
  const c = R.compararCarteiras(E.carteira, carteira), ativos = carteira.filter(R.ehAtivo).length;
  planoCarteira = carteira;
  const nomes = (titulo, l, extra = e => e.municipio) => l.length ? `<details><summary>${titulo} (${l.length})</summary><ul>${l.map(e => `<li>${esc(e.nome)} · ${esc(extra(e))}</li>`).join('')}</ul></details>` : '';
  $('#resumo').innerHTML = `<div class="campo"><span class="rotulo">Resumo da planilha</span>
    <span class="valor">${plural(carteira.length, 'empreendimento', 'empreendimentos')}, ${plural(ativos, 'ativo', 'ativos')}. ${plural(c.novos.length, 'novo', 'novos')}, ${plural(c.sairam.length, 'saiu', 'saíram')}, ${plural(c.mantidos, 'mantido', 'mantidos')}. Endereços e responsáveis preservados.</span>
    ${E.carteira.length ? nomes('Ver novos', c.novos) : ''}${nomes('Ver os que saíram da planilha', c.sairam)}${nomes('Ver quem mudou de situação', c.situacao, e => e.situacao || 'Ativo')}${nomes('Ver nomes alterados', c.renomeados, e => e.cod)}

    ${avisos.length ? `<details open><summary class="falta">Confira na planilha (${avisos.length})</summary><ul>${avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul></details>` : ''}</div>
    <button class="btn p" data-acao="aplicar-carteira">Aplicar atualização</button>`;
  $('#resumo').scrollIntoView({ block: 'center' });
}

async function lerPlanilhaEnderecos(arquivo) {
  if (!E.carteira.length) throw new Error('Carregue a carteira antes de importar os endereços.');
  const p = await abrirPlanilha(arquivo);
  let r = null;
  for (const aba of p.abas) if ((r = R.planejarEnderecos(await p.ler(aba), E.carteira, E.registros))) break;
  if (!r) throw new Error('A planilha precisa ter as colunas COD. e ENDEREÇO.');
  planoEnderecos = r.mudancas;
  $('#resumo-enderecos').innerHTML = `<div class="campo"><span class="rotulo">Resumo dos endereços</span>
    <span class="valor">${plural(r.mudancas.length, 'empreendimento será preenchido', 'empreendimentos serão preenchidos')}, ${r.semNovidade} sem novidade. O que já foi cadastrado no app não muda.</span>
    ${r.desconhecidos.length ? `<details><summary class="falta">COD. que não estão no app (${r.desconhecidos.length})</summary><p class="msg">${esc(r.desconhecidos.join(', '))}</p></details>` : ''}</div>
    ${r.mudancas.length ? '<button class="btn p" data-acao="aplicar-enderecos">Preencher endereços</button>' : ''}`;
}

/* ---------- Usuários ---------- */

function telaUsuarios() {
  tela.innerHTML = topo() + cabeca('Usuários da equipe', '<p class="sub">Depois de cadastrar os técnicos, exporte a base: o acesso deles vai junto no arquivo.</p>') + `<div class="pilha">
    ${E.usuarios.map(u => `<div class="card coluna"><div class="card-corpo"><span class="nome">${esc(u.nome)}</span><span class="sub">${esc(u.usuario)} · ${u.perfil === 'admin' ? 'Admin' : 'Técnico'}</span></div>
      <div class="linha justa"><button class="btn-s cresce" data-acao="trocar-senha" data-usuario="${esc(u.usuario)}">Trocar senha</button>${u.usuario === eu.usuario ? '' : `<button class="btn-s cresce" data-acao="remover-usuario" data-usuario="${esc(u.usuario)}">Remover</button>`}</div></div>`).join('')}
    <h2 class="separa">Novo usuário</h2>
    <form id="f-usuario" class="pilha dentro" autocomplete="off">${camposUsuario()}
      <label class="campo"><span class="rotulo">Perfil</span><select name="perfil"><option value="tecnico">Técnico</option><option value="admin">Admin (coordenação)</option></select></label>
      <button class="btn p">Cadastrar</button></form></div>`;
}

/* ---------- Ações ---------- */

const ACOES = {
  voltar: () => voltar(rotaPai()),
  instalar: async () => { const c = convite; convite = null; await c?.prompt(); desenhar(); },
  'abrir-admin': b => { b.hidden = true; $('#f-admin').hidden = false; $('#f-admin input').focus(); },
  sair: async () => { await BD.salvarAjuste('sessao', ''); await recarregar(); desenhar(); },
  roteiro: async b => {
    const { cod } = b.dataset, tinha = E.roteiro.has(cod);
    await (tinha ? BD.tirarDoRoteiro([cod], eu) : BD.salvarRoteiro([novaVisita(cod)], eu));
    await recarregar();
    b.textContent = tinha ? 'Adicionar ao roteiro da semana' : 'Remover do roteiro da semana';
    avisar(tinha ? 'Removido do roteiro.' : 'Adicionado ao roteiro.');
  },
  visitado: async b => { const { cod } = b.dataset; const v = E.roteiro.get(cod); await BD.salvarRoteiro([{ ...v, visitado: !v.visitado }], eu); await redesenharRoteiro(); },
  'escolher-visita': b => trocar(`#/roteiro/${encodeURIComponent(b.dataset.cod)}`),
  tirar: async b => { await BD.tirarDoRoteiro([b.dataset.cod], eu); await redesenharRoteiro(); },
  'limpar-visitados': async () => {
    const cods = roteiroVisivel().itens.map(e => e.cod).filter(c => E.roteiro.get(c).visitado);
    if (await perguntar({ titulo: `Limpar ${plural(cods.length, 'visita feita', 'visitas feitas')}?`, html: '<p>Elas também saem do roteiro dos outros aparelhos na próxima troca de arquivos.</p>', sim: 'Limpar' }) !== 'sim') return;
    await BD.tirarDoRoteiro(cods, eu);
    await redesenharRoteiro();
  },
  'cancelar-edicao': async () => { await guardarRascunho(null); voltar(rotaPai()); },
  'exportar-base': async () => {
    if (!E.carteira.length) return avisar('Carregue a carteira antes de exportar.');
    if (!E.usuarios.some(u => u.perfil === 'tecnico')) {
      const r = await perguntar({ titulo: 'Nenhum técnico cadastrado', html: '<p>Os técnicos só conseguem entrar no app se o acesso deles for junto na base.</p>', sim: 'Cadastrar técnicos', nao: 'Exportar assim mesmo' });
      if (r === 'sim') return ir('#/usuarios');
      if (!r) return;
    }
    await exportar('base');
  },
  'enviar-alteracoes': () => exportar('alteracoes'),
  'exportar-csv': () => souAdmin() && entregar(`cesol-ssf-localizacoes-${new Date().toLocaleDateString('sv')}.csv`, R.gerarCsv(E.carteira, E.registros), 'text/csv'),
  'aplicar-carteira': async () => {
    if (!planoCarteira || !souAdmin()) return;
    const n = planoCarteira.length;
    await BD.trocarCarteira(planoCarteira, Date.now());
    await recarregar();
    desenhar();
    avisar(`Carteira atualizada: ${plural(n, 'empreendimento', 'empreendimentos')}.`);
  },
  'aplicar-enderecos': async () => {
    if (!planoEnderecos || !souAdmin()) return;
    const n = planoEnderecos.length;
    await BD.salvarEdicoes(planoEnderecos, eu);
    await recarregar();
    desenhar();
    avisar(`Endereços preenchidos: ${n}.`);
  },
  'trocar-senha': async b => {
    const u = E.usuarios.find(x => x.usuario === b.dataset.usuario);
    const r = await perguntar({ titulo: `Nova senha de ${u.nome}`, html: entrada('Senha ou PIN', 'nova', 'type="password" autocomplete="new-password" placeholder="Pelo menos 4 números ou letras"'), sim: 'Salvar senha' });
    if (r !== 'sim') return;
    const senha = $('#pergunta input').value;
    if (senha.length < 4) return avisar('A senha precisa de pelo menos 4 números ou letras.');
    await BD.salvarUsuario({ ...u, senha });
    await recarregar();
    avisar(u.perfil === 'tecnico' ? 'Senha trocada. Exporte a base para o técnico receber.' : 'Senha trocada.');
  },
  'remover-usuario': async b => {
    const u = E.usuarios.find(x => x.usuario === b.dataset.usuario);
    if (await perguntar({ titulo: `Remover ${u.nome}?`, html: '<p>Os dados que essa pessoa cadastrou continuam no app.</p>', sim: 'Remover' }) !== 'sim') return;
    await BD.removerUsuario(u.usuario);
    await recarregar();
    desenhar();
  },
  'tentar-mapa': desenhar,
  'ver-todos': async () => { lista.municipio = ''; await filtrarAtivos(false); },
  'atualizar-app': async () => { (await navigator.serviceWorker.getRegistration())?.waiting?.postMessage('ativar'); },
};

async function filtrarAtivos(sim) {
  await BD.salvarAjuste('so_ativos', sim);
  E.ajustes.so_ativos = sim;
  vistaMapa = null;
  if ($('#so-ativos')) $('#so-ativos').checked = sim; // não existe em carteira só de ativos
  desenharAbas();
  desenharCards();
}

async function redesenharRoteiro() { const y = scrollY; await recarregar(); desenhar(); scrollTo(0, y); }

const falhou = e => { console.error(e); avisar(e?.message || 'Algo deu errado. Tente de novo.'); };

document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-ir],[data-acao],[data-municipio]');
  if (!b || b.disabled) return;
  if (b.dataset.ir) return ir(b.dataset.ir);
  if (b.dataset.municipio != null) {
    lista.municipio = b.dataset.municipio;
    for (const a of document.querySelectorAll('.aba')) a.setAttribute('aria-pressed', a.dataset.municipio === lista.municipio);
    desenharCards();
    return;
  }
  try { await ACOES[b.dataset.acao]?.(b); } catch (e) { falhou(e); }
});

const FORMS = {
  'f-visita': async f => {
    const { cod } = f.dataset, data = f.data.value, hora = f.hora.value;
    if (hora && !data) return avisar('Escolha também a data da visita.');
    const tecnico = f.tecnico.value, tecnico_nome = tecnico ? f.tecnico.selectedOptions[0].text : '';
    await BD.salvarRoteiro([{ ...(E.roteiro.get(cod) || novaVisita(cod)), data, hora, tecnico, tecnico_nome }], eu);
    await recarregar();
    avisar('Roteiro salvo.');
    voltar('#/roteiro');
  },
  'f-admin': async f => { if (E.usuarios.length) return; const u = await lerNovoUsuario(f, 'admin'); if (u) await entrar(u.usuario); },
  'f-login': async f => {
    const u = E.usuarios.find(x => x.usuario === chaveUsuario(f.usuario.value));
    if (await BD.senhaConfere(u, f.senha.value)) await entrar(u.usuario);
    else { f.querySelector('.erro').textContent = 'Usuário ou senha incorretos.'; f.senha.value = ''; f.senha.focus(); }
  },
  'f-usuario': async f => {
    if (!souAdmin()) return;
    const u = await lerNovoUsuario(f, f.perfil.value);
    if (!u) return;
    await recarregar();
    desenhar();
    avisar(`${u.nome} cadastrado. Usuário: ${u.usuario}`);
  },
  'f-editar': async f => {
    const { cod } = f.dataset, { lat, lon, ...campos } = camposEdicao(f);
    if (souAdmin()) {
      const gps = await gpsDigitado(E.registros.get(cod), lat, lon);
      if (!gps) return;
      Object.assign(campos, gps);
    }
    if (!R.mesmoConteudo(E.registros.get(cod), { ...E.registros.get(cod), ...campos })) {
      await BD.salvarEdicoes([{ cod, campos }], eu);
      avisar('Salvo no aparelho.');
    }
    await guardarRascunho(null);
    await recarregar();
    voltar(rotaPai());
  },
};

document.addEventListener('submit', async ev => {
  ev.preventDefault();
  const botao = ev.target.querySelector('.btn.p');
  if (botao.disabled) return;
  botao.disabled = true;
  try { await FORMS[ev.target.id]?.(ev.target); } catch (e) { falhou(e); } finally { botao.disabled = false; }
});

document.addEventListener('input', ev => {
  if (ev.target.id === 'busca-visita') return desenharEscolhas();
  if (ev.target.id === 'busca') { lista.busca = ev.target.value; desenharCards(); return; }
  const f = ev.target.closest('#f-editar');
  if (f) guardarRascunho({ cod: f.dataset.cod, usuario: eu.usuario, campos: camposEdicao(f) }).catch(falhou);
});

const ARQUIVOS = {
  'arq-base': a => importarTroca(a, 'base'),
  'arq-alteracoes': a => souAdmin() && importarTroca(a, 'qualquer'), // aceita também uma base, para recuperar outro aparelho
  'arq-carteira': a => souAdmin() && lerPlanilhaCarteira(a),
  'arq-enderecos': a => souAdmin() && lerPlanilhaEnderecos(a),
};

document.addEventListener('change', async ev => {
  if (ev.target.id === 'so-ativos') return filtrarAtivos(ev.target.checked).catch(falhou);
  if (ev.target.id === 'so-minhas') return BD.salvarAjuste('so_minhas', ev.target.checked).then(redesenharRoteiro).catch(falhou);
  const arquivo = ev.target.files?.[0];
  if (!arquivo || !ARQUIVOS[ev.target.id]) return;
  try { await ARQUIVOS[ev.target.id](arquivo); } catch (e) { falhou(e); }
  ev.target.value = '';
});

addEventListener('beforeinstallprompt', ev => { ev.preventDefault(); convite = ev; if (E && !eu && !$('#f-admin:not([hidden])')) desenhar(); });

/* ---------- Início ---------- */

function prepararOffline() {
  if (!('serviceWorker' in navigator)) return;
  const tinha = !!navigator.serviceWorker.controller;
  let recarregou = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (tinha && !recarregou) { recarregou = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then(reg => {
    const oferecer = () => { if (reg.waiting && navigator.serviceWorker.controller) $('#nova-versao').hidden = false; };
    oferecer();
    reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', oferecer));
  }).catch(e => console.error('Modo off-line não ativado', e));
}

try {
  if (!isSecureContext) throw new Error('Abra o app por um endereço https.');
  await BD.abrir();
  await recarregar();
  desenhar();
} catch (e) {
  console.error(e);
  tela.innerHTML = cabeca('Não foi possível abrir o app') + `<div class="pilha"><p class="msg">${esc(e.message)}</p><p class="msg">Se estiver em aba anônima, abra em uma janela normal.</p></div>`;
}
prepararOffline();
