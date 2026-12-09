// Retours sonores (confort) : sons courts SYNTHÉTISÉS dans le navigateur (aucun fichier à charger), avec coupure.
// Les navigateurs n'autorisent l'audio qu'après un geste de l'utilisateur : le contexte est créé / réveillé au premier clic,
// à la première touche, ou à l'entrée en réalité virtuelle (voir unlock()).
export class Sfx {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.12;
  }

  unlock() {
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return;
      try { this.ctx = new C(); } catch { return; }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  /** Une note : fréquence de départ, glissement éventuel, durée, forme d'onde, enveloppe douce (pas de « clic »). */
  tone(f0, dur, { f1 = f0, type = 'sine', gain = 1, delay = 0 } = {}) {
    const c = this.ctx;
    if (!c) return;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(this.volume * gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(c.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  play(name) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx) return;
    switch (name) {
      case 'select': this.tone(560, 0.09, { f1: 900 }); break;
      case 'deselect': this.tone(700, 0.09, { f1: 440 }); break;
      case 'deny': this.tone(150, 0.2, { type: 'square', gain: 0.8 }); break;
      case 'lost': this.tone(520, 0.12, { f1: 330, type: 'sawtooth', gain: 0.6 }); this.tone(330, 0.2, { f1: 200, type: 'sawtooth', gain: 0.6, delay: 0.1 }); break;
      case 'took': this.tone(440, 0.07); this.tone(660, 0.1, { delay: 0.07 }); break;
      case 'teleport': this.tone(260, 0.18, { f1: 820, gain: 0.7 }); break;
      case 'ui': this.tone(900, 0.04, { gain: 0.6 }); break;
      case 'alert': this.tone(880, 0.07, { gain: 0.7 }); this.tone(660, 0.12, { delay: 0.08, gain: 0.7 }); break;
      case 'add': this.tone(500, 0.08); this.tone(750, 0.1, { delay: 0.08 }); break;
      default: break;
    }
  }
}
