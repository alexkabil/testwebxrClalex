// Persistance : scène (data/world.json) et bibliothèque de modèles .glb (data/models/).
// Écritures ATOMIQUES (fichier temporaire puis renommage) : un arrêt brutal ne laisse jamais un JSON à moitié écrit.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { MODEL_ID } from '../public/js/shared.js';

export const MAX_MODEL_BYTES = 25 * 1024 * 1024;

/** Un message utile quand le fichier n'est pas un .glb : on devine ce que c'est vraiment. */
function explainNotGlb(buf) {
  const text = buf.subarray(0, 200).toString('utf8').trimStart();
  const base = 'ce n’est pas un fichier .glb (signature « glTF » absente)';
  if (buf[0] === 0x50 && buf[1] === 0x4b) return `${base} : c’est une archive ZIP. Décompressez-la et importez le fichier .glb qu’elle contient (ou exportez le modèle en « glTF binaire (.glb) »).`;
  if (/^<(!doctype|html|\?xml)/i.test(text)) return `${base} : c’est une page web (HTML/XML), sans doute une page de téléchargement enregistrée à la place du fichier. Téléchargez le fichier lui-même.`;
  if (text.startsWith('{')) return `${base} : c’est un fichier .gltf (texte JSON), qui dépend souvent d’un .bin et d’images séparés. Exportez ou convertissez-le en .glb (Blender : Exporter → glTF 2.0 → « glTF binaire (.glb) »).`;
  if (buf.subarray(0, 3).toString('latin1') === 'OBJ' || /^(#|v |mtllib|o |g )/.test(text)) return `${base} : on dirait un fichier .obj. Convertissez-le en .glb (Blender : Importer .obj puis Exporter en glTF binaire).`;
  return `${base}. Seul le format glTF binaire (.glb) est accepté.`;
}

/** Contrôle d'un fichier .glb avant de l'accepter (il sera téléchargé par TOUS les casques). */
export function validateGlb(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return { ok: false, error: 'fichier vide ou trop court' };
  if (buf.length > MAX_MODEL_BYTES) return { ok: false, error: `fichier trop gros (max ${MAX_MODEL_BYTES / 1048576} Mo)` };
  if (buf.readUInt32LE(0) !== 0x46546c67) return { ok: false, error: explainNotGlb(buf) };
  if (buf.length < 32) return { ok: false, error: 'fichier trop court' };
  if (buf.readUInt32LE(4) !== 2) return { ok: false, error: 'seul glTF 2.0 est supporté' };
  if (buf.readUInt32LE(8) !== buf.length) return { ok: false, error: 'longueur incohérente (fichier tronqué ?)' };
  // premier bloc : JSON
  const jsonLen = buf.readUInt32LE(12);
  if (buf.readUInt32LE(16) !== 0x4e4f534a || 20 + jsonLen > buf.length) return { ok: false, error: 'bloc JSON invalide' };
  let json;
  try { json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')); } catch { return { ok: false, error: 'JSON glTF illisible' }; }
  // AUCUNE ressource externe : sinon chaque casque irait chercher une URL choisie par l'auteur du fichier
  for (const list of [json.buffers, json.images]) {
    for (const r of list || []) {
      if (typeof r?.uri === 'string' && !r.uri.startsWith('data:')) return { ok: false, error: 'le modèle référence un fichier externe (« uri ») : exportez un .glb autonome' };
    }
  }
  const ext = [...(json.extensionsRequired || [])];
  const unsupported = ext.filter((e) => /draco|meshopt|basisu|ktx/i.test(e));
  if (unsupported.length) return { ok: false, error: `extension non supportée : ${unsupported.join(', ')} (exportez sans compression)` };
  return { ok: true, meshes: (json.meshes || []).length, animations: (json.animations || []).map((a, i) => a.name || `clip-${i}`) };
}

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.modelsDir = path.join(dir, 'models');
    this.worldFile = path.join(dir, 'world.json');
    this.modelsFile = path.join(dir, 'models.json');
    fs.mkdirSync(this.modelsDir, { recursive: true });
    this.models = new Map();      // id -> { id, name, bytes, added, animations }
    this.timer = null;
    this.lastSaved = null;
    this.readModels();
  }

  writeAtomic(file, data) {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  }

  /* ----------------------------------------------------------- scène */
  loadWorld() {
    try { return JSON.parse(fs.readFileSync(this.worldFile, 'utf8')); } catch { return null; }
  }

  /** Sauvegarde différée : plusieurs modifications rapprochées (un glisser à la souris) = une seule écriture. */
  scheduleSave(world, onSaved) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.saveNow(world, onSaved), 800);
  }

  saveNow(world, onSaved) {
    clearTimeout(this.timer);
    this.writeAtomic(this.worldFile, JSON.stringify(world.toJSON()));
    this.lastSaved = Date.now();
    onSaved?.(this.lastSaved);
  }

  /* --------------------------------------------------------- modèles */
  readModels() {
    try {
      const data = JSON.parse(fs.readFileSync(this.modelsFile, 'utf8'));
      for (const m of data) if (MODEL_ID.test(m.id) && fs.existsSync(this.modelPath(m.id))) this.models.set(m.id, m);
    } catch { /* première utilisation */ }
  }

  writeModels() {
    this.writeAtomic(this.modelsFile, JSON.stringify([...this.models.values()]));
  }

  modelPath(id) {
    if (!MODEL_ID.test(id)) throw new Error('identifiant de modèle invalide');   // jamais de chemin construit depuis une chaîne non vérifiée
    return path.join(this.modelsDir, `${id}.glb`);
  }

  listModels() { return [...this.models.values()]; }

  addModel(buf, name) {
    const check = validateGlb(buf);
    if (!check.ok) return check;
    const id = `m-${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(this.modelPath(id), buf);
    const clean = String(name || 'modele.glb').replace(/[\u0000-\u001f\u007f<>\\/]/g, '').trim().slice(0, 60) || 'modele.glb';
    const meta = { id, name: clean, bytes: buf.length, added: Date.now(), animations: check.animations };
    this.models.set(id, meta);
    this.writeModels();
    return { ok: true, model: meta };
  }

  readModel(id) {
    if (!this.models.has(id)) return null;
    try { return fs.readFileSync(this.modelPath(id)); } catch { return null; }
  }

  deleteModel(id) {
    if (!this.models.has(id)) return false;
    try { fs.unlinkSync(this.modelPath(id)); } catch { /* déjà absent */ }
    this.models.delete(id);
    this.writeModels();
    return true;
  }
}
