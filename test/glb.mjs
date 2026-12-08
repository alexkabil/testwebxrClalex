// Fabrique un vrai fichier .glb (glTF binaire) pour les tests : un cube coloré, avec en option un clip d'animation « Spin ».
// Aucune dépendance : on écrit directement les octets du format (en-tête, bloc JSON, bloc BIN).

export function buildGlb({ animated = false, color = [0.9, 0.3, 0.2, 1], externalUri = null } = {}) {
  // 6 faces × 4 sommets : positions et normales
  const faces = [
    { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] }, { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
    { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] }, { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
    { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] }, { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  ];
  const pos = [], nor = [], idx = [];
  faces.forEach((f, i) => {
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      for (let k = 0; k < 3; k++) pos.push(0.5 * (f.n[k] + a * f.u[k] + b * f.v[k]));
      nor.push(...f.n);
    }
    const o = i * 4;
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  });
  const times = [0, 1, 2];
  const rots = [0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, -1];   // 0°, 180°, 360° autour de Y (quaternions)

  const posB = Buffer.from(new Float32Array(pos).buffer);
  const norB = Buffer.from(new Float32Array(nor).buffer);
  const idxB = Buffer.from(new Uint16Array(idx).buffer);
  const timB = Buffer.from(new Float32Array(times).buffer);
  const rotB = Buffer.from(new Float32Array(rots).buffer);
  const parts = [posB, norB, idxB, ...(animated ? [timB, rotB] : [])];
  const offsets = []; let off = 0;
  for (const p of parts) { offsets.push(off); off += p.length + ((4 - (p.length % 4)) % 4); }
  const bin = Buffer.alloc(off);
  parts.forEach((p, i) => p.copy(bin, offsets[i]));

  const json = {
    asset: { version: '2.0', generator: 'xr-multi-test' },
    scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Cube', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{ name: 'Rouge', pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: 0.2, roughnessFactor: 0.6 } }],
    buffers: [{ byteLength: bin.length, ...(externalUri ? { uri: externalUri } : {}) }],
    bufferViews: parts.map((p, i) => ({ buffer: 0, byteOffset: offsets[i], byteLength: p.length })),
    accessors: [
      { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] },
      { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 36, type: 'SCALAR' },
      ...(animated ? [
        { bufferView: 3, componentType: 5126, count: 3, type: 'SCALAR', min: [0], max: [2] },
        { bufferView: 4, componentType: 5126, count: 3, type: 'VEC4' },
      ] : []),
    ],
    ...(animated ? { animations: [{ name: 'Spin', samplers: [{ input: 3, output: 4, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }] }] } : {}),
  };
  let jb = Buffer.from(JSON.stringify(json), 'utf8');
  jb = Buffer.concat([jb, Buffer.alloc((4 - (jb.length % 4)) % 4, 0x20)]);
  const total = 12 + 8 + jb.length + 8 + bin.length;
  const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(jb.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([head, jh, jb, bh, bin]);
}
