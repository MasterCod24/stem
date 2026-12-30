// Il disegno: un puntino in alto al centro che diventa una pillola quando serve, la risposta sotto, i promemoria sotto ancora.
// I colori sono quelli dell'HUD: ciano, verde acqua per «puoi parlare senza nome», arancio solo per i guasti.
import SwiftUI

extension Color {
  init(_ esa: UInt32) { self.init(red: Double(esa >> 16 & 255) / 255, green: Double(esa >> 8 & 255) / 255, blue: Double(esa & 255) / 255) }
  static let ciano = Color(0x3EE6FF), acqua = Color(0x3DFFD0), arancio = Color(0xFF9B33), fondo = Color(0x0A1218)
}

struct Vista: View {
  @ObservedObject var o: Oscar
  static let LARGA: CGFloat = 440

  var body: some View {
    VStack(spacing: 8) {
      pillola
      if o.visibile, !o.risposta.isEmpty { Risposta(testo: o.risposta).opacity(o.vecchia ? 0.45 : 1).modifier(Scheda(bordo: .ciano.opacity(0.35))).onHover { o.sopra = $0 } }
      ForEach(o.promemoria) { p in
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          Image(systemName: "bell").foregroundStyle(Color.acqua)
          Text(p.testo).font(.system(size: 15)).foregroundStyle(.white).frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
          Button { o.spunta(p) } label: { Image(systemName: "checkmark").padding(4).contentShape(Rectangle()) }.buttonStyle(.plain).foregroundStyle(Color.acqua).accessibilityLabel("Fatto")
        }.modifier(Scheda(bordo: .acqua.opacity(0.6)))
      }
    }
    .padding(6)
    .fixedSize(horizontal: false, vertical: true)
  }

  private var testo: String {
    if !o.guasto.isEmpty { return o.guasto }
    if !o.parziale.isEmpty { return o.parziale }
    if o.lavora { return o.attivita.isEmpty ? "Ci penso" : o.attivita }
    return o.finestra ? "Parla pure" : ""
  }
  private var colore: Color { !o.guasto.isEmpty ? .arancio : o.finestra ? .acqua : .ciano }

  private var pillola: some View {
    HStack(spacing: 8) {
      if o.lavora, o.guasto.isEmpty, o.parziale.isEmpty { Puntini(colore: colore) } else if !o.parziale.isEmpty { Barre(livello: o.livello) } else { Circle().fill(colore).frame(width: 9, height: 9) }
      if !testo.isEmpty { Text(testo).font(.system(size: 13)).foregroundStyle(.white.opacity(0.92)).lineLimit(1).truncationMode(.head) }
      if o.lavora { tasto("stop.fill", "Ferma") { o.ferma() } } else if o.visibile { tasto("xmark", "Chiudi") { o.chiudi() } }
    }
    .padding(.horizontal, testo.isEmpty && !o.visibile ? 5 : 11).padding(.vertical, 5)
    .frame(minHeight: 19)
    .background(RoundedRectangle(cornerRadius: 13).fill(Color.fondo.opacity(0.94)))
    .overlay(RoundedRectangle(cornerRadius: 13).strokeBorder(colore.opacity(testo.isEmpty ? 0.35 : 0.55), lineWidth: 1))
    .contentShape(Capsule())
    .onTapGesture { if o.guasto.hasPrefix("Microfono negato") { apriImpostazioni() } else if o.visibile { o.chiudi() } else { o.riapri() } }
    .contextMenu {
      Button("Apri l'HUD") { o.manda("api/faccia", ["quale": "hud"]) }
      Button("Nuova conversazione") { o.manda("api/reset", [:]); o.risposta = ""; o.chiudi() }
      Divider()
      Button("Spegni O.S.C.A.R.") { exit(0) } // 0: l'ha voluto Tony, il server non lo riaccende
    }
    .accessibilityElement(children: .contain).accessibilityLabel("O.S.C.A.R.")
  }

  private func tasto(_ icona: String, _ nome: String, _ fai: @escaping () -> Void) -> some View {
    Button(action: fai) { Image(systemName: icona).font(.system(size: 9, weight: .bold)).padding(4).contentShape(Rectangle()) }
      .buttonStyle(.plain).foregroundStyle(.white.opacity(0.7)).accessibilityLabel(nome)
  }
  private func apriImpostazioni() { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")!) }
}

private struct Scheda: ViewModifier {
  let bordo: Color
  func body(content: Content) -> some View {
    content.padding(.horizontal, 16).padding(.vertical, 12).frame(width: Vista.LARGA)
      .background(RoundedRectangle(cornerRadius: 14).fill(Color.fondo.opacity(0.96)))
      .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(bordo, lineWidth: 1))
  }
}

// La prima frase, che è la risposta, più grande; il resto sotto. Una risposta lunga scorre
private struct Risposta: View {
  let testo: String
  var body: some View {
    let (prima, resto) = Self.dividi(testo)
    let corpo = VStack(alignment: .leading, spacing: 6) {
      Text(prima).font(.system(size: 18, weight: .semibold)).foregroundStyle(.white)
      if !resto.isEmpty { Text(resto).font(.system(size: 15)).lineSpacing(3).foregroundStyle(.white.opacity(0.82)) }
    }.frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
    ViewThatFits(in: .vertical) { corpo; ScrollView { corpo } }.frame(maxHeight: 380)
  }
  static func dividi(_ t: String) -> (String, String) {
    let s = t.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: #"\n{2,}"#, with: "\n", options: .regularExpression)
    guard let f = s.range(of: #"([.!?…]+(?=\s)|\n)"#, options: .regularExpression), s.distance(from: s.startIndex, to: f.upperBound) <= 90 else {
      return s.count <= 90 ? (s, "") : ("", s)
    }
    return (String(s[..<f.upperBound]).trimmingCharacters(in: .whitespacesAndNewlines), String(s[f.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines))
  }
}

private struct Puntini: View { // sta pensando: si muove solo mentre pensa. Verde acqua: puoi aggiungere qualcosa senza il nome
  let colore: Color
  var body: some View {
    TimelineView(.animation(minimumInterval: 1 / 20)) { t in
      let s = t.date.timeIntervalSinceReferenceDate
      HStack(spacing: 3) { ForEach(0..<3) { i in Circle().fill(colore).frame(width: 5, height: 5).opacity(0.35 + 0.65 * max(0, sin(s * 5 - Double(i) * 0.9))) } }
    }.frame(width: 21)
  }
}

private struct Barre: View { // la voce di Tony, dal microfono
  let livello: CGFloat
  var body: some View {
    HStack(spacing: 2) { ForEach(0..<4) { i in Capsule().fill(Color.ciano).frame(width: 2.5, height: 3 + 9 * livello * [0.6, 1, 0.8, 0.5][i]) } }
      .frame(width: 16, height: 12).animation(.linear(duration: 0.1), value: livello)
  }
}
