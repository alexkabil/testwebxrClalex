// Bibliothèque de domaines (lot 1) : les domaines (.xrm.json + scène .xrs.json) disponibles dans des dossiers CONFIGURÉS par l'opérateur
// (DOMAINS_DIR, par défaut `domains/`, plus `<DATA_DIR>/derived/` s'il existe), listés et validés SANS être chargés.
//
// Sécurité : l'administrateur désigne un domaine par un IDENTIFIANT (`<dossier>/<nom>`, ex. `domains/monde-agents`), jamais par un chemin. L'identifiant
// n'est jamais assemblé en chemin : il est cherché dans la liste que le serveur vient de construire en lisant les dossiers configurés. Une chaîne comme
// `../secret` ou `C:\x` n'y figure pas. En plus : seuls les fichiers ordinaires `*.xrm.json` du dossier (pas de sous-dossier) sont vus ; un lien
// symbolique n'est suivi que s'il reste DANS le dossier (chemin réel comparé) ; la taille d'un fichier est bornée AVANT lecture et pendant la lecture.
import fs from 'node:fs';
import path from 'node:path';
import { loadDomainFiles, sceneFileFor, DomainError } from './domain.js';
import { compileMachines } from './behavior.js';

export const MAX_DOMAIN_FILE_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES_PER_DIR = 200;
const MODEL_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.xrm\.json$/i;

const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * Lecteur de fichier borné (taille) et, si `root` est donné, CONFINÉ : le chemin réel (liens symboliques résolus) doit rester dans `root`.
 * @returns {(file:string)=>string} lit un fichier texte UTF-8 ; lève une erreur lisible sinon
 */
export function boundedReader({ root = null, maxBytes = MAX_DOMAIN_FILE_BYTES } = {}) {
  const rootReal = root ? fs.realpathSync(root) : null;
  return (file) => {
    const real = fs.realpathSync(file);   // ENOENT si absent ; résout les liens symboliques
    if (rootReal) {
      const rel = path.relative(rootReal, real);
      if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) throw fail('EOUTSIDE', 'le fichier (ou le lien symbolique qui y mène) sort du dossier de la bibliothèque');
    }
    const st = fs.statSync(real);
    if (!st.isFile()) throw fail('ENOTFILE', 'ce n’est pas un fichier ordinaire');
    if (st.size > maxBytes) throw fail('ETOOBIG', `fichier trop gros (${(st.size / 1048576).toFixed(1)} Mo ; maximum ${maxBytes / 1048576} Mo)`);
    const fd = fs.openSync(real, 'r');
    try {
      const buf = Buffer.alloc(maxBytes + 1);
      let n = 0;
      for (;;) {                                   // le fichier peut grossir entre le contrôle et la lecture : on borne aussi la lecture
        const r = fs.readSync(fd, buf, n, buf.length - n, null);
        if (r === 0) break;
        n += r;
        if (n > maxBytes) throw fail('ETOOBIG', `fichier trop gros (plus de ${maxBytes / 1048576} Mo)`);
      }
      return buf.subarray(0, n).toString('utf8');
    } finally { fs.closeSync(fd); }
  };
}

const slugLabel = (dir) => path.basename(dir).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'dossier';

export class DomainLibrary {
  /** @param {{dirs: string[], maxBytes?: number}} p  dossiers configurés (chemins absolus), par ordre de priorité */
  constructor({ dirs, maxBytes = MAX_DOMAIN_FILE_BYTES }) {
    this.maxBytes = maxBytes;
    const used = new Set();
    this.dirs = dirs.map((dir) => {
      let label = slugLabel(dir);
      for (let n = 2; used.has(label); n++) label = `${slugLabel(dir)}-${n}`;
      used.add(label);
      return { label, dir: path.resolve(dir) };
    });
    this.cache = new Map();   // fichier du modèle → { sig, report }
  }

