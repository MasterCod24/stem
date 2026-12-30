// La mini icona di O.S.C.A.R. (richiesta di Tony del 30/12): in alto al centro dello schermo principale, sopra a tutto, senza rubare
// il fuoco. La compila e la accende icona.mjs. Con --prova legge comandi da stdin e non apre il microfono (prove/icona.mjs).
import AppKit
import Combine
import SwiftUI

let argomenti = CommandLine.arguments
func opzione(_ n: String) -> String? { argomenti.firstIndex(of: n).flatMap { argomenti.indices.contains($0 + 1) ? argomenti[$0 + 1] : nil } }

if argomenti.contains("--filtro") { // le prove: una frase per riga, e cosa ne pensa il filtro
  while let r = readLine() {
    let t = unisciSigla(r)
    print(["\(parole(t).contains(where: eNome))", "\(incompleta(t))", "\(soloStop(t))"].joined(separator: "\t"))
  }
  exit(0)
}

@MainActor final class Finestra: NSObject, NSApplicationDelegate {
  let prova = argomenti.contains("--prova")
  let sposta = CGFloat(Double(opzione("--sposta") ?? "") ?? 0) // le prove: di lato, se no si coprono fra loro e con l'icona di Tony
  let oscar: Oscar
  let pannello = NSPanel(contentRect: .init(x: 0, y: 0, width: 20, height: 20), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
  let ospite: NSHostingView<Vista>
  private var cambi: AnyCancellable?, misura = 0, meta = CGSize.zero

  override init() {
    let orecchio = Orecchio(file: opzione("--wav").map { URL(fileURLWithPath: $0) })
    oscar = Oscar(porta: Int(opzione("--porta") ?? "") ?? 4321, orecchio: orecchio)
    ospite = NSHostingView(rootView: Vista(o: oscar))
    super.init()
  }

  func applicationDidFinishLaunching(_ n: Notification) {
    UserDefaults.standard.register(defaults: ["NSApplicationCrashOnExceptions": true]) // inghiottita, lascia l'icona sorda e poi la fa cadere altrove
    pannello.isOpaque = false; pannello.backgroundColor = .clear; pannello.hasShadow = false
    pannello.level = .statusBar; pannello.hidesOnDeactivate = false; pannello.isMovable = false; pannello.becomesKeyOnlyIfNeeded = true
    pannello.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    ospite.sizingOptions = []
    pannello.contentView = ospite
    // la finestra è grande quanto quello che disegna: il resto dello schermo resta cliccabile. Mentre si muove tiene la misura più
    // grande fra partenza e arrivo, se no la molla si taglia sul bordo; dove è trasparente il clic passa sotto
    cambi = oscar.objectWillChange.sink { [weak self] in DispatchQueue.main.async { self?.adatta() } }
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.meta = .zero; self?.adatta() } }
    oscar.onNascondi = { [weak self] in self?.nascondi() }
    adatta()
    pannello.orderFrontRegardless()
    if !prova || opzione("--wav") != nil { oscar.orecchio.accendi() }
    let o = oscar
    Task { while true { await o.passo(); try? await Task.sleep(for: .seconds(5)) } }
    ascoltaServer()
  }

  func adatta() {
    let m = oscar.ingombro, ora = pannello.frame.size
    guard m != meta else { return }
    meta = m
    posa(CGSize(width: max(m.width, ora.width), height: max(m.height, ora.height)))
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in if self?.meta == m { self?.posa(m) } } // fermo: si stringe
  }
  private func posa(_ m: CGSize) {
    guard let s = NSScreen.screens.first else { return } // lo schermo principale: quello con la barra dei menu
    let barra = max(s.safeAreaInsets.top, s.frame.maxY - s.visibleFrame.maxY, 24)
    let f = NSRect(x: (s.frame.midX + sposta - m.width / 2).rounded(), y: (s.frame.maxY - barra - m.height).rounded(), width: m.width.rounded(.up), height: m.height.rounded(.up))
    if f != pannello.frame { pannello.setFrame(f, display: true) }
  }

  private func nascondi() { // 1,2 s: il tempo di una schermata o di un clic di O.S.C.A.R.
    misura += 1
    let mia = misura
    pannello.orderOut(nil)
    Task { try? await Task.sleep(for: .seconds(1.2)); if mia == misura { pannello.orderFrontRegardless() } }
  }

  // stdin è il filo col server: se si chiude, il server non c'è più e l'icona se ne va
  private func ascoltaServer() {
    Thread.detachNewThread { [self] in
      while let r = readLine() { DispatchQueue.main.async { MainActor.assumeIsolated { self.comando(r) } } }
      if argomenti.contains("--porta") { exit(0) }
    }
  }

  private func comando(_ r: String) {
    guard prova else { return }
    let p = r.split(separator: " ", maxSplits: 1).map(String.init), resto = p.count > 1 ? p[1] : ""
    switch p.first {
    case "parziale": oscar.sente(resto)
    case "frase": oscar.frase(resto, Date().addingTimeInterval(-1), Date())
    case "chiudi": oscar.chiudi()
    case "riapri": oscar.riapri()
    case "ferma": oscar.ferma()
    case "spunta": if let x = oscar.promemoria.first { oscar.spunta(x) }
    case "clic": // dal centro in alto della finestra: un clic vero, ma solo per lei
      let c = resto.split(separator: " ").compactMap { Double($0) }; guard c.count >= 2 else { return }
      func manda(_ t: NSEvent.EventType) { // il mouse sta fermo sullo schermo, la finestra no: il punto si rifà a ogni evento
        let dove = NSPoint(x: pannello.frame.width / 2 + c[0], y: pannello.frame.height - c[1])
        if let e = NSEvent.mouseEvent(with: t, location: dove, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: pannello.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) { pannello.sendEvent(e) }
      }
      manda(.leftMouseDown)
      DispatchQueue.main.asyncAfter(deadline: .now() + (c.count > 2 ? c[2] : 0.08)) { manda(.leftMouseUp) } // un dito ci mette 60–100 ms
    case "misura": Diario.righe = []; Diario.acceso = true
    case "movimento":
      Diario.acceso = false
      if let j = try? JSONSerialization.data(withJSONObject: ["righe": Diario.righe]) { FileHandle.standardOutput.write(j + Data("\n".utf8)) }
    case "foto":
      ospite.layoutSubtreeIfNeeded()
      if let b = ospite.bitmapImageRepForCachingDisplay(in: ospite.bounds) {
        ospite.cacheDisplay(in: ospite.bounds, to: b)
        try? b.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: resto))
      }
    case "stato":
      let f = pannello.frame, foglio = oscar.foglio
      // a chi andrebbe un clic lì: accanto al puntino, dove la finestra è trasparente, e in mezzo al corpo
      func mio(_ x: CGFloat, _ y: CGFloat) -> Bool { NSWindow.windowNumber(at: NSPoint(x: x, y: y), belowWindowWithWindowNumber: 0) == pannello.windowNumber }
      let d: [String: Any] = ["parziale": oscar.parziale, "lavora": oscar.lavora, "attivita": oscar.attivita, "risposta": oscar.risposta, "vecchia": oscar.vecchia,
        "visibile": oscar.visibile, "finestra": oscar.finestra, "promemoria": oscar.promemoria.map(\.testo), "guasto": oscar.guasto, "orecchio": oscar.orecchio.stato.rawValue,
        "davanti": pannello.isVisible, "attiva": NSApp.isActive, "forma": oscar.forma.rawValue, "scritta": oscar.scritta, "corpo": [oscar.corpo.width, oscar.corpo.height],
        "pagina": oscar.pagina, "pagine": oscar.pagine, "colpi": oscar.colpi, "meteo": oscar.meteo?.titolo ?? "", "titolo": oscar.cielo.titolo, "avviso": oscar.cielo.avviso, "foglio": [foglio.dato, foglio.frase, foglio.corpo, foglio.fonte],
        "clicVuoto": mio(f.minX + 14, f.maxY - 14), "clicPieno": mio(f.midX, f.maxY - 15), "riquadro": [f.minX, f.minY, f.width, f.height]]
      if let j = try? JSONSerialization.data(withJSONObject: d) { FileHandle.standardOutput.write(j + Data("\n".utf8)) }
    default: break
    }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory) // niente Dock, niente menu
let delegato = MainActor.assumeIsolated { Finestra() }
app.delegate = delegato
app.run()
