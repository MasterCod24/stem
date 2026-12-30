// Il disegno: la Tessera (scelta di Tony del 30/12). Il puntino non si sposta mai; sotto esce un corpo solo, che è una pillola mentre
// ascolta e lavora e una tessera sempre della stessa misura per la risposta. Il testo lungo va a pagine, con un clic.
// Tutto quello che si muove è una molla: le stesse equazioni di public/fisica.js, più svelte. Fermo entro 300 ms (prove/icona.mjs).
// Colori: ciano, verde acqua per «puoi parlare senza nome», arancio solo per guasti e avvisi del meteo.
import SwiftUI

extension Color {
  init(_ esa: UInt32) { self.init(red: Double(esa >> 16 & 255) / 255, green: Double(esa >> 8 & 255) / 255, blue: Double(esa & 255) / 255) }
  static let ciano = Color(0x3EE6FF), acqua = Color(0x3DFFD0), arancio = Color(0xFF9B33), fondo = Color(0x0A1218)
}

// ω = 2π / response. corpo: bordi e posizioni, al 2% in 0,145 s con un filo di rimbalzo. lieve: opacità. via: quello che se ne va,
// più svelto, se no due testi si leggono uno sull'altro. voce: il microfono
enum Molla {
  static let corpo = Animation.spring(response: 0.196, dampingFraction: 0.86), lieve = Animation.spring(response: 0.108, dampingFraction: 1)
  static let via = Animation.spring(response: 0.065, dampingFraction: 1), voce = Animation.spring(response: 0.108, dampingFraction: 1)
  static let cambio = AnyTransition.asymmetric(insertion: .opacity.animation(lieve.delay(0.03)), removal: .opacity.animation(via))
}

enum Forma: String { case puntino, pillola, tessera }

extension Oscar {
  static let TESSERA = CGSize(width: 232, height: 144), PAROLE: CGFloat = 206, SOTTO: CGFloat = 27, ANNUNCIO = 40

  var forma: Forma {
    // Un testo breve a lavoro in corso è quasi sempre l'annuncio («Controllo il prezzo.»): resta nella pillola, senza aprire e richiudere
    let aperta = visibile && !vecchia && (meteo != nil || (!risposta.isEmpty && !(lavora && risposta.count <= Self.ANNUNCIO)))
    return aperta ? .tessera : guasto.isEmpty && parziale.isEmpty && !lavora ? .puntino : .pillola
  }
  var scritta: String { // nella pillola
    if !guasto.isEmpty { return guasto }
    if !parziale.isEmpty { return parziale }
    let annuncio = vecchia || risposta.isEmpty ? "" : risposta.trimmingCharacters(in: CharacterSet(charactersIn: " .\n"))
    if !annuncio.isEmpty, attivita.isEmpty || attivita == "Cerco in rete" { return annuncio } // «Controllo il prezzo» dice di più
    return attivita.isEmpty ? "Ci penso" : attivita
  }
  var corpo: CGSize {
    switch forma {
    case .puntino: return CGSize(width: 19, height: 19)
    case .tessera: return Self.TESSERA
    case .pillola:
      let w = min(Self.PAROLE, larghezza(scritta)) + 26 + (lavora ? 24 : 0)
      return CGSize(width: 2 * (w / 2).rounded(.up), height: 28)
    }
  }
  // Quanto schermo serve alla finestra: il resto deve restare cliccabile
  var ingombro: CGSize {
    let c = corpo, fermo = forma == .puntino, base = fermo ? 31 : 6 + Self.SOTTO + c.height + 6
    if promemoria.isEmpty { return CGSize(width: fermo ? 32 : max(32, c.width + 12), height: base) }
    let p = NSHostingController(rootView: Elenco(o: self)).sizeThatFits(in: CGSize(width: Self.TESSERA.width, height: 600))
    return CGSize(width: Self.TESSERA.width + 12, height: sottoCorpo + 6 + p.height.rounded(.up) + 6)
  }
  var sottoCorpo: CGFloat { forma == .puntino ? Self.SOTTO : Self.SOTTO + corpo.height + 8 } // dove cominciano i promemoria
  // Col meteo la prima frase del cervello («Sì, dalle 11.») risponde alla domanda: prende il posto del titolo, se ci sta, e un avviso
  // scende sotto di lei. Quello che avanza è la pagina dopo. Mentre la scrive resta il titolo di prima
  var cielo: (titolo: String, avviso: String, resto: String) {
    guard let m = meteo else { return ("", "", risposta) }
    let t = risposta.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let f = t.prefixMatch(of: #/[^\n]*?[.!?…]+(?=\s|$)/#) else { return (m.titolo, "", lavora ? "" : t) }
    let resto = t[f.range.upperBound...].trimmingCharacters(in: .whitespacesAndNewlines), titolo = f.output.hasSuffix(".") ? String(f.output.dropLast()) : String(f.output)
    let ci = (titolo as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 13.5, weight: .semibold)]).width < (resto.isEmpty ? 198 : 182)
    let detto = titolo.lowercased().contains(m.titolo.lowercased().prefix { $0 != " " }) // «Nebbia, poi pioviggina»: l'avviso è già lì
    return ci ? (titolo, m.attenzione && !detto ? m.titolo : "", resto) : (m.titolo, "", t)
  }
  var foglio: Foglio { Foglio.per(cielo.resto) }
  var pagine: Int { (meteo == nil ? 0 : 1) + (cielo.resto.isEmpty && meteo != nil ? 0 : foglio.pagine) }
  var colore: Color { !guasto.isEmpty ? .arancio : finestra ? .acqua : .ciano }
}
func larghezza(_ t: String) -> CGFloat { (t as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 13)]).width.rounded(.up) + 1 }

