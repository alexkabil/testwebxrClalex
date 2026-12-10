// Analyseur XML BORNÉ, écrit pour l'import XMI (tools/xmi-lib.mjs). L'XMI est la seule porte d'entrée de fichiers XML de l'application :
// on n'utilise donc pas de bibliothèque générique (dont les options de sécurité sont à régler) mais un analyseur minimal dont la sûreté est
// démontrable en le lisant.
//
// CE QU'IL NE FAIT JAMAIS
//   - lire un fichier ou une URL : aucune entité externe, aucun `href` n'est suivi (le module n'importe même pas `node:fs`) ;
//   - interpréter une DTD : tout `<!DOCTYPE` ou `<!ENTITY` est REFUSÉ (donc ni XXE, ni « billion laughs », ni entités paramètres) ;
//   - développer une entité définie par le document : seules les 5 entités prédéfinies (&lt; &gt; &amp; &quot; &apos;) et les
//     références numériques (&#233; &#xE9;) existent, et elles produisent un seul caractère (aucune récursion possible) ;
//   - récurser : l'analyse est ITÉRATIVE (pile explicite), une imbrication de 100 000 niveaux ne fait pas déborder la pile d'appels ;
//   - utiliser une expression régulière à retour arrière sur le document (balayage par index : coût linéaire).
//
// CE QU'IL BORNE (LIMITS ; chaque dépassement est une erreur XmlError avec ligne et colonne)
//   taille du document, profondeur, nombre d'éléments, d'attributs par élément, de déclarations de préfixes, longueur d'un nom, d'une
//   valeur d'attribut, d'un texte ; caractères interdits par XML 1.0 ; encodage (UTF-8, UTF-16 avec BOM, ISO-8859-1 déclaré).
//
// Noms et attributs sont rangés dans des Map (jamais dans des objets simples) : un élément nommé `__proto__` ne pollue rien.
//
// Résultat : arbre d'éléments { name (local), prefix, qname, ns, attrs: Map, children[], text, pos }. Les attributs des espaces de noms XMI
// (et xsi:type) sont ramenés à la forme canonique `xmi:<nom>` quel que soit le préfixe choisi par l'outil (xmi, XMI, x…).

export const LIMITS = Object.freeze({
  maxBytes: 8 * 1024 * 1024,   // taille du document (octets ; caractères si on passe un texte)
  maxDepth: 100,               // imbrication d'éléments (un XMI réel : 15 à 25)
  maxElements: 200000,
  maxAttrs: 100,               // par élément
  maxNsDecls: 1000,            // déclarations xmlns au total
  maxName: 200,                // longueur d'un nom d'élément, d'attribut ou de préfixe
  maxAttrValue: 20000,
  maxText: 200000,             // texte cumulé d'un élément (corps d'une expression, d'un commentaire UML…)
});

export const XMI_NS = /^http:\/\/(schema\.omg\.org\/spec\/XMI\/|www\.omg\.org\/spec\/XMI\/|www\.omg\.org\/XMI)/i;
const XSI_NS = 'http://www.w3.org/2001/XMLSchema-instance';

/** Erreur d'analyse : jamais une exception « technique » (TypeError, RangeError…) pour un document hostile. */
export class XmlError extends Error {
  constructor(code, msg, line = 0, col = 0, offset = 0) {
    super(line ? `${msg} (ligne ${line}, colonne ${col})` : msg);
    this.name = 'XmlError';
    this.code = code;       // 'size' | 'encoding' | 'dtd' | 'entity' | 'depth' | 'limit' | 'syntax' | 'chars'
    this.reason = msg;
    this.line = line;
    this.col = col;
    this.offset = offset;
  }
}

/* ------------------------------------------------------------------ décodage */
function swap16(bytes) { const out = new Uint8Array(bytes.length & ~1); for (let i = 0; i < out.length; i += 2) { out[i] = bytes[i + 1]; out[i + 1] = bytes[i]; } return out; }

