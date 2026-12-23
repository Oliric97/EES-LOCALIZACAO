// Camada de dados. Hoje grava só no aparelho (IndexedDB). Se a coordenação optar por um
// servidor, a sincronização entra aqui, sem mexer nas telas.
import { novoTs } from './regras.js';

const NOME = 'cesol-ssf-localizacao', VERSAO = 1;
const LOJAS = { carteira: 'cod', registros: 'cod', pendentes: 'cod', roteiro: 'cod', usuarios: 'usuario', ajustes: 'chave' };
let banco;

const pedido = r => new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });

export async function abrir() {
  const r = indexedDB.open(NOME, VERSAO);
  r.onupgradeneeded = () => {
    for (const [loja, keyPath] of Object.entries(LOJAS)) r.result.createObjectStore(loja, { keyPath });
  };
  banco = await pedido(r);
  banco.onversionchange = () => banco.close();
  navigator.storage?.persist?.().catch(() => {}); // pede ao aparelho para não apagar os dados sozinho
}

// Tudo o que é gravado dentro de `fazer` vale junto ou não vale.
function transacao(lojas, fazer) {
  return new Promise((ok, erro) => {
    const t = banco.transaction(lojas, 'readwrite');
    let saida;
    t.oncomplete = () => ok(saida);
    t.onerror = t.onabort = () => erro(t.error || new Error('Não foi possível salvar.'));
    Promise.resolve(fazer(n => t.objectStore(n))).then(v => { saida = v; }, e => { erro(e); try { t.abort(); } catch { /* já encerrada */ } });
  });
}

export async function carregar() {
  const t = banco.transaction(Object.keys(LOJAS));
  const [carteira, registros, pendentes, roteiro, usuarios, ajustes] =
    await Promise.all(Object.keys(LOJAS).map(l => pedido(t.objectStore(l).getAll())));
  const mapa = lista => new Map(lista.map(x => [x.cod, x]));
  return {
    carteira, registros: mapa(registros), pendentes: mapa(pendentes), usuarios,
    roteiro: mapa(roteiro.filter(v => !v.removido)), visitas: mapa(roteiro), // visitas inclui as removidas, que precisam ser avisadas aos outros
    ajustes: Object.fromEntries(ajustes.map(a => [a.chave, a.valor])),
  };
}

export const salvarAjuste = (chave, valor) => transacao(['ajustes'], l => { l('ajustes').put({ chave, valor }); });

/** Edições feitas neste aparelho: [{cod, campos}]. Cada uma fica pendente de envio. */
export function salvarEdicoes(edicoes, usuario) {
  return transacao(['registros', 'pendentes'], async l => {
    for (const { cod, campos } of edicoes) {
      const atual = await pedido(l('registros').get(cod));
      const ts = novoTs(atual?.ts);
      l('registros').put({ ...atual, cod, ...campos, atualizado_em: new Date().toISOString(), atualizado_por: usuario.nome, ts });
      l('pendentes').put({ cod, usuario: usuario.usuario, enviado_em: null });
    }
  });
}

/** Só marca como enviado o que não mudou desde que o arquivo foi gerado. */
export function marcarEnviados(registros, visitas) {
  return transacao(['registros', 'pendentes', 'roteiro'], async l => {
    for (const { cod, ts } of visitas) {
      const v = await pedido(l('roteiro').get(cod));
      if (v?.usuario && v.ts === ts) l('roteiro').put({ ...v, enviado_em: Date.now() });
    }
    for (const { cod, ts } of registros) {
      const [r, p] = await Promise.all([pedido(l('registros').get(cod)), pedido(l('pendentes').get(cod))]);
      if (p && r?.ts === ts) l('pendentes').put({ ...p, enviado_em: Date.now() });
    }
  });
}

/**
 * Grava de uma vez o resultado de uma importação.
 * manter: conflitos em que a pessoa preferiu a edição dela; o carimbo é renovado para
 * que essa escolha também valha quando chegar à coordenação.
 */
export function aplicarImportacao({ aplicar, confirmados = [], manter = [], visitas = [], manterVisitas = [], carteira, carteira_em, usuarios, trocarTecnicos }) {
  return transacao(Object.keys(LOJAS), async l => {
    for (const r of aplicar) { l('registros').put(r); l('pendentes').delete(r.cod); }
    for (const cod of confirmados) l('pendentes').delete(cod);
    for (const { local, recebido } of manter) l('registros').put({ ...local, ts: novoTs(local.ts, recebido.ts) });
    for (const v of visitas) l('roteiro').put(v);
    for (const { local, recebido } of manterVisitas) l('roteiro').put({ ...local, ts: novoTs(local.ts, recebido.ts), enviado_em: null });
    if (carteira) gravarCarteira(l, carteira, carteira_em);
    if (usuarios?.length) {
      const atuais = await pedido(l('usuarios').getAll());
      if (trocarTecnicos) for (const u of atuais) if (u.perfil === 'tecnico') l('usuarios').delete(u.usuario);
      const existe = new Set(atuais.filter(u => u.perfil === 'admin' || !trocarTecnicos).map(u => u.usuario));
      for (const u of usuarios) if (!existe.has(u.usuario)) l('usuarios').put(u);
    }
  });
}

function gravarCarteira(l, carteira, em) {
  l('carteira').clear();
  for (const e of carteira) l('carteira').put(e);
  l('ajustes').put({ chave: 'carteira_em', valor: em });
}

// Troca só a lista. Endereços, GPS, responsáveis e notas ficam em "registros" e não são tocados.
export const trocarCarteira = (carteira, em) => transacao(['carteira', 'ajustes'], l => gravarCarteira(l, carteira, em));

/**
 * visita: { cod, visitado, data: 'aaaa-mm-dd' ou '', hora: 'hh:mm' ou '', tecnico, tecnico_nome, removido }.
 * `usuario` e `enviado_em` marcam o que foi mudado neste aparelho e ainda não voltou da coordenação.
 */
export const salvarRoteiro = (visitas, usuario) => transacao(['roteiro'], async l => {
  for (const v of visitas) {
    const atual = await pedido(l('roteiro').get(v.cod));
    l('roteiro').put({ ...v, ts: novoTs(atual?.ts), usuario: usuario.usuario, enviado_em: null });
  }
});
export const tirarDoRoteiro = (cods, usuario) => salvarRoteiro(cods.map(cod => ({ cod, removido: true })), usuario);

/* ---------- Usuários (proteção contra uso casual; não substitui um servidor) ---------- */

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

async function resumo(senha, sal) {
  const cod = new TextEncoder();
  const chave = await crypto.subtle.importKey('raw', cod.encode(senha), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: cod.encode(sal), iterations: 150000 }, chave, 256));
}

export async function salvarUsuario({ usuario, nome, perfil, senha }) {
  const sal = hex(crypto.getRandomValues(new Uint8Array(16)));
  const u = { usuario, nome, perfil, sal, hash: await resumo(senha, sal) };
  await transacao(['usuarios'], l => { l('usuarios').put(u); });
}

export const removerUsuario = usuario => transacao(['usuarios'], l => { l('usuarios').delete(usuario); });
export const senhaConfere = async (u, senha) => !!u && u.hash === await resumo(senha, u.sal);