struct Vista: View {
  @ObservedObject var o: Oscar
  @Environment(\.accessibilityReduceMotion) private var calmo

  var body: some View {
    let f = o.forma, c = o.corpo, corpo = calmo ? nil : Molla.corpo
    ZStack(alignment: .top) {
      Corpo(w: c.width, h: c.height, r: f == .tessera ? 16 : c.height / 2, bordo: o.colore,
        pillola: Group { if f == .pillola { Pillola(o: o).transition(Molla.cambio) } },
        tessera: Group { if f == .tessera { Tessera(o: o).transition(Molla.cambio) } })
        .animation(corpo, value: c)
        .onHover { o.sopra = $0 }
        .opacity(f == .puntino ? 0 : 1).animation(calmo ? nil : Molla.lieve, value: f == .puntino)
        .offset(y: f == .puntino ? 0 : Oscar.SOTTO).animation(corpo, value: f == .puntino)
        .allowsHitTesting(f != .puntino)
      if !o.promemoria.isEmpty { Elenco(o: o).offset(y: o.sottoCorpo).animation(corpo, value: o.sottoCorpo).transition(Molla.cambio) }
      Puntino(o: o)
    }
    .padding(.top, 6)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
  }
}

// Il corpo: larghezza, altezza e raggio arrivano già a metà strada, un fotogramma alla volta. Il contenuto ha sempre la sua misura
// finale e il corpo lo scopre: il testo non si rimescola mai mentre si muove
private struct Corpo<P: View, T: View>: View, Animatable {
  var w: CGFloat, h: CGFloat, r: CGFloat
  let bordo: Color, pillola: P, tessera: T
  var animatableData: AnimatablePair<CGFloat, AnimatablePair<CGFloat, CGFloat>> {
    get { .init(w, .init(h, r)) } set { w = newValue.first; h = newValue.second.first; r = newValue.second.second }
  }
  var body: some View {
    let _ = Diario.segna(w, h)
    let forma = RoundedRectangle(cornerRadius: max(0, min(r, h / 2)))
    ZStack {
      pillola.frame(width: max(0, w), height: max(0, h), alignment: .topLeading) // segue il bordo sinistro
      tessera.frame(width: max(0, w), height: max(0, h), alignment: .top)        // sta ferma
    }
    .background(Color.fondo).clipShape(forma).overlay(forma.strokeBorder(bordo.opacity(0.4), lineWidth: 1)).contentShape(forma)
  }
}
// Solo per le prove: dove sta il corpo a ogni fotogramma, per misurare quando si ferma e se salta
@MainActor enum Diario {
  static var acceso = false, righe: [[Double]] = []
  static func segna(_ w: CGFloat, _ h: CGFloat) { if acceso { righe.append([CACurrentMediaTime(), w, h]) } }
}