const decl = /^<\?xml[^>]{0,300}?encoding\s*=\s*["']([A-Za-z][A-Za-z0-9._-]{0,40})["']/;

/**
 * Octets → texte. UTF-8 (avec ou sans BOM), UTF-16 (BOM ou `<` en tête), ISO-8859-1 si le prologue le DÉCLARE ; tout le reste est refusé,
 * ainsi qu'un UTF-8 invalide (jamais de remplacement silencieux par U+FFFD).
 */
export function decodeXmlBytes(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const fail = (msg) => { throw new XmlError('encoding', msg); };
  const strict = (enc, bytes) => {
    try { return new TextDecoder(enc, { fatal: true, ignoreBOM: false }).decode(bytes); } catch { return fail(`encodage invalide : le document n’est pas de l’${enc.toUpperCase()} valide`); }
  };
  if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return strict('utf-16le', u8.subarray(2));
  if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return strict('utf-16le', swap16(u8.subarray(2)));
  if (u8.length >= 4 && u8[0] === 0x3C && u8[1] === 0 && u8[2] === 0x3F && u8[3] === 0) return strict('utf-16le', u8);
  if (u8.length >= 4 && u8[0] === 0 && u8[1] === 0x3C && u8[2] === 0 && u8[3] === 0x3F) return strict('utf-16le', swap16(u8));
  if (u8.length >= 4 && ((u8[0] === 0 && u8[1] === 0) || (u8[2] === 0 && u8[3] === 0 && u8[0] !== 0))) fail('encodage non pris en charge (UTF-32 ?)');
  const start = u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF ? 3 : 0;
  const head = Buffer.from(u8.subarray(start, start + 400)).toString('latin1');
  const enc = (decl.exec(head)?.[1] ?? '').toLowerCase();
  if (!enc || ['utf-8', 'utf8', 'us-ascii', 'ascii'].includes(enc)) return strict('utf-8', u8.subarray(start));
  if (['iso-8859-1', 'iso8859-1', 'latin1', 'latin-1', 'windows-1252', 'cp1252'].includes(enc)) return Buffer.from(u8.subarray(start)).toString('latin1');
  if (['utf-16', 'utf-16le', 'utf-16be'].includes(enc)) return fail(`encodage « ${enc} » déclaré mais le document n’est pas en UTF-16 (BOM absent)`);
  return fail(`encodage « ${enc} » non pris en charge (UTF-8, UTF-16 avec BOM ou ISO-8859-1 seulement)`);
}

/* -------------------------------------------------------------------- outils */
const isWs = (c) => c === 0x20 || c === 0x09 || c === 0x0A || c === 0x0D;
const isNameStart = (c) => (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || c === 0x5F || c === 0x3A || c >= 0xC0;
const isNameChar = (c) => isNameStart(c) || (c >= 0x30 && c <= 0x39) || c === 0x2D || c === 0x2E || c === 0xB7;
const validCodePoint = (n) => n === 0x9 || n === 0xA || n === 0xD || (n >= 0x20 && n <= 0xD7FF) || (n >= 0xE000 && n <= 0xFFFD) || (n >= 0x10000 && n <= 0x10FFFF);
const PREDEFINED = new Map([['lt', '<'], ['gt', '>'], ['amp', '&'], ['quot', '"'], ['apos', '\'']]);

/**
 * Analyse un document XML.
 * @param {string|Uint8Array|Buffer} input  texte ou octets (les octets passent par decodeXmlBytes)
 * @param {Partial<typeof LIMITS>} [limits]
 * @returns {{root:object, elements:number, bytes:number, locate:(offset:number)=>{line:number,col:number}}}
 * @throws {XmlError} (et seulement elle)
 */
export function parseXml(input, limits = {}) {
  const L = { ...LIMITS, ...limits };
  if (typeof input !== 'string' && !(input instanceof Uint8Array)) throw new XmlError('syntax', 'entrée invalide : texte ou octets attendus');
  if (input.length > L.maxBytes) throw new XmlError('size', `document trop gros (${input.length} > ${L.maxBytes} octets)`);
  let s = typeof input === 'string' ? input : decodeXmlBytes(input);
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  const n = s.length;

  const locate = (off) => {
    let line = 1, last = -1;
    for (let i = s.indexOf('\n'); i !== -1 && i < off; i = s.indexOf('\n', i + 1)) { line++; last = i; }
    return { line, col: off - last };
  };
  const fail = (code, msg, off) => { const p = locate(Math.min(off, n)); throw new XmlError(code, msg, p.line, p.col, off); };

  // caractères interdits par XML 1.0 (un seul balayage linéaire) ; NUL en particulier
  const bad = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.exec(s);
  if (bad) fail('chars', `caractère interdit en XML (U+${bad[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')})`, bad.index);

  /** Références de caractères et 5 entités prédéfinies ; toute autre entité est une erreur (aucune DTD). */
  const decode = (str, base) => {
    if (str.indexOf('&') === -1) return str;
    let out = '', i = 0;
    for (;;) {
      const a = str.indexOf('&', i);
      if (a === -1) { out += str.slice(i); break; }
      out += str.slice(i, a);
      const semi = str.indexOf(';', a + 1);
      if (semi === -1 || semi - a > 12) fail('entity', 'référence d’entité mal formée (« & » doit s’écrire &amp;)', base + a);
      const ref = str.slice(a + 1, semi);
      if (PREDEFINED.has(ref)) out += PREDEFINED.get(ref);
      else if (ref.charCodeAt(0) === 0x23) {
        const hex = ref.charCodeAt(1) === 0x78;
        const digits = ref.slice(hex ? 2 : 1);
        if (!(hex ? /^[0-9A-Fa-f]{1,6}$/ : /^[0-9]{1,7}$/).test(digits)) fail('entity', `référence numérique invalide « &${ref}; »`, base + a);
        const cp = parseInt(digits, hex ? 16 : 10);
        if (!validCodePoint(cp)) fail('entity', `référence numérique « &${ref}; » : caractère interdit en XML`, base + a);
        out += String.fromCodePoint(cp);
      } else fail('entity', `entité « &${ref.slice(0, 20)}; » non définie : seules les 5 entités prédéfinies et les références numériques sont acceptées (aucune DTD)`, base + a);
      i = semi + 1;
    }
    return out;
  };

  const readName = (i, what) => {
    let j = i;
    if (j >= n || !isNameStart(s.charCodeAt(j))) fail('syntax', `${what} attendu`, i);
    while (j < n && isNameChar(s.charCodeAt(j))) { j++; if (j - i > L.maxName) fail('limit', `nom trop long (> ${L.maxName} caractères)`, i); }
    return j;
  };

  let pos = 0, elements = 0, nsDecls = 0;
  let root = null, rootClosed = false;
  const stack = [];                  // éléments ouverts
  const nsStack = [];                // carte préfixe → URI de chaque élément ouvert (partagée si l'élément ne déclare rien)
  const baseNs = new Map([['xml', 'http://www.w3.org/XML/1998/namespace']]);

  // prologue : déclaration XML éventuelle
  if (s.startsWith('<?xml') && /\s/.test(s[5] ?? '')) {
    const end = s.indexOf('?>');
    if (end === -1) fail('syntax', 'déclaration XML non terminée', 0);
    pos = end + 2;
  }

  while (pos < n) {
    if (s.charCodeAt(pos) !== 0x3C) {                       // ---- texte
      let end = s.indexOf('<', pos); if (end === -1) end = n;
      const raw = s.slice(pos, end);
      if (stack.length === 0) {
        for (let k = 0; k < raw.length; k++) if (!isWs(raw.charCodeAt(k))) fail('syntax', 'texte en dehors de l’élément racine', pos + k);
      } else if (raw.length) {
        const top = stack[stack.length - 1];
        if (top.text.length + raw.length > L.maxText) fail('limit', `texte trop long dans <${top.qname}> (> ${L.maxText} caractères)`, pos);
        top.text += decode(raw, pos);
      }
      pos = end;
      continue;
    }
    if (s.startsWith('<!--', pos)) {                         // ---- commentaire
      const end = s.indexOf('-->', pos + 4);
      if (end === -1) fail('syntax', 'commentaire non terminé', pos);
      pos = end + 3;
      continue;
    }
    if (s.startsWith('<![CDATA[', pos)) {                    // ---- CDATA
      if (!stack.length) fail('syntax', 'CDATA en dehors de l’élément racine', pos);
      const end = s.indexOf(']]>', pos + 9);
      if (end === -1) fail('syntax', 'section CDATA non terminée', pos);
      const top = stack[stack.length - 1];
      if (top.text.length + (end - pos - 9) > L.maxText) fail('limit', `texte trop long dans <${top.qname}>`, pos);
      top.text += s.slice(pos + 9, end);
      pos = end + 3;
      continue;
    }
    if (s.startsWith('<?', pos)) {                           // ---- instruction de traitement (ignorée)
      const end = s.indexOf('?>', pos + 2);
      if (end === -1) fail('syntax', 'instruction de traitement non terminée', pos);
      pos = end + 2;
      continue;
    }
    if (s.startsWith('<!', pos)) {                           // ---- DOCTYPE, ENTITY, ELEMENT… : REFUSÉS
      const kw = /^<!\s*([A-Za-z]+)/.exec(s.slice(pos, pos + 40))?.[1] ?? '';
      fail('dtd', `déclaration « <!${kw.toUpperCase()} » refusée : les DTD et les entités sont interdites (sécurité : pas d’entité externe, pas d’entité définie par le document)`, pos);
    }
    if (s.charCodeAt(pos + 1) === 0x2F) {                    // ---- balise fermante
      let j = readName(pos + 2, 'nom de balise');
      const qname = s.slice(pos + 2, j);
      while (j < n && isWs(s.charCodeAt(j))) j++;
      if (s.charCodeAt(j) !== 0x3E) fail('syntax', 'balise fermante mal formée', pos);
      const top = stack.pop();
      if (!top) fail('syntax', `balise fermante </${qname}> sans balise ouvrante`, pos);
      nsStack.pop();
      if (top.qname !== qname) fail('syntax', `balise fermante </${qname}> pour <${top.qname}> (ligne ${locate(top.pos).line})`, pos);
      if (!stack.length) rootClosed = true;
      pos = j + 1;
      continue;
    }

    // ---- balise ouvrante
    if (rootClosed) fail('syntax', 'plusieurs éléments racine', pos);
    if (stack.length >= L.maxDepth) fail('depth', `imbrication trop profonde (> ${L.maxDepth} niveaux)`, pos);
    if (++elements > L.maxElements) fail('limit', `trop d’éléments (> ${L.maxElements})`, pos);
    let j = readName(pos + 1, 'nom d’élément');
    const qname = s.slice(pos + 1, j);
    const raw = [];                                          // attributs bruts [qname, valeur, offset]
    const seen = new Set();
    let selfClose = false;
    for (;;) {
      const before = j;
      while (j < n && isWs(s.charCodeAt(j))) j++;
      const c = s.charCodeAt(j);
      if (c === 0x3E) { j++; break; }
      if (c === 0x2F && s.charCodeAt(j + 1) === 0x3E) { selfClose = true; j += 2; break; }
      if (j >= n) fail('syntax', `balise <${qname}> non terminée`, pos);
      if (j === before) fail('syntax', 'espace attendu entre les attributs', j);
      if (raw.length >= L.maxAttrs) fail('limit', `trop d’attributs sur <${qname}> (> ${L.maxAttrs})`, j);
      const ae = readName(j, 'nom d’attribut');
      const aname = s.slice(j, ae);
      if (seen.has(aname)) fail('syntax', `attribut « ${aname} » en double`, j);
      seen.add(aname);
      let k = ae;
      while (k < n && isWs(s.charCodeAt(k))) k++;
      if (s.charCodeAt(k) !== 0x3D) fail('syntax', `« = » attendu après l’attribut « ${aname} »`, k);
      k++;
      while (k < n && isWs(s.charCodeAt(k))) k++;
      const q = s.charCodeAt(k);
      if (q !== 0x22 && q !== 0x27) fail('syntax', `valeur de « ${aname} » : guillemets attendus`, k);
      const close = s.indexOf(q === 0x22 ? '"' : '\'', k + 1);
      if (close === -1) fail('syntax', `valeur de « ${aname} » non terminée`, k);
      if (close - k - 1 > L.maxAttrValue) fail('limit', `valeur de « ${aname} » trop longue (> ${L.maxAttrValue} caractères)`, k);
      const lt = s.indexOf('<', k + 1);
      if (lt !== -1 && lt < close) fail('syntax', `« < » interdit dans la valeur de « ${aname} »`, lt);
      raw.push([aname, decode(s.slice(k + 1, close).replace(/[\t\n\r]/g, ' '), k + 1), j]);
      j = close + 1;
    }

    // espaces de noms de cet élément
    let ns = nsStack.length ? nsStack[nsStack.length - 1] : baseNs;
    if (raw.some(([a]) => a === 'xmlns' || a.startsWith('xmlns:'))) {
      ns = new Map(ns);
      for (const [a, v, off] of raw) {
        if (a !== 'xmlns' && !a.startsWith('xmlns:')) continue;
        if (++nsDecls > L.maxNsDecls) fail('limit', `trop de déclarations d’espaces de noms (> ${L.maxNsDecls})`, off);
        if (v.length > 500) fail('limit', 'URI d’espace de noms trop longue', off);
        ns.set(a === 'xmlns' ? '' : a.slice(6), v);
      }
    }
    const colon = qname.indexOf(':');
    const prefix = colon > 0 ? qname.slice(0, colon) : '';
    const el = {
      name: colon > 0 ? qname.slice(colon + 1) : qname, prefix, qname, ns: ns.get(prefix) ?? null,
      attrs: new Map(), children: [], text: '', pos,
    };
    for (const [a, v] of raw) {
      if (a === 'xmlns' || a.startsWith('xmlns:')) continue;
      const c = a.indexOf(':');
      if (c > 0) {
        const p = a.slice(0, c), local = a.slice(c + 1);
        const uri = ns.get(p) ?? (p === 'xmi' ? 'http://www.omg.org/spec/XMI/20131001' : null);   // `xmi:` sans xmlns : usage répandu, accepté
        if (uri && (XMI_NS.test(uri) || (uri === XSI_NS && local === 'type'))) { el.attrs.set(`xmi:${local}`, v); continue; }
      } else if (a === 'xmi.id' || a === 'xmi.idref' || a === 'xmi.type') { el.attrs.set(`xmi:${a.slice(4)}`, v); continue; }
      el.attrs.set(a, v);
    }
    if (stack.length) stack[stack.length - 1].children.push(el); else root = el;
    if (selfClose) { if (!stack.length) rootClosed = true; } else { stack.push(el); nsStack.push(ns); }
    pos = j;
  }

  if (stack.length) fail('syntax', `élément <${stack[stack.length - 1].qname}> non fermé (ouvert ligne ${locate(stack[stack.length - 1].pos).line})`, n);
  if (!root) fail('syntax', 'document vide : aucun élément', 0);
  return { root, elements, bytes: n, locate };
}

/** Texte d'un élément, espaces de bord retirés. */
export const textOf = (el) => (el?.text ?? '').trim();
