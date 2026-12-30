// icona.mjs — la mini icona vera (mac/icona) contro un server finto: filtro del nome, risposta scritta, finestra senza nome,
// promemoria, guasti, la Tessera (pagine, dato grande, meteo) e i suoi movimenti: fermi entro 300 ms, senza scatti. Niente microfono,
// niente cervello. Circa 80 s. L'orecchio sta in prove/icona-orecchio.mjs.
//   node prove/icona.mjs [cartella per le foto] [--parte dialogo|tessera]
// Senza --parte le fa insieme, in due processi: circa 45 s.
// La pillola compare davvero in alto sullo schermo mentre gira, 300 punti a sinistra e a destra del centro.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compilaIcona } from '../icona.mjs';
import { isName, unisciSigla } from '../public/nome.js';

const k = process.argv.indexOf('--parte'), parte = k < 0 ? null : process.argv[k + 1];
const foto = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oscar-icona-')), PORTA = parte === 'tessera' ? 4498 : 4497;
if (!parte) {
  const io = fileURLToPath(import.meta.url), fai = (p) => new Promise((ok) => { const c = spawn(process.execPath, [io, ...(foto ? [foto] : []), '--parte', p], { stdio: ['ignore', 'pipe', 'inherit'] }); let t = ''; c.stdout.on('data', (d) => { t += d; }); c.on('close', (codice) => ok({ t, codice })); });
  const r = await Promise.all(['dialogo', 'tessera'].map(fai));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(r.map((x) => x.t.trim()).join('\n'));
  process.exit(r.some((x) => x.codice) ? 1 : 0);
}
if (foto) fs.mkdirSync(foto, { recursive: true });
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
let buone = 0, male = 0;
const prova = (nome, ok, extra = '') => { ok ? buone++ : male++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${nome}${extra ? `  (${extra})` : ''}`); };
const bin = path.join(tmp, 'oscar-icona');
await compilaIcona(bin);

// --- 1. Il filtro: il nome come lo riconosce l'HUD, parola per parola ---
const frasi = ['Oscar, che ore sono?', 'oscar', 'O.S.C.A.R. apri Spotify', 'Osca dimmi', 'Scar cosa fai', 'Oskar ciao', 'Asker vieni', 'toscana è bella', 'ha vinto l\'Oscar', 'oscuro', 'osare', 'Òscar',
  'che ore sono', 'escar', 'mosca', 'Oscar.', 'o s c a r parla', 'Osiris', 'cercami un posto dove', 'e poi', 'è', 'quanto costa il'];
const righe = execFileSync(bin, ['--filtro'], { input: frasi.join('\n') + '\n', encoding: 'utf8' }).trim().split('\n').map((r) => r.split('\t').map((x) => x === 'true'));
const diverse = frasi.filter((f, i) => righe[i][0] !== unisciSigla(f).split(/\s+/).some(isName));
prova('il nome si riconosce come nell\'HUD', !diverse.length, diverse.join(' | ') || `${frasi.length} frasi`);
const filtro = (t) => execFileSync(bin, ['--filtro'], { input: t + '\n', encoding: 'utf8' }).trim().split('\t').map((x) => x === 'true');
prova('frase a metà: «quanto costa il» sì, «è» no', filtro('quanto costa il')[1] && !filtro('è')[1] && !filtro('che ore sono')[1]);
prova('solo stop: «Oscar, fermati» e «basta grazie» sì, «chiudi l\'HUD» e «basta latte?» no',
  filtro('Oscar, fermati')[2] && filtro('basta grazie')[2] && filtro('Oscar chiudi')[2] && !filtro("Oscar chiudi l'HUD")[2] && !filtro('Oscar, basta latte?')[2]);

// --- Il server finto ---
let copione = [], domande = [], correzioni = [], libero = false, dopo = [], stop = 0, log = [], confermati = [], agenda = null, statoGet = [];
let corrente = null;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let corpo = ''; for await (const d of req) corpo += d;
  const b = corpo ? JSON.parse(corpo) : {};
  if (u.pathname === '/api/status') { statoGet.push(Object.fromEntries(u.searchParams)); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ agenda: agenda ? 1 : 0 })); return; }
  if (u.pathname === '/api/log') { log.push(b.line); res.writeHead(204).end(); return; }
  if (u.pathname === '/api/correggi') { correzioni.push(b); if (libero) return void res.writeHead(409).end(); res.writeHead(204).end(); corrente?.(dopo); return; }
  if (u.pathname === '/api/stop') { stop++; res.writeHead(204).end(); return; }
  if (u.pathname === '/api/agenda/conferma') { confermati.push(b); agenda = null; res.writeHead(204).end(); return; }
  if (u.pathname === '/api/ask') {
    domande.push({ ...b, quando: Date.now() });
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    const passi = b.agenda ? [[50, { t: 'say', s: 'Chiama Giulia.' }], [50, { t: 'promemoria', ...agenda }]] : [...copione];
    let altri = null; corrente = (x) => { altri = x; }; // una correzione cambia quello che segue, sullo stesso flusso
    for (let i = 0; i < passi.length || altri; i++) {
      if (altri) { passi.splice(i, passi.length, ...altri); altri = null; }
      const [ms, ev] = passi[i]; for (let k = 0; k < ms && !altri; k += 20) await pausa(20);
      if (altri) { i--; continue; }
      if (res.destroyed) return; res.write(JSON.stringify(ev) + '\n');
    }
    res.end(JSON.stringify({ t: 'done' }) + '\n'); return;
  }
  res.writeHead(404).end();
});
await new Promise((ok) => server.listen(PORTA, '127.0.0.1', ok));

function accendi(...args) {
  const p = spawn(bin, ['--porta', String(PORTA), '--prova', '--sposta', parte === 'tessera' ? '300' : '-300', ...args], { stdio: ['pipe', 'pipe', 'inherit'] });
  let resto = '', attesa = null;
  p.stdout.on('data', (d) => { resto += d; let i; while ((i = resto.indexOf('\n')) >= 0) { attesa?.(JSON.parse(resto.slice(0, i))); attesa = null; resto = resto.slice(i + 1); } });
  const di = (s) => p.stdin.write(s + '\n');
  const leggi = (c) => new Promise((ok) => { attesa = ok; di(c); });
  const stato = () => leggi('stato');
  // Un passaggio: dal primo fotogramma che si muove a quando i bordi stanno a mezzo punto dalla fine, e il buco più lungo fra due
  // fotogrammi. Lo dice il programma a ogni disegno del corpo: è il suo filo principale, non lo schermo
  const moto = async (fai) => {
    di('misura'); await fai(); await pausa(700);
    const r = (await leggi('movimento')).righe, fine = r.at(-1);
    if (r.length < 2) return { ms: 0, buco: 0, n: r.length };
    const u = r.findLastIndex(([, w, h]) => Math.abs(w - fine[1]) > 0.5 || Math.abs(h - fine[2]) > 0.5), t = r.slice(0, u + 2).map((x) => x[0] * 1000);
    return { ms: Math.round((t.at(-1) - t[0])), buco: Math.round(Math.max(...t.slice(1).map((x, i) => x - t[i]))), n: t.length };
  };
  return { p, di, stato, moto, async fino(cond, ms = 4000) { const t0 = Date.now(); let s; do { s = await stato(); if (cond(s)) return s; await pausa(30); } while (Date.now() - t0 < ms); return s; },
    async foto(n) { if (foto) { await pausa(260); di(`foto ${path.join(foto, n + '.png')}`); await pausa(120); } } };
}

try {
  const o = accendi();
  let s = await o.fino((x) => x.davanti), n;
  if (parte === 'dialogo') {
  prova('a riposo: un puntino in alto, senza prendere il fuoco', s.davanti && !s.attiva && s.forma === 'puntino' && s.riquadro[2] < 45 && s.riquadro[3] < 45, `${s.riquadro[2]}×${s.riquadro[3]} punti`);
  await o.foto('1-riposo');
  o.di('parziale quanto costa il biglietto'); s = await o.stato();
  prova('una frase senza nome non compare', s.parziale === '');
  o.di('parziale Oscar, quanto costa il biglietto del Colosseo'); s = await o.stato();
  prova('col nome compare mentre la dici', s.parziale.includes('Colosseo'));
  await o.foto('2-ascolta');

  // Risposta con una ricerca: l'annuncio sparisce quando arriva il risultato
  copione = [[150, { t: 'testo', s: 'Controllo ' }], [60, { t: 'testo', s: 'il prezzo.' }], [100, { t: 'web', name: 'ricerca', detail: '' }], [900, { t: 'web', name: 'pagina', detail: 'colosseo.it' }],
    [300, { t: 'testo', s: '\n\n' }], [50, { t: 'testo', s: '18 €, ' }], [80, { t: 'testo', s: 'intero.' }], [80, { t: 'testo', s: ' Vale 24 ore, con Foro Romano e Palatino.\nFonte: colosseo.it' }], [400, { t: 'say', s: 'x' }]];
  o.di('frase Oscar, quanto costa il biglietto del Colosseo?');
  s = await o.fino((x) => x.risposta !== '');
  prova('la prima lettera arriva subito, non a frase finita', s.risposta.startsWith('Controllo') && s.risposta.length < 12, JSON.stringify(s.risposta));
  s = await o.fino((x) => x.attivita === 'Cerco in rete'); await o.foto('3-cerca');
  prova('la pillola dice cosa fa, con le parole dell\'annuncio, senza aprire la tessera', s.lavora && s.forma === 'pillola' && s.scritta === 'Controllo il prezzo', `${s.forma}, «${s.scritta}»`);
  s = await o.fino((x) => x.attivita.startsWith('Leggo')); prova('poi quale pagina legge', s.scritta === 'Leggo colosseo.it', s.scritta);
  s = await o.fino((x) => x.risposta.startsWith('18'));
  prova('il risultato prende il posto dell\'annuncio', s.risposta.startsWith('18 €') && !s.risposta.includes('Controllo'));
  s = await o.fino((x) => !x.lavora);
  prova('finita: puoi parlare senza nome', s.finestra && s.visibile && s.risposta.endsWith('colosseo.it'));
  prova('la domanda arriva senza nome, col perché e la faccia', domande.at(-1).text === 'quanto costa il biglietto del Colosseo?' && domande.at(-1).why === 'nome' && domande.at(-1).faccia === 'icona', domande.at(-1).text);
  await o.foto('4-risponde');
  prova('la tessera: il dato in grande, il resto sotto, la fonte nel piede', s.forma === 'tessera' && s.corpo.join() === '232,144' && s.foglio[0] === '18 €' && s.foglio[2].startsWith('Intero. Vale 24 ore') && s.foglio[3] === 'colosseo.it' && s.pagine === 1, JSON.stringify(s.foglio));
  prova('attorno al puntino si clicca quello che c\'è sotto', !s.clicVuoto && s.clicPieno);

  // La risposta nuova sostituisce la vecchia, che intanto si spegne
  copione = [[500, { t: 'testo', s: 'Alle 9.' }]]; await pausa(1100); // la frase di prova comincia un secondo fa
  o.di('frase e a che ora apre?'); await pausa(150); s = await o.stato();
  prova('senza nome, mentre leggi: passa', domande.at(-1).why === 'lettura' && s.vecchia && s.risposta.startsWith('18'));
  s = await o.fino((x) => !x.lavora);
  prova('la risposta nuova sostituisce la vecchia', s.risposta === 'Alle 9.');

  // [ignora]: la risposta di prima resta, e la finestra si chiude
  copione = [[100, { t: 'ignore' }]]; await pausa(1100);
  o.di('frase passami il sale'); await pausa(400); s = await o.stato();
  prova('[ignora]: resta la risposta di prima, e la finestra si chiude', s.risposta === 'Alle 9.' && !s.vecchia && !s.finestra);
  n = domande.length; o.di('frase passami anche il pepe'); await pausa(200);
  prova('finestra chiusa: senza nome non passa più', domande.length === n);

  // Mentre lavora
  copione = [[100, { t: 'testo', s: 'Cerco i ristoranti.' }], [50, { t: 'web', name: 'ricerca', detail: '' }], [20000, { t: 'testo', s: 'Tardi.' }]];
  dopo = [[300, { t: 'corretta' }], [200, { t: 'testo', s: 'Passo a quelli di pesce.' }], [50, { t: 'web', name: 'ricerca', detail: '' }], [700, { t: 'testo', s: 'Da Soho, a Genova.' }]];
  o.di('frase Oscar, cercami un ristorante'); s = await o.fino((x) => x.attivita === 'Cerco in rete');
  prova('mentre lavora, per 15 s puoi aggiungere qualcosa senza nome', s.lavora && s.finestra); await o.foto('5-lavora-e-ascolta');
  n = domande.length; o.di('parziale di pesce a Genova'); s = await o.stato(); prova('e vedi quello che dici', s.parziale === 'di pesce a Genova');
  o.di('frase di pesce a Genova'); s = await o.fino((x) => x.attivita === 'Ti ho sentito'); await pausa(80);
  prova('la correzione entra nel lavoro in corso, senza una domanda nuova', s.lavora && correzioni.length === 1 && correzioni[0].text === 'di pesce a Genova' && correzioni[0].why === 'lavoro' && domande.length === n);
  s = await o.fino((x) => x.attivita === 'Correggo'); prova('quando il cervello l\'ha letta lo dice, e il testo di prima si spegne', s.attivita === 'Correggo' && s.vecchia);
  s = await o.fino((x) => x.risposta.startsWith('Passo')); prova('la conferma prende il posto dell\'annuncio', s.risposta === 'Passo a quelli di pesce.' && !s.vecchia);
  s = await o.fino((x) => !x.lavora); prova('e la risposta corretta chiude il lavoro', s.risposta === 'Da Soho, a Genova.');
  libero = true; copione = [[1500, { t: 'testo', s: 'Uno.' }]]; o.di('frase Oscar, cerca'); await pausa(200); n = domande.length; copione = [[50, { t: 'testo', s: 'Due.' }]];
  o.di('frase Oscar, anzi no, cerca altro'); s = await o.fino((x) => !x.lavora); libero = false;
  prova('se nel frattempo aveva finito, diventa una domanda: niente si perde', domande.length === n + 1 && domande.at(-1).text === 'anzi no, cerca altro' && domande.at(-1).why === 'nome' && s.risposta === 'Due.');
  copione = [[40000, { t: 'testo', s: 'Tardi.' }]]; n = correzioni.length;
  o.di('frase Oscar, fai una cosa lunga'); await pausa(16500); s = await o.stato(); o.di('frase e adesso la pubblicità'); await pausa(200);
  prova('dopo 15 s senza nome non passa più', !s.finestra && correzioni.length === n);
  o.di('frase Oscar, falla più corta'); await pausa(200);
  prova('col nome sempre', correzioni.length === n + 1 && correzioni.at(-1).why === 'nome');
  n = stop; o.di('frase Oscar, fermati'); await pausa(200); s = await o.stato();
  prova('«Oscar, fermati» lo ferma', stop === n + 1 && !s.lavora);
  n = domande.length; o.di('frase Oscar'); await pausa(100); o.di('frase che ore sono'); await pausa(200);
  prova('solo «Oscar», poi la domanda: passa come chiamata', domande.length === n + 1 && domande.at(-1).text === 'che ore sono' && domande.at(-1).why === 'nome');
  o.di('ferma'); await pausa(100);
  n = domande.length; for (let i = 0; i < 3; i++) o.di('frase Oscar, prova.'); await pausa(200); s = await o.stato();
  prova('«Oscar, prova» conta senza disturbare il cervello', s.risposta === 'Sentito 3 volte.' && domande.length === n);
  copione = [[60, { t: 'mac', name: 'schermo', detail: '' }], [300, { t: 'mac', name: 'clic', detail: '' }], [1800, { t: 'testo', s: 'Fatto.' }]];
  o.di('frase Oscar, clicca lì'); await pausa(250); const nascosta = !(await o.stato()).davanti; s = await o.fino((x) => !x.lavora);
  prova('si toglie di mezzo mentre guarda lo schermo e clicca, poi torna', nascosta && s.davanti);
  copione = [[50, { t: 'testo', s: 'Cinque cose da non perdere a Genova.\n' + Array.from({ length: 30 }, (_, i) => `Riga ${i + 1}, un posto qualunque del centro storico`).join('\n') }]];
  o.di('frase Oscar, elenca'); s = await o.fino((x) => !x.lavora); s = await o.stato();
  prova('una risposta lunghissima sta nella stessa tessera, a pagine', s.riquadro[3] < 190 && s.corpo[1] === 144 && s.pagine > 5, `alta ${s.riquadro[3]} punti, ${s.pagine} pagine`); await o.foto('6-lunga');
  await pausa(300); o.di('clic 0 100'); s = await o.fino((x) => x.pagina === 1, 1000); await pausa(300); await o.foto('6-lunga-2'); prova('un clic sul testo passa alla pagina dopo', s.pagina === 1);
  o.di('clic 0 16'); s = await o.fino((x) => x.riquadro[3] < 45);
  prova('un clic sul puntino la chiude, e torna un puntino', !s.visibile && s.riquadro[3] < 45);
  await pausa(300); o.di('clic 0 16'); s = await o.fino((x) => x.visibile, 1000); prova('un altro la riapre', s.visibile); o.di('chiudi');
  copione = [[8000, { t: 'testo', s: 'Tardi.' }]]; n = stop; o.di('frase Oscar, cerca'); await pausa(400); s = await o.stato(); o.di(`clic ${s.corpo[0] / 2 - 21} 47`); s = await o.fino((x) => !x.lavora, 1500); await pausa(200);
  prova('il quadratino lo ferma', !s.lavora && stop === n + 1);

  } else {
  // Il meteo
  const tessera = { dato: '5°', dove: 'Milano', titolo: 'Pioggia dalle 11', icona: 'cloud', attenzione: false, colonne: [['Ora', 'cloud', '5°'], ['12', 'cloud.rain', '6°'], ['15', 'cloud.rain', '7°'], ['18', 'cloud.rain', '6°'], ['21', 'moon.stars', '5°']].map(([nome, icona, testo], i) => ({ nome, icona, testo, accesa: !i })) };
  copione = [[60, { t: 'testo', s: 'Guardo il cielo.' }], [200, { t: 'mac', name: 'mostra_meteo', detail: 'Milano' }], [500, { t: 'meteo', tessera }], [700, { t: 'testo', s: 'Sì, ' }], [100, { t: 'testo', s: 'dalle 11.' }]];
  o.di('frase Oscar, mi serve l\'ombrello?'); s = await o.fino((x) => x.meteo !== '');
  prova('il meteo compare prima delle parole', s.forma === 'tessera' && s.risposta === '' && s.pagine === 1 && s.lavora); await o.foto('10-meteo-subito');
  s = await o.fino((x) => !x.lavora); await pausa(250); await o.foto('11-meteo');
  prova('la frase del cervello prende il posto del titolo, senza una pagina in più', s.titolo === 'Sì, dalle 11' && s.pagine === 1 && s.meteo === 'Pioggia dalle 11', `«${s.titolo}», ${s.pagine} pagine`);
  copione = [[60, { t: 'meteo', tessera: { ...tessera, titolo: 'Raffiche a 74 km/h alle 17', attenzione: true } }], [100, { t: 'testo', s: 'Tira vento forte dal pomeriggio. Meglio la metro.' }]];
  o.di('frase Oscar, che tempo fa?'); s = await o.fino((x) => !x.lavora); await pausa(250); await o.foto('12-meteo-avviso');
  prova('una frase troppo lunga per il titolo va nella pagina dopo, e l\'avviso resta', s.titolo.startsWith('Raffiche') && s.avviso === '' && s.pagine === 2 && s.foglio[1] === 'Tira vento forte dal pomeriggio.', `«${s.titolo}», ${s.pagine} pagine`);
  copione[1] = [100, { t: 'testo', s: 'Sì, portalo. ' }]; o.di('frase Oscar, mi serve l\'ombrello?'); await pausa(100); s = await o.fino((x) => !x.lavora); await pausa(250); await o.foto('12-meteo-avviso-2');
  prova('una frase breve risponde nel titolo, e l\'avviso scende sotto', s.titolo === 'Sì, portalo' && s.avviso.startsWith('Raffiche') && s.pagine === 1, `«${s.titolo}» / «${s.avviso}»`);
  copione[1] = [100, { t: 'testo', s: 'Raffiche forti, copriti.' }]; o.di('frase Oscar, fa freddo?'); await pausa(100); s = await o.fino((x) => !x.lavora);
  prova('se la frase nomina già l\'avviso, non lo ripete', s.titolo === 'Raffiche forti, copriti' && s.avviso === '');
  copione = [[100, { t: 'testo', s: 'Prego, figurati.' }]]; o.di('frase Oscar, grazie'); s = await o.fino((x) => !x.lavora);
  prova('la risposta dopo toglie il meteo', s.meteo === '' && s.foglio[1] === 'Prego, figurati.' && s.pagine === 1);

  // I movimenti, nell'icona vera
  o.di('chiudi'); await pausa(500);
  copione = [[600, { t: 'vivo' }], [900, { t: 'testo', s: 'Il treno parte alle 18:20 dal binario 4 della stazione centrale.' }], [900, { t: 'say', s: 'x' }]];
  const passi = [['ascolto', () => o.di('parziale Oscar, a che ora parte')], ['parole che arrivano', () => o.di('parziale Oscar, a che ora parte il treno per Genova')], ['lavoro', () => o.di('frase Oscar, a che ora parte il treno per Genova?')],
    ['risposta', () => o.fino((x) => x.risposta.startsWith('Il treno'), 3000)], ['fine del lavoro', () => o.fino((x) => !x.lavora, 3000)], ['chiusura', () => o.di('chiudi')], ['riapertura', () => o.di('riapri')], ['chiusura di nuovo', () => o.di('chiudi')]];
  const moti = []; for (const [nome, fai] of passi) moti.push([nome, await o.moto(fai)]);
  prova('ogni passaggio è fermo entro 300 ms', moti.every(([n, m]) => (m.ms > 0 || n === 'fine del lavoro') && m.ms < 300), moti.map(([n, m]) => `${n} ${m.ms}`).join(', '));
  prova('senza scatti: mai due fotogrammi saltati di fila', moti.every(([, m]) => m.buco < 50), moti.map(([, m]) => m.buco).join(', ') + ' ms il buco più lungo');
  s = await o.stato(); prova('ogni segno di vita del cervello dà un colpetto al puntino', s.colpi > 0, `${s.colpi} colpi`);

  // Promemoria
  agenda = { id: 7, gettone: 'g7', cosa: 'x', risposta: 'Sono le 18: chiama Giulia.', rileggi: false };
  s = await o.fino((x) => x.promemoria.length === 1, 8000); await o.foto('7-promemoria');
  prova('il promemoria compare da solo', s.promemoria[0] === 'Sono le 18: chiama Giulia.');
  await pausa(600);
  prova('la ricevuta parte dopo averlo mostrato', confermati.length === 1 && confermati[0].id === 7 && confermati[0].gettone === 'g7');
  copione = [[50, { t: 'testo', s: 'Le 18:02.' }]]; o.di('frase Oscar, che ore sono?'); s = await o.fino((x) => !x.lavora && x.risposta === 'Le 18:02.');
  prova('e resta lì mentre fai altro, finché lo spunti', s.promemoria.length === 1); await o.foto('8-promemoria-e-risposta');
  o.di('spunta'); s = await o.stato(); prova('spuntato, sparisce', !s.promemoria.length);
  prova('dice al server che è viva', statoGet.length > 1 && statoGet.every((x) => x.icona === '1'));
  }
  prova('nel registro mai le frasi', !log.some((l) => /Colosseo|sale|Genova|Giulia/i.test(l)), `${log.length} righe`);

  if (parte === 'tessera') {
  // CPU a riposo e mentre lavora
  o.di('chiudi'); await pausa(1500);
  const cpu = () => { const [m, x] = execFileSync('/bin/ps', ['-o', 'cputime=', '-p', String(o.p.pid)], { encoding: 'utf8' }).trim().split(':'); return m * 60 + +x; };
  const c0 = cpu(); await pausa(8000); const uso = (cpu() - c0) / 8 * 100;
  prova('a riposo il disegno non costa', uso < 1, `${uso.toFixed(1)}% di un core, senza orecchio`);
  copione = Array.from({ length: 8 }, () => [1200, { t: 'vivo' }]); o.di('frase Oscar, pensaci bene'); await pausa(500);
  const c1 = cpu(); await pausa(7000); const usoL = (cpu() - c1) / 7 * 100; await o.foto('13-lavora'); o.di('ferma');
  prova('e nemmeno mentre il cervello pensa, col puntino che batte', usoL < 8, `${usoL.toFixed(1)}% di un core`);

  server.close(); server.closeAllConnections();
  s = await o.fino((x) => x.guasto !== '', 14000); await o.foto('9-server-perso');
  prova('server perso: lo dice', s.guasto === 'Il server non risponde');
  }
  const uscita = new Promise((ok) => o.p.on('exit', ok)); o.p.stdin.end();
  prova('morto il server, l\'icona se ne va da sola', await Promise.race([uscita.then(() => true), pausa(3000).then(() => false)]));
} finally {
  server.close(); fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${buone} su ${buone + male}`);
process.exit(male ? 1 : 0);