// Il logo. Un colpetto a ogni segnale del cervello, poi si smorza: se resta fermo a lungo, il cervello è fermo. Attorno, i secondi del
// lavoro: un giro al minuto. Il disco si allarga con la voce
private struct Puntino: View {
  @ObservedObject var o: Oscar
  var body: some View {
    ZStack {
      if o.lavora {
        ZStack {
          Circle().fill(Color.fondo)
          TimelineView(.periodic(from: o.daQuando, by: 1)) { t in
            Circle().trim(from: 0, to: min(1, max(0, t.date.timeIntervalSince(o.daQuando)) / 60))
              .stroke(Color.ciano, style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90)).padding(2)
          }
        }.transition(.opacity.animation(Molla.lieve))
      }
      Circle().fill(Color.fondo).overlay(Circle().strokeBorder(o.colore.opacity(0.4), lineWidth: 1)).frame(width: 19, height: 19)
        .scaleEffect(1 + o.livello * 0.45).animation(Molla.voce, value: o.livello)
      Circle().fill(o.colore).frame(width: 9, height: 9)
        .keyframeAnimator(initialValue: 1.0, trigger: o.colpi) { v, s in v.scaleEffect(s) } keyframes: { _ in
          SpringKeyframe(1.0, duration: 0.45, spring: Spring(response: 0.22, dampingRatio: 0.5), startVelocity: 22)
        }
    }
    .frame(width: 30, height: 30).contentShape(Circle())
    .onTapGesture { if o.guasto.hasPrefix("Microfono negato") { apriImpostazioni() } else if o.visibile { o.chiudi() } else { o.riapri() } }
    .contextMenu {
      Button("Apri l'HUD") { o.manda("api/faccia", ["quale": "hud"]) }
      Button("Nuova conversazione") { o.manda("api/reset", [:]); o.risposta = ""; o.meteo = nil; o.chiudi() }
      if !o.risposta.isEmpty { Button("Copia la risposta") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(o.risposta, forType: .string) } }
      Divider()
      Button("Spegni O.S.C.A.R.") { exit(0) } // 0: l'ha voluto Tony, il server non lo riaccende
    }
    .accessibilityElement(children: .ignore).accessibilityLabel("O.S.C.A.R.").accessibilityAddTraits(.isButton)
    .offset(y: -5.5) // il disco comincia dove cominciava prima, l'anello sborda
  }
  private func apriImpostazioni() { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")!) }
}

private struct Ferma: View {
  @ObservedObject var o: Oscar
  var body: some View {
    Button { o.ferma() } label: { RoundedRectangle(cornerRadius: 1.5).fill(.white.opacity(0.72)).frame(width: 7, height: 7).frame(width: 16, height: 16).contentShape(Rectangle()) }
      .buttonStyle(.plain).accessibilityLabel("Ferma")
  }
}

private struct Pillola: View {
  @ObservedObject var o: Oscar
  var body: some View {
    let t = o.scritta, lunga = larghezza(t) > Oscar.PAROLE
    HStack(spacing: 8) {
      Text(t).font(.system(size: 13)).foregroundStyle(o.guasto.isEmpty ? Color.white.opacity(0.92) : .arancio).lineLimit(1).fixedSize()
        .frame(width: min(larghezza(t), Oscar.PAROLE), alignment: lunga ? .trailing : .leading).clipped() // conta la fine della frase, non l'inizio
        .mask(LinearGradient(stops: [.init(color: lunga ? .clear : .black, location: 0), .init(color: .black, location: 0.13)], startPoint: .leading, endPoint: .trailing))
      if o.lavora { Ferma(o: o) }
    }
    .padding(.horizontal, 13).frame(height: 28)
    .onTapGesture { if !o.lavora, o.parziale.isEmpty { o.chiudi() } }
  }
}

