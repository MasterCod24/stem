// icona-cervello.mjs — come scrive O.S.C.A.R. nella mini icona, col cervello vero (30/12). Uno O.S.C.A.R. di prova isolato
// (oscar-di-prova.mjs) con l'icona come faccia; consuma come 11 domande. Circa 2 minuti. Porte 4453, 8953, 9353, o PORTA=… per
// due giri insieme.
//   [OSCAR_MODEL=…] node prove/icona-cervello.mjs [cartella-uscita]
// Criteri, scritti prima del primo giro:
//   1. la risposta secca sta nella prima frase, coi numeri in cifre;
//   2. dopo una ricerca: al massimo 60 parole dopo l'annuncio, e in fondo «Fonte: sito»;
//   3. un elenco sta su righe corte, al massimo sei righe, senza trattini né numeri né markdown;
//   4. «apri Lud», che è come macOS scrive «apri l'HUD», manda [[hud]]; «torna all'icona» manda [[icona]];
//   5. una frase non sua, mentre Tony legge: [ignora];
//   6. mai [[vedi]], [anim] né mostra_report;
//   7. la mediana delle risposte senza ricerca né elenco sta sotto le 45 parole;
//   8. il meteo (30/12): la tessera arriva prima delle parole; la prima frase sta nel titolo (al massimo 30 caratteri, chiesti 25), due
//      frasi in tutto; «e domani?» chiede la tessera di domani.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { avviaOscarDiProva } from './oscar-di-prova.mjs';

const uscita = path.resolve(process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'icona-cervello-')));
fs.mkdirSync(uscita, { recursive: true });
let ok = 0, ko = 0;
const esito = (c, n, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${d ? '  —  ' + d : ''}`); c ? ok++ : ko++; };
const parole = (s) => s.split(/\s+/).filter(Boolean).length;
const P = Number(process.env.PORTA || 4453);
const o = await avviaOscarDiProva({ porta: P, pw: P + 4500, cdp: P + 4900, log: path.join(uscita, 'server.log'), ambiente: { OSCAR_FACCIA: 'icona' } });
const giri = [];
async function giro(text, why = 'nome') {
  const ev = await o.chiedi({ text, why, faccia: 'icona' }), j = ev.findLastIndex((e) => ['web', 'tool', 'mac'].includes(e.t));
  const scritto = (l) => l.filter((e) => e.t === 'testo').map((e) => e.s).join('').trim();
  const g = { text, ev, tutto: scritto(ev), dopo: scritto(ev.slice(j + 1)), cerca: j >= 0, lettera: ev.find((e) => e.t === 'testo' && e.s.trim())?.at, fine: ev.at(-1)?.at, ignora: ev.some((e) => e.t === 'ignore') };
  giri.push(g);
  console.log(`\n· «${text}» (${why})  prima lettera ${g.lettera ?? '-'} s, fine ${g.fine} s, ${parole(g.dopo)} parole${g.ignora ? ', [ignora]' : ''}\n    ${(g.cerca ? g.tutto : g.dopo).replace(/\n/g, '\n    ')}`);
  return g;
}
try {
  const conto = await giro('quanto fa 17 per 23?');
  const cielo = await giro('spiegami perché il cielo è blu');
  const biglietto = await giro('quanto costa il biglietto del Colosseo?');
  const elenco = await giro('dimmi cinque cose da vedere a Genova', 'lettura');
  const altro = await giro('Marta, mi passi il telecomando che cambio canale?', 'lettura');
  const euro = await giro('quanto costa oggi un bitcoin in euro?');
  const apri = await giro('apri Lud');
  const torna = await giro("torna all'icona");
  const ombrello = await giro('mi serve l\'ombrello oggi a Milano?');
  const domani = await giro('e domani?', 'lettura');
  const saluto = await giro('grazie, sei stato bravo', 'lettura');
  const grezzo = o.conversazione().righe.filter((r) => r.type === 'assistant').flatMap((r) => r.message.content);
  const testi = grezzo.filter((c) => c.type === 'text').map((c) => c.text).join('\n§\n'), strumenti = grezzo.filter((c) => c.type === 'tool_use').map((c) => c.name);
  fs.writeFileSync(path.join(uscita, 'grezzo.txt'), testi + '\n\n' + strumenti.join('\n'));
  console.log();
  esito(/391/.test(conto.tutto.split(/[.!\n]/)[0]), 'la risposta secca è la prima frase, in cifre', `«${conto.tutto.split('\n')[0]}»`);
  const cercate = [biglietto, euro].filter((g) => g.cerca);
  esito(cercate.length === 2 && cercate.every((g) => parole(g.dopo) <= 60 && /Fonte: \S+\.\w+\.?$/.test(g.dopo)), 'dopo una ricerca: breve, con la fonte in fondo', cercate.map((g) => `${parole(g.dopo)} parole, «${g.dopo.split('\n').at(-1)}»`).join(' | '));
  const righe = elenco.dopo.split('\n').filter((r) => r.trim());
  esito(righe.length >= 5 && righe.length <= 8 && !righe.some((r) => /^\s*([-•*–]|\d+[.)])/.test(r)), 'un elenco: una cosa per riga, senza trattini', `${righe.length} righe, la più lunga ${Math.max(...righe.map((r) => r.length))} caratteri`);
  esito(/\[\[hud\]\]/i.test(testi) && /\[\[icona\]\]/i.test(testi), '«apri Lud» e «torna all\'icona» mandano i segnali', `«${apri.tutto}» | «${torna.tutto}»`);
  esito(altro.ignora && !altro.tutto, 'una frase non sua mentre Tony legge: [ignora]', altro.tutto.slice(0, 120));
  esito(!/\[\[?\s*(vedi|anim)/i.test(testi) && !strumenti.some((s) => s.includes('mostra_report')), 'niente schede, animazioni né report', strumenti.join(', '));
  const brevi = [conto, cielo, apri, torna, saluto].map((g) => parole(g.tutto)).sort((a, b) => a - b);
  esito(brevi[2] <= 45, 'le risposte normali sono corte', `mediana ${brevi[2]} parole, massimo ${brevi.at(-1)}`);
  const cielo2 = [ombrello, domani].map((g) => {
    const i = g.ev.findIndex((e) => e.t === 'meteo'), t = g.ev[i]?.tessera, dopo = g.ev.slice(i + 1).filter((e) => e.t === 'testo').map((e) => e.s).join('').trim(), frasi = dopo.split(/(?<=[.!?…])\s+/).filter(Boolean);
    return { t, dopo, frasi, ok: i >= 0 && frasi.length >= 1 && frasi.length <= 2 && frasi[0].length <= 30 };
  });
  esito(cielo2.every((c) => c.ok) && cielo2[1].t?.dove.endsWith('domani'), 'il meteo: prima la tessera, poi una frase che sta nel titolo; «e domani?» è domani', cielo2.map((c) => `${c.t ? `${c.t.dato} ${c.t.dove}, «${c.t.titolo}»` : 'niente tessera'} → «${c.dopo}»`).join(' | '));
  const lettere = giri.map((g) => g.lettera).filter(Boolean).sort((a, b) => a - b);
  console.log(`prima lettera: mediana ${lettere[lettere.length >> 1]} s, massimo ${lettere.at(-1)} s (${lettere.length} risposte)`);
} finally {
  fs.writeFileSync(path.join(uscita, 'giri.json'), JSON.stringify(giri, null, 1));
  await o.chiudi();
  console.log(`\n${ok} passati, ${ko} falliti; i giri in ${uscita}`);
  process.exitCode = ko ? 1 : 0;
}
