// Il cervello di O.S.C.A.R.: un solo processo Claude Code sempre acceso (stream-json in ingresso e in uscita).
// Niente avvio a ogni domanda: dalla seconda in poi il primo testo arriva in circa un secondo invece di tre.
// Una domanda nuova interrompe quella in corso (control_request interrupt) senza uccidere il processo; una correzione invece
// entra nel lavoro in corso (correggi).
import { indirizzi } from './schede.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Segnali che O.S.C.A.R. scrive nel testo e che non vanno letti ad alta voce:
//   [ignora]        la frase non era per lui: nessuna risposta
//   [[mostra]]      compito complesso: apri il pannello del browser nell'HUD
//   [anim: words]   animazione che spiega (Wikimedia Commons), che il server fa diventare una scheda
//   [[vedi: nome | cos'è | numeri | fonte sito]]   una scheda nell'HUD, legata alla frase che la nomina (schede.mjs)
//   [[hud]] [[icona]]   Tony vuole l'HUD a schermo intero, o tornare alla mini icona (server.mjs, apriFaccia)
//   [[pensa]]       compito complesso: il server lo rilancia subito con l'effort alto (server.mjs, /api/ask)
const TAG = /\[\[?\s*([a-zà-ù]+)\s*(?::\s*([^\]]*?))?\s*\]\]?/gi;
// Il segnaposto di una scheda nel parlato: un carattere che nessuno scrive. Una frase finisce anche se dopo il punto c'è lui.
const SCHEDA = '\u0007';
// Strumenti che leggono e basta: troncarli non lascia niente a metà
const LEGGE = new Set(['WebSearch', 'WebFetch', 'Read', 'Glob', 'Grep']);
const FRASE_PRIMA = /^([\s\S]{2,}?[.!?…])((?:\s|\u0007)+)/, FRASE_DOPO = /^([\s\S]{8,}?[.!?…])((?:\s|\u0007)+)/;

// Dopo un riavvio di O.S.C.A.R. riprendo la conversazione di prima, se l'ultima risposta è di meno di 2 ore fa:
// riaprendo l'HUD poco dopo, "e il secondo film che mi hai detto?" ha ancora senso. Più in là vale la memoria.
const RESUME_MS = 2 * 3600_000;