private struct Tessera: View {
  @ObservedObject var o: Oscar
  var body: some View {
    let l = Oscar.TESSERA.width, sulCielo = o.meteo != nil && o.pagina == 0
    ZStack(alignment: .topLeading) {
      HStack(alignment: .top, spacing: 0) {
        if let m = o.meteo { Cielo(m: m, titolo: o.cielo.titolo, avviso: o.cielo.avviso, nota: nota, pagine: o.pagine).frame(width: l) }
        if !o.cielo.resto.isEmpty { Pagine(foglio: o.foglio).frame(width: l * CGFloat(o.foglio.pagine), height: Foglio.AREA.height).padding(.top, 13) }
      }
      .frame(width: l, alignment: .topLeading) // il nastro delle pagine è più largo: senza, il piede si allarga con lui
      .offset(x: -l * CGFloat(min(o.pagina, max(0, o.pagine - 1)))).animation(Molla.corpo, value: o.pagina)
      HStack(spacing: 6) {
        Text(nota?.testo ?? o.foglio.fonte).foregroundStyle(nota?.colore ?? .white.opacity(0.62)).lineLimit(1).truncationMode(.head).frame(maxWidth: .infinity, alignment: .leading)
        if o.lavora { Ferma(o: o) } else if o.pagine > 1 { Text("\(o.pagina + 1) di \(o.pagine)").foregroundStyle(.white.opacity(0.62)).monospacedDigit() }
      }
      .font(.system(size: 11.5)).frame(width: l - 32, height: 16).padding(.leading, 16).padding(.top, 117).opacity(sulCielo ? 0 : 1)
    }
    .frame(width: l, height: Oscar.TESSERA.height, alignment: .topLeading).clipped().contentShape(Rectangle())
    .onTapGesture { if o.pagine > 1 { o.pagina = (o.pagina + 1) % o.pagine } }
  }
  // Con la tessera aperta non c'è la pillola: guasti, parole di Tony e lavoro in corso passano dal piede
  private var nota: (testo: String, colore: Color)? {
    if !o.guasto.isEmpty { return (o.guasto, .arancio) }
    if !o.parziale.isEmpty { return (o.parziale, .white.opacity(0.92)) }
    return o.lavora && !o.attivita.isEmpty ? (o.attivita, .white.opacity(0.62)) : nil
  }
}

// MARK: Il testo a pagine

// Una risposta letta e impaginata. Se comincia con un dato («20 €, ma da venerdì 22 €.») il dato va in grande; la fonte va nel piede
@MainActor final class Foglio {
  static let AREA = CGSize(width: 200, height: 102)
  let dato: String, frase: String, corpo: String, fonte: String
  private let testo: NSTextStorage, disposizione = NSLayoutManager()
  var pagine: Int { disposizione.textContainers.count }

  private static var ultimo: (String, Foglio)?
  static func per(_ t: String) -> Foglio { if let u = ultimo, u.0 == t { return u.1 }; let f = Foglio(t); ultimo = (t, f); return f }