  /** Les modèles présents (noms de fichiers seulement : rien n'est lu). @returns {{id, label, dir, file, modelFile, sceneFile}[]} */
  scan() {
    const out = [];
    for (const d of this.dirs) {
      let names;
      try { names = fs.readdirSync(d.dir, { withFileTypes: true }); } catch { continue; }
      const files = names.filter((e) => (e.isFile() || e.isSymbolicLink()) && MODEL_FILE.test(e.name)).map((e) => e.name).sort().slice(0, MAX_ENTRIES_PER_DIR);
      for (const file of files) {
        const base = file.replace(/\.xrm\.json$/i, '');
        const modelFile = path.join(d.dir, file);
        out.push({ id: `${d.label}/${base}`, label: d.label, dir: d.dir, file, modelFile, sceneFile: sceneFileFor(modelFile) });
      }
    }
    return out;
  }

  /** Le domaine d'identifiant `id`, tel qu'il existe MAINTENANT dans un dossier configuré ; null s'il n'y est pas (jamais un chemin construit depuis `id`). */
  resolve(id) {
    if (typeof id !== 'string' || id.length > 120) return null;
    return this.scan().find((e) => e.id === id) ?? null;
  }

  readerFor(entry) { return boundedReader({ root: entry.dir, maxBytes: this.maxBytes }); }

  /** Un fichier d'erreur lisible : `dossier/fichier` plutôt qu'un chemin absolu. */
  shown(entry, file) { return file ? `${entry.label}/${path.basename(file)}` : file; }

  /**
   * Charge ET valide complètement une entrée (modèle, scène, générateurs exécutés, machines compilées) sans rien modifier ailleurs.
   * @returns {{ok:true, domain:object, warnings:object[]}|{ok:false, errors:object[]}}
   */
  load(entry) {
    try {
      const domain = loadDomainFiles(entry.modelFile, entry.sceneFile, { read: this.readerFor(entry) });
      compileMachines(domain.model, entry.modelFile);   // une machine active invalide arrêterait le moteur : on le sait avant de changer
      return { ok: true, domain, warnings: domain.warnings.map((w) => ({ ...w, file: this.shown(entry, w.file) })) };
    } catch (e) {
      if (!(e instanceof DomainError)) return { ok: false, errors: [{ file: this.shown(entry, entry.modelFile), msg: `erreur inattendue : ${e.message}` }] };
      return { ok: false, errors: e.errors.map((x) => ({ ...x, file: this.shown(entry, x.file) })) };
    }
  }

  /** Signature des fichiers (date + taille) : une entrée n'est revalidée que si un fichier a changé. */
  signature(entry) {
    const sig = (f) => { try { const s = fs.statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return 'absent'; } };
    return `${sig(entry.modelFile)}|${sig(entry.sceneFile)}`;
  }

  /** Rapport de validation d'une entrée (sans la garder chargée) : { id, ok, name, classes, objects, ..., errors, warnings }. */
  inspect(entry, { fresh = false } = {}) {
    const sig = this.signature(entry);
    const hit = this.cache.get(entry.modelFile);
    if (!fresh && hit && hit.sig === sig) return hit.report;
    const r = this.load(entry);
    const sceneFound = fs.existsSync(entry.sceneFile);
    const report = { id: entry.id, label: entry.label, file: entry.file, scene: { file: path.basename(entry.sceneFile), found: sceneFound }, ok: r.ok, errors: r.ok ? [] : r.errors, warnings: r.ok ? r.warnings : [] };
    if (r.ok) {
      const d = r.domain, m = d.model;
      Object.assign(report, {
        domainId: d.id, name: d.name, description: m.description ?? '',
        classes: d.classes.size, instantiable: d.instantiable().length, objects: d.initialWorld()?.objects.length ?? 0,
        machines: m.machines.filter((x) => x.status === 'active').length, procedures: m.organisation.procedures.length,
        agents: m.agents.length, generators: m.generators.length, roles: m.organisation.roles.length,
      });
    }
    try { report.bytes = fs.statSync(entry.modelFile).size; } catch { /* absent : l'erreur est déjà dans le rapport */ }
    this.cache.set(entry.modelFile, { sig, report });
    return report;
  }

  /** Tous les domaines des dossiers configurés, validés (sans être chargés) : la liste que l'administration affiche. */
  list() {
    return this.scan().map((e) => this.inspect(e));
  }

  describeDirs() {
    return this.dirs.map((d) => ({ label: d.label, dir: d.dir, exists: fs.existsSync(d.dir) }));
  }
}
