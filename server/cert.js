// Certificat auto-signé (HTTPS obligatoire pour WebXR hors localhost).
// Régénéré automatiquement si la liste d'IP locales change.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import selfsigned from 'selfsigned';

export function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal) out.push({ name, address: i.address });
    }
  }
  return out;
}

export async function ensureCert(dir, ips) {
  fs.mkdirSync(dir, { recursive: true });
  const keyF = path.join(dir, 'key.pem');
  const certF = path.join(dir, 'cert.pem');
  const metaF = path.join(dir, 'meta.json');
  const signature = JSON.stringify([...ips].sort());

  try {
    const meta = JSON.parse(fs.readFileSync(metaF, 'utf8'));
    if (meta.signature === signature && Date.now() < meta.expires - 7 * 864e5) {
      return { key: fs.readFileSync(keyF), cert: fs.readFileSync(certF), reused: true };
    }
  } catch { /* pas de certificat valide, on en génère un */ }

  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 2, value: os.hostname() },
    { type: 7, ip: '127.0.0.1' },
    ...ips.map((ip) => ({ type: 7, ip })),
  ];
  const days = 365;
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'xr-multi.local' }], {
    keySize: 2048,
    algorithm: 'sha256',
    notAfterDate: new Date(Date.now() + days * 864e5),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames },
    ],
  });
  fs.writeFileSync(keyF, pems.private);
  fs.writeFileSync(certF, pems.cert);
  fs.writeFileSync(metaF, JSON.stringify({ signature, expires: Date.now() + days * 864e5 }));
  return { key: pems.private, cert: pems.cert, reused: false };
}