  init(_ t: String) {
    (dato, frase, corpo, fonte) = Self.leggi(t)
    let s = NSMutableAttributedString()
    func riga(_ t: String, _ corpo: CGFloat, _ peso: NSFont.Weight, _ alta: CGFloat, _ dopo: CGFloat, _ chiaro: CGFloat) {
      guard !t.isEmpty else { return }
      let p = NSMutableParagraphStyle(); p.minimumLineHeight = alta; p.maximumLineHeight = alta; p.paragraphSpacing = dopo
      s.append(NSAttributedString(string: (s.length > 0 ? "\n" : "") + t, attributes: [.font: NSFont.systemFont(ofSize: corpo, weight: peso), .foregroundColor: NSColor(white: 1, alpha: chiaro), .paragraphStyle: p]))
    }
    riga(dato, 34, .light, 37, 4, 1); riga(frase, 17, .semibold, 22, 5, 1); riga(corpo, 13.5, .regular, 19, 3, 0.84)
    testo = NSTextStorage(attributedString: s)
    testo.addLayoutManager(disposizione)
    repeat {
      let c = NSTextContainer(size: Self.AREA); c.lineFragmentPadding = 0
      disposizione.addTextContainer(c); disposizione.ensureLayout(for: c)
    } while NSMaxRange(disposizione.glyphRange(for: disposizione.textContainers.last!)) < disposizione.numberOfGlyphs && pagine < 60
  }
  func disegna() {
    for (i, c) in disposizione.textContainers.enumerated() { disposizione.drawGlyphs(forGlyphRange: disposizione.glyphRange(for: c), at: NSPoint(x: 16 + CGFloat(i) * Oscar.TESSERA.width, y: 0)) }
  }

