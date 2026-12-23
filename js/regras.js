// Regras do app: funções puras, sem tela e sem banco de dados.

export const CAMPOS_TEXTO = ['endereco', 'ponto_referencia', 'responsavel_nome', 'responsavel_contato', 'nota'];
const CAMPOS_GPS = ['latitude', 'longitude', 'precisao'];
const LIMITE_TEXTO = 2000;

// Na ordem do briefing; serve de desempate quando dois municípios têm a mesma quantidade.
const MUNICIPIOS = ['Juazeiro', 'Remanso', 'Canudos', 'Curaçá', 'Sobradinho', 'Casa Nova', 'Sento Sé', 'Uauá',
  'Pilão Arcado', 'Pilar (Jaguarari)', 'Campo Alegre de Lourdes'];

export const limpar = s => String(s ?? '').replace(/\s+/g, ' ').trim();
export const normalizar = s => limpar(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

const MUNICIPIO_POR_CHAVE = new Map(MUNICIPIOS.map(m => [normalizar(m), m]));

export function normalizarMunicipio(texto) {
  const chave = normalizar(texto);
  if (!chave) return 'Sem município';
  if (chave.startsWith('PILAR')) return 'Pilar (Jaguarari)';
  return MUNICIPIO_POR_CHAVE.get(chave) ||
    limpar(texto).toLowerCase().replace(/(^|\s)(?!(?:de|da|do|das|dos)\s)(\p{L})/gu, (_, e, l) => e + l.toUpperCase());
}

export function listarMunicipios(carteira) {
  const total = new Map();
  for (const e of carteira) total.set(e.municipio, (total.get(e.municipio) || 0) + 1);
  const ordem = m => { const i = MUNICIPIOS.indexOf(m); return i < 0 ? 99 : i; };
  return [...total].map(([nome, qtd]) => ({ nome, qtd }))
    .sort((a, b) => b.qtd - a.qtd || ordem(a.nome) - ordem(b.nome) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

/* ---------- Roteiro ---------- */

export function dataLonga(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  const t = new Date(a, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Primeiro as visitas com data, por dia e horário (sem horário no fim do dia); depois as sem data, por município. */
export function agruparRoteiro(itens, roteiro) {
  const de = e => roteiro.get(e.cod), hora = e => de(e).hora || '99';
  const dias = [...new Set(itens.map(e => de(e).data).filter(Boolean))].sort();
  const semData = itens.filter(e => !de(e).data);
  return [
    ...dias.map(data => ({ titulo: dataLonga(data), data, itens: itens.filter(e => de(e).data === data).sort((a, b) => hora(a).localeCompare(hora(b))) })),
    ...listarMunicipios(semData).map(m => ({ titulo: dias.length ? `Sem data · ${m.nome}` : m.nome, data: '', itens: semData.filter(e => e.municipio === m.nome) })),
  ];
}

const CAMPOS_VISITA = ['data', 'hora', 'tecnico', 'tecnico_nome', 'visitado', 'removido'];
export const mesmaVisita = (a, b) => CAMPOS_VISITA.every(c => (a[c] || '') === (b[c] || ''));

/** Só o que viaja no arquivo. `removido` também vai, para a visita sair do roteiro dos outros aparelhos. */
export const visitaDeTroca = v => ({ cod: v.cod, ts: v.ts, ...Object.fromEntries(CAMPOS_VISITA.map(c => [c, v[c] || (c === 'visitado' || c === 'removido' ? false : '')])) });

function sanearVisita(v) {
  if (!v || !codValido(v.cod) || !Number.isFinite(v.ts) || v.ts <= 0) return null;
  const data = /^\d{4}-\d{2}-\d{2}$/.test(v.data) ? v.data : '';
  return {
    cod: v.cod, ts: v.ts, data, hora: data && /^\d{2}:\d{2}$/.test(v.hora) ? v.hora : '',
    tecnico: limpar(v.tecnico).slice(0, 60), tecnico_nome: limpar(v.tecnico_nome).slice(0, 60), visitado: v.visitado === true, removido: v.removido === true,
  };
}

/* ---------- Registros ---------- */

export const temGps = r => Number.isFinite(r?.latitude) && Number.isFinite(r?.longitude);
export const temLocalizacao = r => temGps(r) || !!r?.endereco;
export const temResponsavel = r => !!r?.responsavel_nome;

export function linkMapa(ees, registro, agente = '') {
  if (!temLocalizacao(registro)) return '';
  const cidade = ees.municipio === 'Pilar (Jaguarari)' ? 'Pilar, Jaguarari' : ees.municipio;
  const gps = temGps(registro) ? `${registro.latitude},${registro.longitude}` : '';
  const destino = encodeURIComponent(gps || `${registro.endereco}, ${cidade}, BA`);
  if (/Android/i.test(agente)) return `geo:${gps || '0,0'}?q=${destino}`;
  // No iPhone, este endereço abre o app do Google Maps, ou o site se ele não estiver instalado.
  return `https://www.google.com/maps/dir/?api=1&destination=${destino}`;
}

/** Conversa no WhatsApp com o primeiro telefone do campo. Sem DDD não dá para saber o número, então devolve ''. */
export function linkWhatsapp(contato) {
  for (const parte of limpar(contato).split(/[\/;,|]|\s(?:e|ou)\s/i)) {
    const n = parte.replace(/\D/g, '').replace(/^0+/, '').replace(/^55(?=\d{10,11}$)/, '');
    if (/^[1-9]{2}\d{8,9}$/.test(n)) return `https://wa.me/55${n}`;
  }
  return '';
}

// O carimbo sempre avança, mesmo que o relógio do aparelho esteja atrasado.
export const novoTs = (...anteriores) => Math.max(Date.now(), ...anteriores.map(t => (t || 0) + 1));

export function mesmoConteudo(a, b) {
  return CAMPOS_TEXTO.every(c => (a?.[c] || '') === (b?.[c] || '')) &&
    CAMPOS_GPS.every(c => (a?.[c] ?? null) === (b?.[c] ?? null));
}

const codValido = c => typeof c === 'string' && /^[\p{L}\d][\p{L}\d_.-]{0,39}$/u.test(c);
const numero = (v, min, max) => typeof v === 'number' && v >= min && v <= max ? v : null;

function sanearRegistro(cod, r) {
  if (!codValido(cod) || !r || typeof r !== 'object' || !Number.isFinite(r.ts) || r.ts <= 0) return null;
  const s = { cod };
  for (const c of [...CAMPOS_TEXTO, 'atualizado_por', 'atualizado_em']) {
    s[c] = typeof r[c] === 'string' ? r[c].slice(0, LIMITE_TEXTO) : '';
  }
  s.latitude = numero(r.latitude, -90, 90);
  s.longitude = numero(r.longitude, -180, 180);
  if (s.latitude === null || s.longitude === null) s.latitude = s.longitude = null;
  s.precisao = s.latitude === null ? null : numero(r.precisao, 0, 1e7);
  s.ts = r.ts;
  return s;
}

/* ---------- Arquivos de troca ---------- */

export function lerArquivo(texto) {
  let j;
  try { j = JSON.parse(texto.replace(/^\uFEFF/, '')); } catch { throw new Error('Este arquivo não é do app.'); }
  if (!j || !['base', 'alteracoes'].includes(j.tipo) || !j.dados || typeof j.dados !== 'object') {
    throw new Error('Este arquivo não é do app.');
  }
  const registros = Object.entries(j.dados).map(([c, r]) => sanearRegistro(c, r)).filter(Boolean);
  let carteira = null;
  if (j.tipo === 'base' && Array.isArray(j.carteira)) {
    carteira = j.carteira.filter(e => e && codValido(e.cod) && e.nome).map(e => ({
      cod: e.cod, nome: limpar(e.nome), municipio: normalizarMunicipio(e.municipio),
      formalizacao: limpar(e.formalizacao), zona: limpar(e.zona), produto: limpar(e.produto),
      setor: limpar(e.setor), ultima_visita: limpar(e.ultima_visita), situacao: limpar(e.situacao),
    }));
  }
  const usuarios = j.tipo === 'base' && Array.isArray(j.usuarios)
    ? j.usuarios.filter(u => u && u.perfil === 'tecnico' && ['usuario', 'nome', 'sal', 'hash'].every(c => typeof u[c] === 'string' && u[c]))
      .map(({ usuario, nome, sal, hash }) => ({ usuario, nome, perfil: 'tecnico', sal, hash }))
    : [];
  const roteiro = Array.isArray(j.roteiro) ? j.roteiro.map(sanearVisita).filter(Boolean) : [];
  return { tipo: j.tipo, de: limpar(j.de), em: limpar(j.em), registros, roteiro, carteira, carteira_em: Number(j.carteira_em) || 0, usuarios };
}

/**
 * Por COD., vale o registro com `ts` mais recente. Quando isso apagaria uma edição
 * ainda não enviada, o registro vai para `conflitos` e a pessoa decide.
 */
export function planejarMesclagem(locais, pendentes, recebidos, iguais = mesmoConteudo) {
  const p = { aplicar: [], conflitos: [], confirmados: [], antigos: 0 };
  for (const r of recebidos) {
    const local = locais.get(r.cod);
    if (!local || r.ts > local.ts) {
      const naoEnviada = local && pendentes.has(r.cod) && !pendentes.get(r.cod).enviado_em;
      if (naoEnviada && !iguais(local, r)) p.conflitos.push({ local, recebido: r });
      else p.aplicar.push(r);
    } else if (r.ts === local.ts) p.confirmados.push(r.cod);
    else p.antigos++;
  }
  return p;
}

/* ---------- Planilhas ---------- */

const capitalizar = s => s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '';

function dataIso(v) {
  if (typeof v === 'number' && v > 1) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  const t = limpar(v);
  const br = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : '';
}

function acharCabecalho(linhas, ehCod) {
  const i = linhas.findIndex(l => l.some(c => ehCod(normalizar(c))));
  if (i < 0) return null;
  const titulos = Array.from(linhas[i], normalizar);
  return { corpo: linhas.slice(i + 1), coluna: re => titulos.findIndex(t => re.test(t)) };
}

// `situacao` vazia quer dizer ativo.
export const ehAtivo = e => !e.situacao;

function lerSituacao(status) {
  const t = normalizar(status);
  if (!t || /^ATIV/.test(t)) return ''; // a planilha também trata status vazio como ativo
  return /^DESLIGAD/.test(t) ? 'Desligado' : /^SUBSTITUID/.test(t) ? 'Substituído' : capitalizar(limpar(status));
}

/** Aba 00_CADASTRO: é a fonte de todos os empreendimentos (a base geral só copia dela por fórmula). */
export function extrairCadastro(linhas) {
  const cab = acharCabecalho(linhas, t => /^COD\b/.test(t));
  if (!cab) throw new Error('Não encontrei a coluna “COD.” na aba do cadastro.');
  const c = {
    cod: cab.coluna(/^COD\b/), nome: cab.coluna(/^EMPREENDIMENTO/), municipio: cab.coluna(/^MUNICIPIO/),
    formalizacao: cab.coluna(/^FORMALIZACAO/), zona: cab.coluna(/^R\/U$/), produto: cab.coluna(/^PRODUTOS?$/),
    setor: cab.coluna(/^SETOR DE PRODUCAO/), status: cab.coluna(/^STATUS/),
  };
  const faltam = Object.entries({ EMPREENDIMENTO: c.nome, MUNICÍPIO: c.municipio, FORMALIZAÇÃO: c.formalizacao, 'R/U': c.zona,
    PRODUTOS: c.produto, 'SETOR DE PRODUÇÃO': c.setor, 'STATUS ATUAL': c.status }).filter(([, i]) => i < 0).map(([n]) => n);
  if (faltam.length) throw new Error(`Faltam colunas na aba do cadastro: ${faltam.join(', ')}.`);

  const vistos = new Set(), carteira = [], avisos = [];
  for (const l of cab.corpo) {
    const cod = limpar(l[c.cod]).toUpperCase(), nome = limpar(l[c.nome]);
    if (!cod && !nome) continue;
    if (!codValido(cod) || !nome) { avisos.push(`Linha ignorada (sem COD. ou nome): ${nome || cod}`); continue; }
    if (vistos.has(cod)) { avisos.push(`COD. repetido, usei só a primeira linha: ${cod}`); continue; }
    vistos.add(cod);
    const zona = normalizar(l[c.zona]);
    // Há linha com o CNPJ digitado na coluna da formalização, e CNPJ não entra no app.
    const forma = /\d/.test(limpar(l[c.formalizacao])) ? '' : capitalizar(limpar(l[c.formalizacao]));
    carteira.push({
      cod, nome, municipio: normalizarMunicipio(l[c.municipio]),
      formalizacao: forma === 'Mei' ? 'MEI' : forma,
      zona: zona === 'R' ? 'Rural' : zona === 'U' ? 'Urbano' : capitalizar(limpar(l[c.zona])),
      produto: capitalizar(limpar(l[c.produto])), setor: capitalizar(limpar(l[c.setor])), ultima_visita: '',
      situacao: lerSituacao(l[c.status]),
    });
  }
  if (!carteira.length) throw new Error('A aba do cadastro está vazia.');
  return { carteira, avisos };
}

/** Data da última visita por COD. Só existe na aba da carteira do trimestre. */
export function extrairVisitas(linhas) {
  const cab = acharCabecalho(linhas, t => /^COD\b/.test(t));
  const cod = cab?.coluna(/^COD\b/), visita = cab?.coluna(/^DATA VIS(I)?TA TECNICA/) ?? -1;
  return new Map(visita < 0 ? [] : cab.corpo.map(l => [limpar(l[cod]).toUpperCase(), dataIso(l[visita])]).filter(([c, d]) => c && d));
}

/** A carteira muda a cada trimestre: quem sai do rodízio mantém a última visita que o app já conhecia. */
export function completarVisitas(nova, visitas, atual) {
  const antes = new Map(atual.map(e => [e.cod, e.ultima_visita || '']));
  return nova.map(e => ({ ...e, ultima_visita: [visitas.get(e.cod) || '', antes.get(e.cod) || ''].sort().pop() }));
}

export function compararCarteiras(atual, nova) {
  const antes = new Map(atual.map(e => [e.cod, e])), depois = new Set(nova.map(e => e.cod));
  const mantidos = nova.filter(e => antes.has(e.cod));
  return {
    novos: nova.filter(e => !antes.has(e.cod)), sairam: atual.filter(e => !depois.has(e.cod)), mantidos: mantidos.length,
    situacao: mantidos.filter(e => (antes.get(e.cod).situacao || '') !== e.situacao),
    renomeados: mantidos.filter(e => antes.get(e.cod).nome !== e.nome),
  };
}


const coordenada = v => typeof v === 'number' ? v : /\d/.test(limpar(v)) ? Number(limpar(v).replace(',', '.')) : NaN;

/**
 * Latitude e longitude digitadas. Aceita vírgula ou ponto, e o par inteiro colado no
 * primeiro campo, como o Google Maps copia. Devolve null quando os dois estão vazios.
 */
export function lerCoordenadas(lat, lon) {
  const arrumar = t => limpar(t).replace(/[−–]/g, '-').replace(/°/g, '');
  let a = arrumar(lat), b = arrumar(lon);
  const par = a.match(/^\(?(-?\d+(?:[.,]\d+)?)\s*(?:[·;]|,\s|,(?=-)|\s)\s*(-?\d+(?:[.,]\d+)?)\)?$/);
  if (par) [, a, b] = par;
  if (!a && !b) return null;
  if (!a || !b) throw new Error('Preencha a latitude e a longitude.');
  const [latitude, longitude] = [a, b].map(t => /^-?\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : NaN);
  if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) throw new Error('Latitude ou longitude inválida. Exemplo: -9,41234 e -40,50321.');
  return { latitude: +latitude.toFixed(6), longitude: +longitude.toFixed(6) };
}

// Retângulo folgado em volta da Bahia: pega sinal de menos esquecido e campos trocados.
export const pertoDaBahia = p => p.latitude > -18.5 && p.latitude < -8 && p.longitude > -47 && p.longitude < -37;

/** Endereços que a equipe já tem. Só preenche campo vazio: nunca troca o que foi cadastrado no app. */
export function planejarEnderecos(linhas, carteira, registros) {
  const cab = acharCabecalho(linhas, t => /^COD(IGO)?\b/.test(t));
  if (!cab) return null;
  const c = {
    cod: cab.coluna(/^COD(IGO)?\b/), endereco: cab.coluna(/^(ENDERECO|COMUNIDADE|LOCALIDADE)/), ponto_referencia: cab.coluna(/REFERENCIA/),
    responsavel_nome: cab.coluna(/^(NOME DO )?RESPONSAVEL/), responsavel_contato: cab.coluna(/^(TELEFONE|CONTATO|WHATSAPP|CELULAR)/),
    latitude: cab.coluna(/^LAT/), longitude: cab.coluna(/^LONG?/),
  };
  if (c.endereco < 0 && c.latitude < 0) return null;
  const conhecidos = new Set(carteira.map(e => e.cod)), vistos = new Set();
  const r = { mudancas: [], semNovidade: 0, desconhecidos: [] };
  for (const l of cab.corpo) {
    const cod = limpar(l[c.cod]).toUpperCase();
    if (!cod || vistos.has(cod)) continue;
    vistos.add(cod);
    if (!conhecidos.has(cod)) { r.desconhecidos.push(cod); continue; }
    const atual = registros.get(cod), campos = {};
    for (const k of ['endereco', 'ponto_referencia', 'responsavel_nome', 'responsavel_contato']) {
      const v = c[k] < 0 ? '' : limpar(l[c[k]]).slice(0, LIMITE_TEXTO);
      if (v && !atual?.[k]) campos[k] = v;
    }
    if (c.latitude >= 0 && c.longitude >= 0 && !temGps(atual)) {
      const lat = coordenada(l[c.latitude]), lon = coordenada(l[c.longitude]);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) Object.assign(campos, { latitude: lat, longitude: lon, precisao: null });
    }
    if (Object.keys(campos).length) r.mudancas.push({ cod, campos }); else r.semNovidade++;
  }
  return r;
}

export function gerarCsv(carteira, registros) {
  const colunas = ['COD.', 'EMPREENDIMENTO', 'MUNICÍPIO', 'SITUAÇÃO', 'ENDEREÇO', 'PONTO DE REFERÊNCIA', 'RESPONSÁVEL', 'TELEFONE',
    'LATITUDE', 'LONGITUDE', 'PRECISÃO (M)', 'NOTAS DA VISITA', 'ATUALIZADO EM', 'ATUALIZADO POR'];
  const celula = v => {
    let t = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? '');
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(t)) t = `'${t}`; // evita que o Excel execute como fórmula
    return `"${t.replace(/"/g, '""')}"`;
  };
  const linhas = carteira.map(e => {
    const r = registros.get(e.cod) || {};
    return [e.cod, e.nome, e.municipio, e.situacao || 'Ativo', r.endereco, r.ponto_referencia, r.responsavel_nome, r.responsavel_contato,
      r.latitude, r.longitude, r.precisao, r.nota, dataBr(r.atualizado_em), r.atualizado_por];
  });
  return '\uFEFF' + [colunas, ...linhas].map(l => l.map(celula).join(';')).join('\r\n');
}

/* ---------- Consulta ---------- */

export function filtrar(carteira, municipio, busca) {
  const termos = normalizar(busca).split(' ').filter(Boolean);
  return carteira.filter(e => {
    if (municipio && e.municipio !== municipio) return false;
    const alvo = normalizar(`${e.nome} ${e.produto}`);
    return termos.every(t => alvo.includes(t));
  });
}

export function preenchimento(carteira, registros) {
  const conta = f => carteira.filter(e => f(registros.get(e.cod))).length;
  const pct = n => carteira.length ? Math.round(n * 100 / carteira.length) : 0;
  const local = conta(temLocalizacao), resp = conta(temResponsavel);
  return { total: carteira.length, local, localPct: pct(local), resp, respPct: pct(resp) };
}

export function dataBr(iso) {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.split('-').reverse().join('/');
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('pt-BR');
}