// effort: quello di --effort negli args. Ogni domanda può chiederne un altro: lo cambio prima del turno con
// apply_flag_settings, che non costa la cache (misurato il 12/11). Dentro un turno già partito invece non vale:
// l'effort si fissa all'inizio del turno, e un cambio a metà conta solo dal turno dopo.
// impronta: della persona passata con --append-system-prompt. Claude Code registra il prompt di sistema al primo messaggio di
// una conversazione e ogni ripresa riusa quello (--system-prompt-snapshot, attivo di base; provato il 22/11): con una persona
// cambiata, riprendere vorrebbe dire continuare con quella vecchia. Allora si apre una conversazione nuova.
export function createBrain({ cwd, args, sessionFile, effort = null, impronta = null, onLog = () => {},
  avvisoMs = 45_000, inattivoMs = 180_000, strumentoMs = 420_000, interruzioneMs = 4000, terminaMs = 2000 }) {
  let effortOra = effort, contesto = 0, battito = 0;
  let child = null, buf = '', stderr = '';
  let turn = null;          // turno in corso
  let waiting = null;       // domanda da mandare appena il turno interrotto si chiude
  let respawnTimer = 0;

  let bornAt = 0, fails = 0;
  let sessionId = null, resume = true; // se il processo muore riparte nella stessa conversazione (tranne dopo un reset)
  try {
    const s = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    if (Date.now() - s.at < RESUME_MS) {
      if (impronta && s.impronta !== impronta) onLog('[cervello] la persona è cambiata: comincio una conversazione nuova');
      else sessionId = s.id;
    }
  } catch {}
  const saveSession = () => { try { fs.writeFileSync(sessionFile, JSON.stringify({ id: sessionId, at: Date.now(), impronta })); } catch {} };
  function start() {
    if (child) return;
    bornAt = Date.now();
    effortOra = effort; // un processo nuovo riparte da quello di --effort
    const extra = resume && sessionId ? ['--resume', sessionId] : [];
    if (extra.length) onLog('[cervello] riprendo la conversazione di prima');
    const c = spawn('claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--include-partial-messages', '--replay-user-messages', ...extra, ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    child = c;
    resume = true;
    buf = ''; stderr = '';
    c.stdout.on('data', (d) => { if (child === c && !c.uccisoDaMe) onData(d); });
    c.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    c.stdin.on('error', () => {}); // EPIPE se il processo è appena morto: non deve far cadere il server
    let gone = false;
    const died = (why) => { // 'exit' oppure, se il programma non parte proprio, solo 'error' + 'close'
      if (gone) return; gone = true;
      onLog(`[cervello] fermo (${why}) ${stderr.trim().slice(-300)}`);
      if (child === c) child = null;
      // Ucciso da me per un'interruzione lenta: non è la conversazione rotta, e si riprende sempre. Il 17/11 sera tre domande
      // in 11 s hanno fatto uccidere due volte il cervello, la seconda mentre ripartiva: contato come «morto subito», ha
      // aperto una conversazione nuova e perso quella della sera (20 domande).
      const quick = Date.now() - bornAt < 20000 && !c.uccisoDaMe;
      // Ripreso e morto subito (conversazione sparita o rovinata): riparto da una nuova, se no riproverei la stessa all'infinito
      if (quick && extra.length && sessionId) { onLog('[cervello] non riesco a riprendere la conversazione: ne apro una nuova'); sessionId = null; }
      fails = quick ? fails + 1 : 0; // se muore appena nato, aspetto sempre di più (prima di endTurn, che può farlo ripartire)
      if (turn) endTurn({ error: 'Il cervello si è fermato.' });
      clearTimeout(respawnTimer);
      if (!child && !c.chiusura) respawnTimer = setTimeout(start, Math.min(60000, 1500 * 2 ** fails));
    };
    c.on('error', (e) => died(e.message));
    c.on('exit', (code, signal) => died(code ?? signal));
    c.on('close', (code) => died(`chiuso ${code}`));
  }

  const send = (o) => { try { child?.stdin.write(JSON.stringify(o) + '\n'); } catch {} };

  function onData(chunk) {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      if (o.session_id) sessionId = o.session_id;
      if (!turn || ((turn.interrupted || turn.daMandare) && o.type !== 'result')) continue;
      if (o.isReplay && turn.coda.delete(o.uuid)) turn.emit({ t: 'corretta' }); // la correzione è entrata: da qui il cervello ne tiene conto
      // keep_alive e conferme dei comandi di controllo provano solo che il processo è vivo.
      // Gli strumenti possono tacere a lungo (anche compilazione Swift + azione sul Mac).
      const tipo = o.event?.type;
      // quanto è lunga la conversazione: i token che il modello ha letto nell'ultima chiamata (nuovi, dalla cache e scritti in
      // cache). Lo mostra l'HUD; l'uso sommato del «result» conterebbe più volte lo stesso contesto nei turni con gli strumenti
      const u = tipo === 'message_start' ? o.event.message?.usage : null;
      if (u) contesto = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      const progresso = o.type === 'stream_event' && (tipo?.startsWith('content_block_') || tipo?.startsWith('message_'));
      if (progresso || o.type === 'assistant' || o.type === 'user') {
        if (tipo === 'message_start') { turn.strumenti.clear(); turn.inMano.clear(); turn.scrive = false; } // nuovo messaggio del modello dopo i risultati
        const blocchi = o.message?.content;
        for (const blocco of (Array.isArray(blocchi) ? blocchi : [o.event?.content_block])) {
          if (blocco?.type === 'tool_use') turn.strumenti.add(blocco.id);
          if (blocco?.type === 'tool_result') {
            turn.strumenti.delete(blocco.tool_use_id); turn.inMano.delete(blocco.tool_use_id);
            // gli indirizzi letti (risultati di WebSearch e WebFetch): il server tiene la fonte di una scheda solo se è fra questi
            const lette = indirizzi(JSON.stringify(blocco.content ?? ''));
            if (lette.length) turn.emit({ t: 'fonti', indirizzi: lette });
          }
        }
        sorveglia();
        // Il battito per la mini icona, al massimo uno al secondo: pensa o scrive un comando. Il testo si vede già da solo
        if (progresso && o.event.delta?.type !== 'text_delta' && Date.now() - battito > 1000) { battito = Date.now(); turn.emit({ t: 'vivo' }); }
      }
      if (o.type === 'stream_event') {
        const e = o.event;
        if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { turn.text += e.delta.text; speakable(false); }
        if (e.type === 'content_block_stop') { speakable(true); turn.text += '\n\n'; } // «Guardo subito.» e il risultato dopo la ricerca: due paragrafi, non una parola sola
      } else if (o.type === 'assistant') {
        for (const c of o.message?.content || []) if (c.type === 'tool_use') { turn.inMano.set(c.id, c.name); toolEvent(c); }
      } else if (o.type === 'result') {
        if (turn.interrupted) endTurn();
        else if (turn.daMandare) riparti();
        else if (turn.coda.size) sorveglia(); // arrivata a risposta già finita: Claude Code la apre da solo come turno nuovo
        else endTurn(o.is_error && !turn.interrupted ? { error: 'Ho perso il filo.' } : {});
      }
    }
  }

  // Testo → frasi da dire. I segnali tra parentesi quadre diventano eventi e spariscono dal parlato.
  function speakable(all) {
    const T = turn;
    if (T.ignored) return;
    let text = T.text.slice(T.used);
    let open = text.lastIndexOf('['); const close = text.lastIndexOf(']');
    if (open > 0 && text[open - 1] === '[') open--; // [[mostra]] spezzato a metà tra due pezzi
    const hold = !all && open > close ? text.slice(open) : ''; // segnale non ancora chiuso: aspetto
    if (hold) text = text.slice(0, open);
    T.used += text.length;
    text = text.replace(TAG, (_, name, arg) => {
      const n = name.toLowerCase();
      if (n === 'ignora' && !T.spoke && !T.corretto) { T.ignored = true; T.emit({ t: 'ignore' }); }
      else if (n === 'mostra') T.emit({ t: 'show' });
      else if (n === 'pensa') T.emit({ t: 'pensa' });
      else if (n === 'hud' || n === 'icona') T.emit({ t: 'hud', apri: n === 'hud' });
      else if (n === 'anim' && arg) T.emit({ t: 'media', kind: n, q: arg.trim() });
      // la scheda resta nel testo come segnaposto, al suo posto fra le frasi: parte subito dopo la frase che la contiene o
      // la precede. Emessa qui, prima delle frasi dello stesso pezzo, dopo una ricerca (testo tutto insieme) finirebbe
      // legata alla frase sbagliata
      else if (n === 'vedi' && arg) { T.schede.push(arg); return ` ${SCHEDA} `; }
      return ' ';
    }).replace(/[*_#`>\[\]]/g, '');
    if (T.ignored) return;
    const scritto = text.replaceAll(SCHEDA, '');
    if (scritto.trim()) T.scrive = true;
    if (scritto) T.emit({ t: 'testo', s: scritto }); // per l'icona: il testo mentre nasce, mezzo secondo prima della prima frase intera
    T.speech += text;
    // La prima frase parte anche se è cortissima ("Certo!"), così la voce comincia subito;
    // dopo, le frasi sotto gli 8 caratteri si uniscono alla successiva invece di bloccare tutto
    let m;
    // Un segnaposto in testa, prima di ogni parola, è di una frase già partita: col testo a pezzi la frase parte appena arriva
    // il punto, e il segnale arriva dopo. Senza questo la scheda finiva legata alla frase successiva (prove/schede.mjs).
    const testa = () => { const t = T.speech.match(/^[\s\u0007]+/); if (T.spoke && t?.[0].includes(SCHEDA)) { schede(t[0]); T.speech = T.speech.slice(t[0].length); } };
    testa();
    while ((m = T.speech.match(T.spoke ? FRASE_DOPO : FRASE_PRIMA))) {
      say(m[1]); schede(m[0]);
      T.speech = T.speech.slice(m[0].length);
      testa();
    }
    if (all && T.speech.trim()) { say(T.speech); schede(T.speech); T.speech = ''; } // una scheda in fondo va con l'ultima frase
  }
  function schede(pezzo) { // una per segnaposto, nell'ordine in cui le ha scritte
    for (let k = pezzo.split(SCHEDA).length - 1; k > 0 && turn.schede.length; k--) turn.emit({ t: 'vedi', arg: turn.schede.shift() });
  }
  function say(s) {
    const clean = s.replaceAll(SCHEDA, ' ').replace(/\s+/g, ' ').replace(/ ([,;:.!?…])/g, '$1').trim(); // «Marin [[vedi]], al porto»
    if (!clean) return;
    turn.spoke = true;
    turn.emit({ t: 'say', s: clean });
  }

  function toolEvent(c) {
    const T = turn;
    if (c.name.startsWith('mcp__playwright__')) {
      const name = c.name.replace('mcp__playwright__browser_', '');
      let detail = '';
      if (c.input?.url) { try { detail = new URL(c.input.url).hostname.replace(/^www\./, ''); } catch {} }
      // il nome dell'elemento («Data», «Cerca»), non il testo scritto: sullo schermo c'è già la pagina
      else if (typeof c.input?.element === 'string') detail = c.input.element.replace(/\s+/g, ' ').trim().slice(0, 40);
      else if (name === 'press_key' && typeof c.input?.key === 'string') detail = c.input.key.slice(0, 20);
      T.browserActions++;
      T.emit({ t: 'tool', name, detail });
      // Rete di sicurezza: se O.S.C.A.R. non ha detto [[mostra]] ma sta facendo una ricerca lunga, il pannello si apre lo stesso
      if (T.browserActions === 4) T.emit({ t: 'show' });
    } else if (c.name === 'mcp__mac__mostra_report') { // il report va all'HUD così com'è: lo strumento serve solo a dargli una forma
      T.emit({ t: 'report', titolo: c.input?.titolo, blocchi: c.input?.blocchi });
    } else if (c.name.startsWith('mcp__mac__')) {
      T.emit({ t: 'mac', name: c.name.replace('mcp__mac__', ''), detail: String(c.input?.nome || c.input?.luogo || '').slice(0, 40) });
    } else if (c.name === 'WebSearch' || c.name === 'WebFetch') {
      // Ricerche senza browser: non contano come azioni del browser, quindi non aprono il pannello e non chiudono
      // l'ologramma. Nell'HUD e nei registri solo il nome del sito di una pagina, mai le parole cercate.
      let detail = '';
      if (c.name === 'WebFetch') { try { detail = new URL(c.input?.url).hostname.replace(/^www\./, '').slice(0, 60); } catch {} }
      T.emit({ t: 'web', name: c.name === 'WebSearch' ? 'ricerca' : 'pagina', detail });
    } else { // file: nell'HUD solo il nome, mai il contenuto
      const f = c.input?.file_path || c.input?.path || c.input?.pattern || '';
      T.emit({ t: 'file', name: c.name, detail: path.basename(String(f)) });
    }
  }

  function endTurn({ error } = {}) {
    const T = turn;
    if (!T) return;
    clearTimeout(T.avviso); clearTimeout(T.scadenza); clearTimeout(T.stopTimer);
    if (T.inAttesa) T.emit({ t: 'attesa', attiva: false });
    if (!T.ignored && !T.interrupted) speakable(true);
    if (error && !T.interrupted) T.emit({ t: 'error', s: error });
    if (sessionFile && sessionId) saveSession(); // anche l'ora dell'ultima risposta: dice se dopo un riavvio vale la pena riprenderla
    turn = null;
    T.resolve({ interrotto: T.interrupted || Boolean(error) });
    if (waiting) { const w = waiting; waiting = null; begin(w); }
  }

  function begin(w) {
    start();
    if (w.effort && w.effort !== effortOra) {
      send({ type: 'control_request', request_id: `effort-${Date.now()}`, request: { subtype: 'apply_flag_settings', settings: { effortLevel: w.effort } } });
      effortOra = w.effort;
    }
    turn = { emit: w.onEvent, resolve: w.resolve, text: '', used: 0, speech: '', spoke: false, ignored: false, interrupted: false, browserActions: 0, strumenti: new Set(), schede: [],
      inMano: new Map(), scrive: false, coda: new Set(), daMandare: '', corretto: false }; // inMano: strumenti in esecuzione; strumenti conta anche quelli che sta ancora scrivendo
    sorveglia();
    send({ type: 'user', message: { role: 'user', content: w.text } });
  }

  function sorveglia() {
    const T = turn;
    clearTimeout(T.avviso); clearTimeout(T.scadenza);
    if (T.inAttesa) { T.inAttesa = false; T.emit({ t: 'attesa', attiva: false }); }
    T.avviso = setTimeout(() => {
      T.inAttesa = true;
      T.emit({ t: 'attesa', attiva: true });
    }, avvisoMs);
    T.scadenza = setTimeout(() => {
      onLog('[cervello] turno senza progressi: interrompo');
      T.emit({ t: 'error', causa: 'inattivo', s: 'Ho interrotto la richiesta per inattività. Puoi farmi una nuova domanda.' });
      interrupt();
    }, T.strumenti.size ? strumentoMs : inattivoMs);
  }

  // Una domanda nuova: se ce n'è una in corso la interrompo, poi parto appena il processo ha chiuso il turno
  // Si risolve con { interrotto }: vero anche se la domanda non è mai partita perché ne è arrivata un'altra.
  function ask(text, onEvent, { effort: chiesto } = {}) {
    return new Promise((resolve) => {
      const w = { text, onEvent, resolve, effort: chiesto };
      if (waiting) { waiting.resolve({ interrotto: true }); waiting = w; return; }
      if (!turn) return begin(w);
      waiting = w;
      interrupt();
    });
  }

  // Tony gli parla mentre lavora (richiesta del 30/12). Un'azione in mano (un clic, un file, Blender) non si tronca: la correzione
  // si accoda, e Claude Code la legge appena l'azione finisce. Se invece pensa, scrive o cerca, aspettare è tempo buttato (una
  // ricerca che non serve più teneva la correzione ferma 5–12 s): il turno si ferma, in 0,1 s, e riparte dalla correzione con in
  // mente tutto quello che ha già fatto. subito = false (una frase senza nome, forse la TV) non tronca né ricerche né una risposta
  // che si sta scrivendo. Falso se non c'è un lavoro da correggere.
  function correggi(text, { subito = true } = {}) {
    const T = turn;
    if (!T || T.interrupted || T.ignored) return false;
    T.corretto = true;
    if (T.daMandare) T.daMandare += `\n${text}`;
    else if ([...T.inMano.values()].some((n) => !LEGGE.has(n)) || (!subito && (T.inMano.size || T.scrive))) accoda(text);
    else { T.daMandare = text; ferma(T); }
    return true;
  }
  function accoda(text) {
    const uuid = randomUUID();
    turn.coda.add(uuid);
    send({ type: 'user', message: { role: 'user', content: text }, uuid });
  }
  function riparti() {
    const T = turn;
    clearTimeout(T.stopTimer);
    T.used = T.text.length; T.speech = ''; T.schede = []; T.strumenti.clear(); T.inMano.clear(); T.scrive = false; // la frase a metà non serve più
    const text = T.daMandare;
    T.daMandare = '';
    accoda(text);
    sorveglia();
  }

  function interrupt() {
    if (!turn || turn.interrupted) return;
    turn.interrupted = true;
    // Una correzione ancora in coda ripartirebbe da sola dopo lo stop, come un turno che nessuno ha chiesto (provato il 30/12)
    for (const uuid of turn.coda) send({ type: 'control_request', request_id: `via-${uuid}`, request: { subtype: 'cancel_async_message', message_uuid: uuid } });
    if (turn.daMandare) { turn.daMandare = ''; return; } // si sta già fermando
    ferma(turn);
  }

  function ferma(T) {
    send({ type: 'control_request', request_id: `stop-${Date.now()}`, request: { subtype: 'interrupt' } });
    clearTimeout(T.avviso); clearTimeout(T.scadenza);
    const c = child;
    T.stopTimer = setTimeout(() => {
      if (turn !== T || child !== c) return;
      onLog('[cervello] interruzione lenta: riavvio');
      termina(c);
    }, interruzioneMs);
  }

  function stop() { if (waiting) { waiting.resolve({ interrotto: true }); waiting = null; } interrupt(); }
  function termina(c) {
    c.uccisoDaMe = true;
    c.kill('SIGTERM');
    setTimeout(() => { if (child === c) c.kill('SIGKILL'); }, terminaMs).unref();
  }
  function kill(reset = false) {
    clearTimeout(respawnTimer);
    if (waiting) { waiting.resolve({ interrotto: true }); waiting = null; }
    if (reset) { resume = false; sessionId = null; try { fs.unlinkSync(sessionFile); } catch {} }
    if (child) { child.chiusura = !reset; termina(child); }
    else if (reset) start();
  }
  function notify(ev) { turn?.emit(ev); } // eventi esterni (es. il sito cambiato) verso la domanda in corso

  start(); // acceso subito: la prima domanda non aspetta l'avvio
  return { ask, correggi, stop, kill, notify, get busy() { return Boolean(turn); }, get info() { return { effort: effortOra, contesto }; } };
}