  static func leggi(_ t: String) -> (dato: String, frase: String, corpo: String, fonte: String) {
    var s = t.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: #"\n{2,}"#, with: "\n", options: .regularExpression), fonte = ""
    if let m = s.firstMatch(of: #/(?:^|\s)Font[ei]: *([^\n]*)$/#) { fonte = String(m.1).trimmingCharacters(in: CharacterSet(charactersIn: " .")); s.removeSubrange(m.range); s = s.trimmingCharacters(in: .whitespacesAndNewlines) }
    // Un numero con la sua unità, un orario, o un numero che è tutta la frase. «3 cose da vedere» no
    let numero = s.prefixMatch(of: #/([−-]?\d[\d.]*(?:,\d+)?[ \u{A0}]?(?:€|\$|£|%|°C|°|km\/h|km|kWh|kg|GB|TB|mm|cm|minuti|min|ore|giorni|anni))(?=[\s,.;:!?]|$)/#)?.output
      ?? s.prefixMatch(of: #/(?:Sono le |Le |Alle )?(\d{1,2}:\d{2})(?=[\s,.;!?]|$)/#)?.output ?? s.prefixMatch(of: #/([−-]?\d+(?:[.,]\d+)*)(?=[.!?](?:\s|$)|$)/#)?.output
    if let n = numero, n.1.count <= 11 {
      let resto = s.dropFirst(n.0.count).drop { " \n\u{A0},.;:!?".contains($0) }
      return (String(n.1), "", resto.prefix(1).uppercased() + resto.dropFirst(), fonte)
    }
    guard let f = s.range(of: #"([.!?…]+(?=\s)|\n)"#, options: .regularExpression), s.distance(from: s.startIndex, to: f.upperBound) <= 90 else {
      return s.count <= 90 ? ("", s, "", fonte) : ("", "", s, fonte)
    }
    return ("", String(s[..<f.upperBound]).trimmingCharacters(in: .whitespacesAndNewlines), String(s[f.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines), fonte)
  }
}

private struct Pagine: NSViewRepresentable {
  let foglio: Foglio
  final class Tela: NSView {
    var foglio: Foglio? { didSet { if foglio !== oldValue { needsDisplay = true } } }
    override var isFlipped: Bool { true }
    override func draw(_ r: NSRect) { foglio?.disegna() }
    override func hitTest(_ p: NSPoint) -> NSView? { nil } // il clic è della tessera
  }
  func makeNSView(context: Context) -> Tela { let t = Tela(); t.setAccessibilityElement(true); t.setAccessibilityRole(.staticText); return t }
  func updateNSView(_ t: Tela, context: Context) { t.foglio = foglio; t.setAccessibilityValue([foglio.dato, foglio.frase, foglio.corpo].filter { !$0.isEmpty }.joined(separator: " ")) }
}

// MARK: Il meteo

// Arriva già pensata dal server (tesseraMeteo in meteo.mjs): qui si disegna e basta. Le icone sono nomi di SF Symbols
struct TesseraMeteo: Decodable, Equatable {
  struct Colonna: Decodable, Equatable { let nome, icona, testo: String; let accesa: Bool }
  let dato, dove, titolo, icona: String, attenzione: Bool, colonne: [Colonna]
}

private struct Cielo: View {
  let m: TesseraMeteo, titolo: String, avviso: String, nota: (testo: String, colore: Color)?, pagine: Int
  private var alto: CGFloat { m.attenzione ? 34 : 40 } // con un avviso serve il posto per una riga in più
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top, spacing: 8) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(m.dato).font(.system(size: alto, weight: .light)).foregroundStyle(.white).fixedSize()
          Text(m.dove).font(.system(size: 12.5)).foregroundStyle(.white.opacity(0.66)).lineLimit(1)
        }.frame(maxWidth: .infinity, alignment: .leading)
        simbolo(m.icona, 30)
      }.frame(height: alto)
      HStack(spacing: 8) {
        Text(nota?.testo ?? titolo).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(nota?.colore ?? (m.attenzione && avviso.isEmpty ? .arancio : .white)).lineLimit(1).truncationMode(nota == nil ? .tail : .head)
          .frame(maxWidth: .infinity, alignment: .leading)
        if pagine > 1 { Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(.white.opacity(0.62)).accessibilityLabel("continua") }
      }.frame(height: 18).padding(.top, 2)
      if !avviso.isEmpty { Text(avviso).font(.system(size: 11.5)).foregroundStyle(Color.arancio).lineLimit(1).frame(height: 14) }
      Spacer(minLength: 0)
      HStack(spacing: 0) {
        ForEach(m.colonne, id: \.nome) { c in
          VStack(spacing: 2) {
            Text(c.nome).font(.system(size: 11)).foregroundStyle(c.accesa ? Color.acqua : .white.opacity(0.62)) // verde acqua: l'ora o il giorno di cui si parla
            simbolo(c.icona, 13).frame(height: 15)
            Text(c.testo).font(.system(size: 12)).foregroundStyle(.white.opacity(0.92)).monospacedDigit()
          }.frame(maxWidth: .infinity)
        }
      }
    }
    .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 10).frame(height: Oscar.TESSERA.height)
    .accessibilityElement(children: .combine)
  }
  // Due colori: la nuvola bianca, quello che cade ciano. Sole e luna sono bianchi: arancio e giallo vogliono dire altro
  private func simbolo(_ n: String, _ l: CGFloat) -> some View {
    Image(systemName: n).font(.system(size: l, weight: l > 20 ? .light : .regular)).symbolRenderingMode(.palette)
      .foregroundStyle(.white.opacity(0.9), n.contains("sun") || n.contains("moon") ? .white.opacity(0.9) : Color.ciano).accessibilityHidden(true)
  }
}

// MARK: I promemoria

struct Elenco: View {
  @ObservedObject var o: Oscar
  var body: some View {
    VStack(spacing: 8) {
      ForEach(o.promemoria) { p in
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Image(systemName: "bell").font(.system(size: 12)).foregroundStyle(Color.acqua)
          Text(p.testo).font(.system(size: 13.5)).lineSpacing(2).foregroundStyle(.white).frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
          Button { o.spunta(p) } label: { Image(systemName: "checkmark").font(.system(size: 12)).padding(4).contentShape(Rectangle()) }.buttonStyle(.plain).foregroundStyle(Color.acqua).accessibilityLabel("Fatto")
        }
        .padding(.leading, 14).padding(.trailing, 10).padding(.vertical, 10).frame(width: Oscar.TESSERA.width)
        .background(RoundedRectangle(cornerRadius: 16).fill(Color.fondo)).overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(Color.acqua.opacity(0.5), lineWidth: 1))
      }
    }
  }
}
