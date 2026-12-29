// La mini icona (mac/icona/*.swift): la compila quando i sorgenti cambiano, la accende e la tiene accesa. Il filo è stdin: se
// il server muore, anche di kill -9, l'icona se ne accorge e se ne va.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mac', 'icona');

export function compilaIcona(bin) {
  const file = fs.readdirSync(SRC).filter((f) => /\.(swift|plist)$/.test(f)).map((f) => path.join(SRC, f));
  const nuovo = Math.max(...file.map((f) => fs.statSync(f).mtimeMs));
  try { if (fs.statSync(bin).mtimeMs >= nuovo) return Promise.resolve(); } catch {}
  const tmp = `${bin}.${process.pid}.tmp`;
  // l'Info.plist sta dentro l'eseguibile: senza la frase sul microfono macOS chiude un programma che prova ad aprirlo
  const args = ['-O', '-swift-version', '5', '-suppress-warnings', '-o', tmp, ...file.filter((f) => f.endsWith('.swift')),
    ...['-sectcreate', '__TEXT', '__info_plist', path.join(SRC, 'Info.plist')].flatMap((a) => ['-Xlinker', a])];
  return new Promise((ok, ko) => execFile('/usr/bin/swiftc', args, { timeout: 240_000 }, (e, _, err) => {
    if (e) { fs.rmSync(tmp, { force: true }); return ko(new Error(`l'icona non si compila: ${String(err || e.message).slice(-600)}`)); }
    fs.renameSync(tmp, bin); ok();
  }));
}

// onSpenta: Tony ha scelto «Spegni». onRotta: non si compila o continua a cadere, quindi serve l'altra faccia.
// finta: solo per le prove, un programma al posto dell'icona.
export function createIcona({ bin, finta, porta, onLog = () => {}, onSpenta = () => {}, onRotta = () => {} }) {
  let figlio = null, voluta = false, cadute = 0, timer = 0;
  async function avvia() {
    voluta = true;
    clearTimeout(timer);
    if (figlio) return;
    try { if (!finta) await compilaIcona(bin); } catch (e) { onLog(`[icona] ${e.message}`); return onRotta(); }
    if (figlio || !voluta) return;
    const c = spawn(finta || bin, ['--porta', String(porta)], { stdio: ['pipe', 'ignore', 'pipe'] }), nata = Date.now();
    figlio = c;
    c.stdin.on('error', () => {});
    c.stderr.on('data', (d) => onLog(String(d).trim()));
    c.on('error', (e) => onLog(`[icona] ${e.message}`));
    c.on('close', (codice, segnale) => {
      if (figlio === c) figlio = null;
      if (!voluta) return;
      if (codice === 0) { voluta = false; return onSpenta(); }
      cadute = Date.now() - nata < 20_000 ? cadute + 1 : 1;
      onLog(`[icona] caduta (${codice ?? segnale}), la ${cadute === 1 ? 'riaccendo' : `riaccendo per la ${cadute}ª volta`}`);
      if (cadute >= 5) { voluta = false; return onRotta(); }
      timer = setTimeout(avvia, 1000 * cadute);
    });
  }
  function ferma() { voluta = false; clearTimeout(timer); figlio?.kill('SIGTERM'); }
  return { avvia, ferma, get accesa() { return voluta; } };
}
