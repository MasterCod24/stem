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
  let oscar: Oscar
  let pannello = NSPanel(contentRect: .init(x: 0, y: 0, width: 20, height: 20), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
  let ospite: NSHostingView<Vista>
  private var cambi: AnyCancellable?, misura = 0

  override init() {
    let orecchio = Orecchio(file: opzione("--wav").map { URL(fileURLWithPath: $0) })
    oscar = Oscar(porta: Int(opzione("--porta") ?? "") ?? 4321, orecchio: orecchio)
    ospite = NSHostingView(rootView: Vista(o: oscar))
    super.init()
  }

  func applicationDidFinishLaunching(_ n: Notification) {
    pannello.isOpaque = false; pannello.backgroundColor = .clear; pannello.hasShadow = false
    pannello.level = .statusBar; pannello.hidesOnDeactivate = false; pannello.isMovable = false; pannello.becomesKeyOnlyIfNeeded = true
    pannello.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    ospite.sizingOptions = []
    pannello.contentView = ospite
    // la finestra è grande quanto quello che disegna: il resto dello schermo resta cliccabile
    cambi = oscar.objectWillChange.sink { [weak self] in DispatchQueue.main.async { self?.adatta() } }
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in MainActor.assumeIsolated { self?.adatta() } }
    oscar.onNascondi = { [weak self] in self?.nascondi() }
    adatta()
    pannello.orderFrontRegardless()
    if !prova || opzione("--wav") != nil { oscar.orecchio.accendi() }
    let o = oscar
    Task { while true { await o.passo(); try? await Task.sleep(for: .seconds(5)) } }
    ascoltaServer()
  }

  func adatta() {
    guard let s = NSScreen.screens.first else { return } // lo schermo principale: quello con la barra dei menu
    let m = NSHostingController(rootView: Vista(o: oscar)).sizeThatFits(in: CGSize(width: Vista.LARGA + 12, height: s.frame.height * 0.8))
    let barra = max(s.safeAreaInsets.top, s.frame.maxY - s.visibleFrame.maxY, 24)
    let f = NSRect(x: (s.frame.midX - m.width / 2).rounded(), y: (s.frame.maxY - barra - m.height).rounded(), width: m.width.rounded(.up), height: m.height.rounded(.up))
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
    case "foto":
      adatta(); ospite.layoutSubtreeIfNeeded()
      if let b = ospite.bitmapImageRepForCachingDisplay(in: ospite.bounds) {
        ospite.cacheDisplay(in: ospite.bounds, to: b)
        try? b.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: resto))
      }
    case "stato":
      let f = pannello.frame
      let d: [String: Any] = ["parziale": oscar.parziale, "lavora": oscar.lavora, "attivita": oscar.attivita, "risposta": oscar.risposta, "vecchia": oscar.vecchia,
        "visibile": oscar.visibile, "finestra": oscar.finestra, "promemoria": oscar.promemoria.map(\.testo), "guasto": oscar.guasto, "orecchio": oscar.orecchio.stato.rawValue,
        "davanti": pannello.isVisible, "attiva": NSApp.isActive, "riquadro": [f.minX, f.minY, f.width, f.height]]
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
