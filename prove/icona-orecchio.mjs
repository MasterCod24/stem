// icona-orecchio.mjs — l'orecchio dell'icona su voci del Mac lette da file, a velocità reale: cosa arriva al server e dopo quanto
// dalla fine della voce. Non è la voce di Tony né il suo microfono: quella prova è «Oscar, prova», venti volte.
//   node prove/icona-orecchio.mjs [--rumore 0.01]
// Una voce per volta: la latenza non si misura in parallelo. Circa 70 s.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { compilaIcona } from '../icona.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oscar-orecchio-')), PORTA = 4499, SR = 16000;
const rumore = Number(process.argv[process.argv.indexOf('--rumore') + 1]) || 0.0005;
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
let buone = 0, male = 0;
const prova = (nome, ok, extra = '') => { ok ? buone++ : male++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${nome}${extra ? `  (${extra})` : ''}`); };
const bin = path.join(tmp, 'oscar-icona');
await compilaIcona(bin);
const voci = execFileSync('/usr/bin/say', ['-v', '?'], { encoding: 'utf8' }).split('\n').filter((r) => r.includes('it_IT')).map((r) => r.split(/\s+(?=it_IT)/)[0].trim())
  .sort((a, b) => b.includes('Enhanced') - a.includes('Enhanced')); // prima le voci migliori: Alice e Luca

function voce(testo, chi) { // campioni a 16 kHz
  const f = path.join(tmp, 'v.wav');
  execFileSync('/usr/bin/say', ['-v', chi, '-o', f, `--data-format=LEI16@${SR}`, testo]);
  const b = fs.readFileSync(f), i = b.indexOf('data') + 8, c = new Float32Array((b.length - i) >> 1);
  for (let k = 0; k < c.length; k++) c[k] = b.readInt16LE(i + 2 * k) / 32768;
  let fine = c.length; while (fine > 0 && Math.abs(c[fine - 1]) < 0.01) fine--; // il silenzio in coda non è voce
  return c.subarray(0, fine);
}
function wav(pezzi) { // [[testo, voce, pausa dopo in s]] → file, e quando finisce ogni pezzo
  const parti = [new Float32Array(SR)], fini = []; let n = SR;
  for (const [t, chi, p] of pezzi) { const c = voce(t, chi); parti.push(c, new Float32Array(Math.round(p * SR))); n += c.length; fini.push(n / SR); n += Math.round(p * SR); }
  const d = Buffer.alloc(2 * n); let k = 0;
  for (const c of parti) for (const x of c) d.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round((x + (Math.random() * 2 - 1) * rumore) * 32767))), 2 * k++);
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + d.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24); h.writeUInt32LE(2 * SR, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(d.length, 40);
  const f = path.join(tmp, `p${Math.random().toString(36).slice(2)}.wav`); fs.writeFileSync(f, Buffer.concat([h, d]));
  return { f, fini, durata: n / SR };
}

let domande = [], log = [], accesa = 0;
const server = http.createServer(async (req, res) => {
  let corpo = ''; for await (const d of req) corpo += d;
  const b = corpo ? JSON.parse(corpo) : {};
  if (req.url.startsWith('/api/log')) { if (b.line === 'orecchio: acceso') accesa = Date.now(); log.push(b.line); return res.writeHead(204).end(); }
  if (req.url === '/api/ask') { domande.push({ ...b, quando: Date.now() }); res.writeHead(200, { 'content-type': 'application/x-ndjson' }); await pausa(300); return res.end('{"t":"testo","s":"Fatto."}\n{"t":"done"}\n'); }
  res.writeHead(200, { 'content-type': 'application/json' }).end('{"agenda":0}');
});
await new Promise((ok) => server.listen(PORTA, '127.0.0.1', ok));

async function ascolta(pezzi, dopo = 3) {
  const w = wav(pezzi); domande = []; log = []; accesa = 0;
  const p = spawn(bin, ['--porta', String(PORTA), '--prova', '--wav', w.f], { stdio: ['pipe', 'ignore', 'inherit'] });
  for (let i = 0; i < 200 && !accesa; i++) await pausa(50);
  await pausa((w.durata + dopo) * 1000);
  const cpu = execFileSync('/bin/ps', ['-o', 'cputime=', '-p', String(p.pid)], { encoding: 'utf8' }).trim().split(':');
  p.kill('SIGTERM'); await new Promise((ok) => p.on('exit', ok));
  return { domande: domande.map((d) => ({ ...d, dopo: (d.quando - accesa) / 1000 })), log, fini: w.fini, cpu: (cpu[0] * 60 + +cpu[1]) / (w.durata + dopo) * 100 };
}
const parole = (t) => t.toLowerCase().normalize('NFD').replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean);
const simili = (a, b) => { const x = parole(a), y = new Set(parole(b)); return x.filter((w) => y.has(w)).length / x.length; };

try {
  const attese = [];
  const chiama = [['Oscar, che ore sono a Tokyo?', 'che ore sono a Tokyo?'], ['Oscar, quanto costa il biglietto del Colosseo?', 'quanto costa il biglietto del Colosseo?'],
    ['Oscar, ricordami tra dieci minuti di chiamare Giulia.', 'ricordami tra dieci minuti di chiamare Giulia'], ["Oscar, apri l'HUD.", 'apri Lud']]; // così lo scrive macOS (30/12): la persona sa che è l'HUD
  for (const chi of voci.slice(0, 2)) {
    const r = await ascolta(chiama.map(([t]) => [t, chi, 1.8]));
    for (const [i, [, atteso]] of chiama.entries()) {
      const d = r.domande.find((x) => x.dopo > r.fini[i] - 0.5 && x.dopo < r.fini[i] + 1.7), s = d ? simili(atteso, d.text) : 0;
      if (d) attese.push(d.dopo - r.fini[i]);
      prova(`${chi}: «${atteso}»`, s >= 0.75, d ? `«${d.text}», ${(d.dopo - r.fini[i]).toFixed(2)} s dopo la voce` : `niente; ${r.log.filter((l) => l.startsWith('non')).join(' | ')}`);
    }
    console.log(`      processore durante l'ascolto: ${r.cpu.toFixed(0)}% di un core`);
  }
  // La TV e gli altri nella stanza, poi la chiamata: il nome deve bastare a separarle
  const r = await ascolta([['Buonasera, ecco le notizie principali di oggi. Il governo ha approvato la manovra.', voci[0], 1.5], ['Oscar, che tempo fa domani?', voci[0], 2.5], ['e dopodomani?', voci[0], 2.5], ['Oscar, cercami un ristorante di', voci[0], 1.3], ['pesce a Genova', voci[0], 1]]);
  prova('la TV non passa', r.domande.length >= 1 && !r.domande.some((d) => /governo|notizie/i.test(d.text)), r.domande.map((d) => `«${d.text}»`).join(' '));
  prova('la domanda dopo la TV passa pulita', /tempo fa domani/i.test(r.domande[0]?.text || ''));
  prova('la domanda di seguito passa senza nome', r.domande.some((d) => /dopodomani/i.test(d.text) && d.why === 'lettura'));
  prova('una pausa a metà frase non la spezza', r.domande.some((d) => /ristorante di pesce a genova/i.test(d.text)));
  attese.sort((a, b) => a - b);
  if (attese.length) console.log(`dalla fine della voce alla domanda: mediana ${attese[attese.length >> 1].toFixed(2)} s, massimo ${attese.at(-1).toFixed(2)} s (${attese.length} frasi)`);
} finally { server.close(); server.closeAllConnections(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`${buone} su ${buone + male}`);
process.exit(male ? 1 : 0);
