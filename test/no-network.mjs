// Lot G — GARDE « aucun appel réseau » des tests de la génération assistée (test/llm*.test.mjs).
// Chargée AVANT les outils (import en tête d’un test, ou `node --import ./test/no-network.mjs …` pour un outil lancé en processus fils) : toute tentative
// d’ouvrir une connexion (fetch, http(s).request / get, net.connect / createConnection, tls.connect, WebSocket) est COMPTÉE puis refusée par une exception.
// Dans un processus fils, la tentative est aussi écrite sur la sortie d’erreur (« APPEL RÉSEAU INTERDIT ») et le code de sortie devient 99.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { syncBuiltinESMExports } from 'node:module';

export const networkCalls = [];
const deny = (what) => function denied() {
  networkCalls.push(what);
  process.stderr.write(`APPEL RÉSEAU INTERDIT : ${what}\n`);
  process.exitCode = 99;
  throw new Error(`appel réseau interdit dans ce test : ${what}`);
};
globalThis.fetch = deny('fetch');
if (globalThis.WebSocket) globalThis.WebSocket = deny('WebSocket');
for (const [mod, name] of [[http, 'http'], [https, 'https']]) { mod.request = deny(`${name}.request`); mod.get = deny(`${name}.get`); }
net.connect = deny('net.connect'); net.createConnection = deny('net.createConnection');
tls.connect = deny('tls.connect');
// les imports nommés (« import { request } from 'node:http' ») voient aussi les remplacements
syncBuiltinESMExports();
