// Leitor mínimo de .xlsx (e .csv), sem bibliotecas, para funcionar sem internet.

const texto = bytes => new TextDecoder().decode(bytes);

async function abrirZip(buffer) {
  const v = new DataView(buffer), bytes = new Uint8Array(buffer);
  let fim = buffer.byteLength - 22;
  while (fim >= 0 && v.getUint32(fim, true) !== 0x06054b50) fim--;
  if (fim < 0) throw new Error('Arquivo não é uma planilha .xlsx.');
  const partes = new Map();
  let p = v.getUint32(fim + 16, true);
  for (let n = v.getUint16(fim + 10, true); n > 0; n--) {
    const nome = v.getUint16(p + 28, true);
    partes.set(texto(bytes.subarray(p + 46, p + 46 + nome)), {
      metodo: v.getUint16(p + 10, true), tamanho: v.getUint32(p + 20, true), inicio: v.getUint32(p + 42, true),
    });
    p += 46 + nome + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async caminho => {
    const e = partes.get(caminho);
    if (!e) return null;
    const i = e.inicio + 30 + v.getUint16(e.inicio + 26, true) + v.getUint16(e.inicio + 28, true);
    const dados = bytes.subarray(i, i + e.tamanho);
    const xml = e.metodo === 0 ? texto(dados)
      : await new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    return new DOMParser().parseFromString(xml, 'application/xml');
  };
}

const tags = (no, nome) => [...no.getElementsByTagNameNS('*', nome)];
// Ignora <rPh> (guia fonética), que não faz parte do texto visível.
const textoRico = no => tags(no, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');

function indiceColuna(ref) {
  let n = 0;
  for (const l of ref.replace(/\d+/g, '')) n = n * 26 + l.charCodeAt(0) - 64;
  return n - 1;
}

/** Devolve { abas: [nomes], ler(nome) → linhas (listas de células) }. */
export async function abrirPlanilha(arquivo) {
  if (/\.csv$/i.test(arquivo.name)) {
    const linhas = lerCsv(await lerTexto(arquivo));
    return { abas: ['csv'], ler: async () => linhas };
  }
  if (typeof DecompressionStream === 'undefined') throw new Error('Atualize o navegador deste aparelho para ler planilhas.');
  const parte = await abrirZip(await arquivo.arrayBuffer());
  const livro = await parte('xl/workbook.xml'), rels = await parte('xl/_rels/workbook.xml.rels');
  if (!livro || !rels) throw new Error('Arquivo não é uma planilha .xlsx.');
  const alvo = new Map(tags(rels, 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const abas = new Map(tags(livro, 'sheet').map(s => {
    const id = [...s.attributes].find(a => a.localName === 'id').value;
    const t = alvo.get(id);
    return [s.getAttribute('name'), t.startsWith('/') ? t.slice(1) : `xl/${t}`];
  }));
  const compartilhado = await parte('xl/sharedStrings.xml');
  const textos = compartilhado ? tags(compartilhado, 'si').map(textoRico) : [];

  const ler = async nome => {
    const folha = await parte(abas.get(nome));
    return tags(folha, 'row').map(linha => {
      const l = [];
      for (const c of tags(linha, 'c')) {
        const tipo = c.getAttribute('t'), v = tags(c, 'v')[0]?.textContent ?? '';
        const i = c.hasAttribute('r') ? indiceColuna(c.getAttribute('r')) : l.length;
        l[i] = tipo === 's' ? textos[Number(v)] ?? '' : tipo === 'inlineStr' ? textoRico(c)
          : tipo === 'e' ? '' : tipo === 'str' || v === '' ? v : Number(v);
      }
      return Array.from(l, x => x ?? '');
    });
  };
  return { abas: [...abas.keys()], ler };
}

async function lerTexto(arquivo) {
  const b = await arquivo.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

function lerCsv(t) {
  const sep = (t.match(/;/g) || []).length >= (t.match(/,/g) || []).length ? ';' : ',';
  const linhas = [];
  let l = [], c = '', aspas = false;
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (aspas) {
      if (x !== '"') c += x;
      else if (t[i + 1] === '"') { c += '"'; i++; } else aspas = false;
    } else if (x === '"') aspas = true;
    else if (x === sep) { l.push(c); c = ''; }
    else if (x === '\n') { l.push(c.replace(/\r$/, '')); linhas.push(l); l = []; c = ''; }
    else c += x;
  }
  if (c || l.length) { l.push(c); linhas.push(l); }
  return linhas;
}
