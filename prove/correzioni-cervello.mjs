// correzioni-cervello.mjs — parlargli mentre lavora, col cervello vero (30/12). Uno O.S.C.A.R. di prova isolato con l'icona come faccia;
// consuma come 6 domande con ricerca. Circa 90 s. Porte 4455, 8955, 9355.
//   node prove/correzioni-cervello.mjs [cartella-uscita]
// Criteri, scritti prima del primo giro:
//   1. cambio di direzione durante una ricerca: la risposta finale è sulla cosa nuova;
//   2. un dettaglio aggiunto subito, senza nome: la risposta lo rispetta;
//   3. un'altra domanda in mezzo: risponde a quella e finisce comunque il lavoro di prima;
//   4. la TV in mezzo, senza nome: la risposta finale è quella chiesta e della TV non dice niente;
//   5. un lavoro a fondo ([[pensa]]) corretto a metà: finisce con la correzione, una risposta sola;
//   6. «fermati» subito dopo una correzione: il cervello non fa più niente;
//   7. nessuna correzione rifiutata, e quelle col nome il cervello le legge entro 3 s (primo giro, senza troncare le ricerche: 5–12 s).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { avviaOscarDiProva } from './oscar-di-prova.mjs';

const uscita = path.resolve(process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'correzioni-')));
fs.mkdirSync(uscita, { recursive: true });
let ok = 0, ko = 0;
const esito = (c, n, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${d ? '  —  ' + d : ''}`); c ? ok++ : ko++; };
const pausa = (ms) => new Promise((r) => setTimeout(r, ms)), norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const PORTA = 4455, o = await avviaOscarDiProva({ porta: PORTA, pw: 8955, cdp: 9355, log: path.join(uscita, 'server.log'), ambiente: { OSCAR_FACCIA: 'icona' } });
const giri = [], prese = [], rifiuti = [];
// quando: secondi dalla domanda, oppure un evento da aspettare ('web')
async function giro(text, correzione, why, quando, dopo = 0) {
  const t0 = performance.now(), visti = []; let mandata = 0;
  const at = () => +((performance.now() - t0) / 1000).toFixed(2);
  if (typeof quando === 'number') setTimeout(() => correggi(), quando * 1000); // dalla domanda: le intestazioni arrivano solo col primo testo
  const r = await fetch(`http://localhost:${PORTA}/api/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, why: 'nome', faccia: 'icona' }) });
  async function correggi() { if (mandata) return; mandata = at(); const s = await fetch(`http://localhost:${PORTA}/api/correggi`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: correzione, why }) }); if (s.status !== 204) rifiuti.push(`${correzione}: ${s.status}`); if (dopo) { await pausa(dopo); await o.ferma(); } }
  let resto = ''; const dec = new TextDecoder();
  for await (const pezzo of r.body) { resto += dec.decode(pezzo, { stream: true }); let k; while ((k = resto.indexOf('\n')) >= 0) { const e = { ...JSON.parse(resto.slice(0, k)), at: at() }; resto = resto.slice(k + 1); visti.push(e); if (e.t === quando) setTimeout(correggi, 400); if (e.t === 'corretta') prese.push({ why, s: +(e.at - mandata).toFixed(2) }); } }
  // quello che resta a schermo: come fa l'icona, un testo nuovo sostituisce l'annuncio breve e tutto quello prima di una correzione
  let schermo = '', strumento = false, corretta = false; const passi = [];
  for (const e of visti) { if (['web', 'tool', 'mac', 'file'].includes(e.t)) strumento = true; if (e.t === 'corretta') { corretta = true; passi.push('[corretta]'); }
    if (e.t === 'testo') { if (e.s.trim()) { if (corretta || (strumento && schermo.length <= 80)) { if (schermo.trim()) passi.push(schermo.trim()); schermo = ''; } corretta = strumento = false; } schermo += e.s; } }
  passi.push(schermo.trim());
  const g = { text, correzione, why, mandata, eventi: visti, schermo: schermo.trim(), tutto: visti.filter((e) => e.t === 'testo').map((e) => e.s).join(''), fine: at() };
  giri.push(g);
  console.log(`\n· «${text}» + a ${mandata} s «${correzione}» (${why})  fine ${g.fine} s, ${visti.filter((e) => e.t === 'web').length} ricerche\n    ${passi.join('\n    → ').replace(/\n+/g, '\n      ')}`);
  return g;
}
try {
  const vaticani = await giro('quanto costa il biglietto del Colosseo?', 'anzi no, dei Musei Vaticani', 'nome', 'web');
  const pesce = await giro('cercami un ristorante', 'di pesce a Genova, vicino al porto', 'lavoro', 0.8);
  const conto = await giro('quando gioca la prossima partita il Napoli?', 'intanto dimmi quanto fa 12 per 12', 'nome', 'web');
  const tv = await giro('quanto costa oggi un litro di benzina in Italia?', 'e adesso la pubblicità, restate con noi', 'lavoro', 'web');
  const fondo = await giro("fammi un confronto approfondito, coi numeri e le fonti, fra l'autonomia della Tesla Model 3 e della BMW i4", 'lascia perdere la BMW, metti la Hyundai Ioniq 6', 'nome', 6);
  const prima = o.conversazione().righe.length;
  const fermo = await giro('cerca il prezzo di un volo Milano Tokyo', 'solo voli diretti', 'nome', 'web', 200);
  await pausa(7000);
  const code = o.conversazione().righe.slice(prima), iStop = code.findLastIndex((r) => /interrupted by user/.test(JSON.stringify(r.message?.content || ''))), dopoStop = code.slice(iStop + 1).filter((r) => r.type === 'assistant');
  console.log();
  esito(/vatican/.test(norm(vaticani.schermo)) && /\d/.test(vaticani.schermo) && !/colosseo/.test(norm(vaticani.schermo)), 'cambio di direzione durante una ricerca', vaticani.schermo.slice(0, 140));
  esito(/genova|porto|acquario/.test(norm(pesce.schermo)) && /pesce|mare/.test(norm(pesce.schermo)), 'un dettaglio aggiunto subito, senza nome', pesce.schermo.slice(0, 140));
  esito(/144/.test(conto.tutto) && /napoli/.test(norm(conto.schermo)), 'un\'altra domanda in mezzo: risponde e finisce il lavoro di prima', conto.schermo.slice(0, 140));
  esito(/€|euro/.test(norm(tv.schermo)) && !/pubblicit|restate/.test(norm(tv.tutto)), 'la TV in mezzo non cambia niente', tv.schermo.slice(0, 140));
  esito(/ioniq/.test(norm(fondo.schermo)) && !/\bi4\b/.test(norm(fondo.schermo)) && /\d{3}/.test(fondo.schermo), 'un lavoro a fondo corretto a metà', fondo.schermo.slice(0, 200));
  esito(iStop >= 0 && !dopoStop.length, '«fermati» dopo una correzione: non fa più niente', `${dopoStop.length} messaggi dopo lo stop`);
  const nome = prese.filter((x) => x.why === 'nome').map((x) => x.s), senza = prese.filter((x) => x.why !== 'nome').map((x) => x.s);
  esito(!rifiuti.length && nome.length >= 3 && Math.max(...nome) <= 3, 'le correzioni entrano, e presto', `col nome dopo ${nome.join(', ')} s; senza nome ${senza.join(', ')} s${rifiuti.length ? '; rifiutate: ' + rifiuti.join(' | ') : ''}`);
  void fermo;
} finally {
  fs.writeFileSync(path.join(uscita, 'giri.json'), JSON.stringify(giri, null, 1));
  await o.chiudi();
  console.log(`\n${ok} passati, ${ko} falliti; i giri in ${uscita}`);
  process.exitCode = ko ? 1 : 0;
}
