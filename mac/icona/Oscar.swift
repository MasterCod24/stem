// Quello che l'icona sa: la frase di Tony, la risposta del cervello, i promemoria. Parla col server di O.S.C.A.R. come l'HUD
// (/api/ask, /api/status), con faccia «icona»: la risposta arriva scritta, a pezzetti, e prende il posto di quella prima.
import AppKit
import SwiftUI

struct Promemoria: Identifiable, Equatable { let id: Int; let testo: String }

@MainActor final class Oscar: ObservableObject {
  @Published var parziale = ""        // quello che sta sentendo, solo se è per lui
  @Published var lavora = false       // ha una domanda in mano
  @Published var attivita = ""        // cosa sta facendo: «Cerco in rete»
  @Published var risposta = ""
  @Published var vecchia = false      // la risposta a schermo è quella di prima: si spegne finché non arriva la nuova
  @Published var visibile = false     // la risposta è aperta sotto l'icona
  @Published var finestra = false     // adesso puoi parlare senza nome
  @Published var promemoria: [Promemoria] = []
  @Published var guasto = ""
  @Published var livello: CGFloat = 0
  @Published var meteo: TesseraMeteo? // la prima pagina, quando la domanda era sul tempo
  @Published var pagina = 0
  @Published var colpi = 0            // segnali del cervello: ognuno dà un colpetto al puntino
  private(set) var daQuando = Date()  // l'inizio del lavoro, per l'anello dei secondi
  var sopra = false { didSet { if !sopra { chiudiFra() } } } // il mouse è sulla risposta: non si chiude

  let base: URL
  let orecchio: Orecchio
  var onNascondi: () -> Void = {}     // O.S.C.A.R. sta per guardare lo schermo o cliccare: l'icona si toglie di mezzo
  private var turno: Task<Void, Never>?, n = 0
  private var muta = true             // in questo turno non ha ancora scritto niente
  private var corretta = false        // il cervello ha letto una correzione: il testo che arriva prende il posto di quello di prima
  private var meteoNuovo = false      // la tessera del meteo è di questa domanda, non di quella prima
  private var fineCorrezione = Date() // quando Tony ha finito di dirla
  private var finestraFino = Date.distantPast, chiamato = Date.distantPast
  private var chiusura: Task<Void, Never>?
  private var agendaInCorso = false, senzaServer = 0, prove = 0, ultimaProva = Date.distantPast

  static let FINESTRA = 15.0          // secondi per continuare senza nome: scelta di Tony del 12/11
  static let PAROLE_AL_SECONDO = 4.0  // lettura: 238 parole al minuto (Brysbaert)

  init(porta: Int, orecchio: Orecchio) {
    base = URL(string: "http://127.0.0.1:\(porta)")!
    self.orecchio = orecchio
    orecchio.onParziale = { [weak self] t in self?.sente(t) }
    orecchio.onFrase = { [weak self] t, da, fine in self?.frase(t, da, fine) }
    orecchio.onLivello = { [weak self] l in if self?.parziale.isEmpty == false { self?.livello = CGFloat(l) } }
    orecchio.onStato = { [weak self] s in self?.aggiornaGuasto(); self?.registra("orecchio: \(s.rawValue)") }
  }

  // MARK: Ascolto

  private func perLui(_ t: String, _ inizio: Date) -> (testo: String, perche: String)? {
    if let s = senzaNome(t) { return (s, "nome") }
    if inizio.timeIntervalSince(chiamato) < Self.FINESTRA { return (t, "nome") } // «Oscar…» e poi la domanda
    if inizio < finestraFino { return (t, lavora ? "lavoro" : "lettura") }
    return nil
  }

  private var inizioFrase = Date.distantPast
  func sente(_ t: String) {
    if parziale.isEmpty { inizioFrase = Date().addingTimeInterval(-0.5) }
    let mostra = perLui(t, inizioFrase) != nil
    parziale = mostra ? t : ""
    if mostra { chiusura?.cancel() }
  }

  func frase(_ t: String, _ inizio: Date, _ fineVoce: Date) {
    parziale = ""; livello = 0
    let p = perLui(t, inizio)
    if soloStop(t), p != nil || lavora || visibile { registra(lavora ? "fermato a voce" : "chiuso a voce"); lavora ? ferma() : chiudi(); return }
    if let p, p.testo.isEmpty || p.testo == "?" { chiamato = Date(); colpi += 1; apriFinestra(per: Self.FINESTRA); registra("chiamato: aspetto la domanda"); return }
    if let p, !lavora, parole(p.testo).count == 1, norm(p.testo).hasPrefix("prov") { contaProva(); return }
    if let p {
      chiamato = .distantPast
      registra("\(lavora ? "correzione" : "domanda") (\(p.perche))")
      lavora ? correggi(p.testo, perche: p.perche, fineVoce: fineVoce) : chiedi(p.testo, perche: p.perche, fineVoce: fineVoce)
      return
    }
    registra("non per O.S.C.A.R.; \(indizio(t))")
    chiudiFra()
  }

  // «Oscar, prova»: conta quante volte l'ha sentito, senza disturbare il cervello. È la prova dell'orecchio: 20 chiamate, almeno 18
  private func contaProva() {
    if -ultimaProva.timeIntervalSinceNow > 120 { prove = 0 }
    prove += 1; ultimaProva = Date()
    risposta = "Sentito \(prove) \(prove == 1 ? "volta" : "volte")."; meteo = nil; pagina = 0; vecchia = false; visibile = true
    registra("prova dell'orecchio: \(prove)")
    apriFinestra(per: 0); chiudiFra(20)
  }

  // MARK: Domanda e risposta

  // Tony gli parla mentre lavora (30/12): la frase entra nel lavoro in corso, che va avanti sullo stesso flusso. Se intanto ha
  // finito (409) è una domanda come le altre
  private func correggi(_ testo: String, perche: String, fineVoce: Date) {
    attivita = "Ti ho sentito"; fineCorrezione = fineVoce
    apriFinestra(per: Self.FINESTRA)
    manda("api/correggi", ["text": testo, "why": perche]) { [weak self] codice in
      guard let self, codice != 204 else { return }
      self.chiedi(testo, perche: perche == "lavoro" ? "lettura" : perche, fineVoce: fineVoce)
    }
  }

  func chiedi(_ testo: String, perche: String, fineVoce: Date = Date(), agenda: Bool = false) {
    n += 1
    let mio = n
    turno?.cancel(); chiusura?.cancel()
    if !agenda { vecchia = !risposta.isEmpty || meteo != nil; finestraFino = .distantPast; daQuando = Date() }
    muta = true; corretta = false; meteoNuovo = false; finestra = false; attivita = ""
    agendaInCorso = agenda
    lavora = !agenda // un promemoria si prepara in silenzio, e compare quando è pronto
    if !agenda { apriFinestra(per: Self.FINESTRA) } // «…di pesce», «sotto i 40 euro»: aggiungere un dettaglio non vuole il nome
    turno = Task { [weak self] in
      guard let self else { return }
      var r = URLRequest(url: self.base.appending(path: "api/ask"), timeoutInterval: 1800)
      r.httpMethod = "POST"; r.setValue("application/json", forHTTPHeaderField: "content-type")
      r.httpBody = try? JSONSerialization.data(withJSONObject: agenda ? ["agenda": true, "faccia": "icona"] : ["text": testo, "why": perche, "faccia": "icona"])
      var dopoStrumento = false
      do {
        let (righe, esito) = try await URLSession.shared.bytes(for: r)
        guard (esito as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        for try await riga in righe.lines {
          guard mio == self.n, let e = try? JSONSerialization.jsonObject(with: Data(riga.utf8)) as? [String: Any], let t = e["t"] as? String else { continue }
          switch t {
          case "testo" where !agenda: if self.scrivi(e["s"] as? String ?? "", dopoStrumento, fineVoce) { dopoStrumento = false }
          case "tool", "web", "mac", "file":
            dopoStrumento = true; if !agenda { self.colpi += 1 }
            if !agenda { self.attivita = Self.cosaFa(t, e["name"] as? String ?? "", e["detail"] as? String ?? "") }
            if t == "mac", ["schermo", "clic", "trascina", "scorri", "muovi"].contains(e["name"] as? String ?? "") { self.onNascondi() }
          case "vivo": if self.lavora { self.colpi += 1 }
          case "meteo" where !agenda: self.cielo(e["tessera"])
          case "show": if let pid = e["pid"] as? Int32 { NSRunningApplication(processIdentifier: pid)?.activate() } // la finestra di Google davanti
          case "attesa" where !agenda: if e["attiva"] as? Bool == true { self.attivita = "Ci mette più del solito" }
          case "corretta" where !agenda:
            self.corretta = true; self.meteoNuovo = false; self.vecchia = !self.muta || self.meteo != nil; self.attivita = "Correggo"
            self.registra(String(format: "correzione presa %.1f s dopo la fine della frase", -self.fineCorrezione.timeIntervalSinceNow))
          case "ignore": self.registra("frase non per O.S.C.A.R. (ignorata dal cervello)"); self.finestraFino = .distantPast; self.finestra = false; self.vecchia = false
          case "promemoria": self.arriva(e)
          case "error" where !agenda: self.scrivi(e["s"] as? String ?? "Ho perso il filo.", false, fineVoce)
          default: break
          }
        }
        if mio == self.n { self.finito() }
      } catch {
        guard mio == self.n, !Task.isCancelled else { return }
        if !agenda { self.scrivi("Non riesco a raggiungere il mio cervello.", false, fineVoce) }
        self.finito()
      }
    }
  }

  // Vero se ha scritto qualcosa di leggibile: gli a capo fra un passo e l'altro del cervello non contano
  @discardableResult private func scrivi(_ s: String, _ dopoStrumento: Bool, _ fineVoce: Date) -> Bool {
    let vera = s.contains { !$0.isWhitespace }
    if muta {
      guard vera else { return false }
      muta = false; corretta = false; nuova(); visibile = true
      registra(String(format: "prima lettera %.1f s dopo la fine della frase", -fineVoce.timeIntervalSinceNow))
      if lavora { apriFinestra(per: Self.FINESTRA) }
    } else if corretta, vera {
      corretta = false; nuova()
      apriFinestra(per: Self.FINESTRA)
    } else if dopoStrumento, vera {
      // «Controllo il prezzo.» era l'annuncio: arrivato il risultato, sparisce. Un testo vero resta
      risposta = risposta.count <= 80 ? "" : risposta + "\n"
    }
    if vera { attivita = "" } // sta scrivendo: cosa faceva prima non serve più
    if risposta.isEmpty { risposta = String(s.drop(while: \.isWhitespace)) } else { risposta += s }
    return vera
  }

  private func nuova() { risposta = ""; if !meteoNuovo { meteo = nil; pagina = 0 }; vecchia = false }

  // «Che tempo fa?»: la tessera arriva appena ci sono i dati, prima delle parole, che diventano la pagina dopo
  private func cielo(_ x: Any?) {
    guard let x, let d = try? JSONSerialization.data(withJSONObject: x), let m = try? JSONDecoder().decode(TesseraMeteo.self, from: d) else { return }
    if muta || corretta || risposta.count <= Self.ANNUNCIO { risposta = "" } // «Guardo il cielo.»
    meteo = m; meteoNuovo = true; pagina = 0; vecchia = false; visibile = true; attivita = ""
  }

  private func finito() {
    agendaInCorso = false; lavora = false; attivita = ""; vecchia = false
    guard !muta || meteoNuovo else { chiudiFra(); return }
    risposta = risposta.trimmingCharacters(in: .whitespacesAndNewlines)
    apriFinestra(per: Double(parole(risposta).count) / Self.PAROLE_AL_SECONDO + Self.FINESTRA)
  }

  // La finestra per parlare senza nome: il tempo di leggere più 15 secondi. Poi la risposta si richiude; un clic la riapre
  private func apriFinestra(per s: Double) { finestraFino = Date().addingTimeInterval(s); finestra = s > 0; chiudiFra() }
  private func chiudiFra(_ s: Double? = nil) {
    chiusura?.cancel()
    let attesa = s ?? max(finestraFino.timeIntervalSinceNow, visibile ? 2 : 0)
    chiusura = Task { [weak self] in
      try? await Task.sleep(for: .seconds(attesa))
      guard let self, !Task.isCancelled else { return }
      if Date() >= self.finestraFino { self.finestra = false }
      if !self.lavora, !self.sopra, self.parziale.isEmpty { self.visibile = false }
    }
  }

  func chiudi() { chiusura?.cancel(); visibile = false; finestra = false; finestraFino = .distantPast; chiamato = .distantPast }
  func riapri() { guard !risposta.isEmpty || meteo != nil else { return }; visibile = true; finestraFino = .distantPast; chiudiFra(60) }
  func ferma() {
    n += 1; turno?.cancel()
    manda("api/stop", [:])
    lavora = false; attivita = ""; vecchia = false
    if muta { chiudi() } else { finito() }
  }

  static func cosaFa(_ tipo: String, _ nome: String, _ dettaglio: String) -> String {
    if tipo == "web" { return nome == "pagina" ? "Leggo \(dettaglio)" : "Cerco in rete" }
    if tipo == "file" { return ["Write", "Edit"].contains(nome) ? "Scrivo \(dettaglio)" : "Cerco nei file" }
    if tipo == "tool" { return dettaglio.isEmpty ? "Uso il browser" : dettaglio }
    let mac = ["schermo": "Guardo lo schermo", "clic": "Clicco", "scrivi": "Scrivo", "tasti": "Premo i tasti", "scorri": "Scorro", "trascina": "Trascino",
      "apri_app": "Apro \(dettaglio)", "chiudi_app": "Chiudo \(dettaglio)", "mostra_meteo": "Guardo il cielo", "ricorda": "Me lo segno", "agenda": "Guardo l'agenda",
      "costruisci_in_blender": "Costruisco in Blender", "mostra_ologramma": "Apro Blender", "modifica_ologramma": "Correggo il modello",
      "analizza_struttura": "Calcolo gli sforzi", "guarda_oggetto_vero": "Guardo quello vero"]
    return mac[nome]?.trimmingCharacters(in: .whitespaces) ?? "Lavoro sul Mac"
  }

  // MARK: Promemoria

  // Resta a schermo finché Tony non lo spunta. La ricevuta parte quando è disegnato: prima di chiederlo l'icona controlla che lo
  // schermo sia acceso e sbloccato (passo), se no resterebbe consegnato a nessuno
  private func arriva(_ e: [String: Any]) {
    guard let id = e["id"] as? Int, let gettone = e["gettone"] as? String, let testo = e["risposta"] as? String else { return }
    promemoria.removeAll { $0.id == id }
    promemoria.append(Promemoria(id: id, testo: testo))
    NSSound(named: "Glass")?.play()
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.manda("api/agenda/conferma", ["id": id, "gettone": gettone]) }
  }
  func spunta(_ p: Promemoria) { promemoria.removeAll { $0.id == p.id } }

  private var schermoVisto: Bool {
    let bloccato = (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false
    return !bloccato && CGDisplayIsAsleep(CGMainDisplayID()) == 0
  }

  // MARK: Server

  // Ogni 5 s: dice al server che la faccia è viva, e chiede se c'è un promemoria arrivato all'ora
  func passo() async {
    var c = URLComponents(url: base.appending(path: "api/status"), resolvingAgainstBaseURL: false)!
    c.queryItems = ["icona": "1", "ear": orecchio.stato.rawValue, "mode": lavora ? "lavora" : "attesa", "mic": String(format: "%.4f", orecchio.leggiPicco())]
      .map { URLQueryItem(name: $0.key, value: $0.value) }
    let r = try? await URLSession.shared.data(for: URLRequest(url: c.url!, timeoutInterval: 4))
    let s = r.flatMap { try? JSONSerialization.jsonObject(with: $0.0) as? [String: Any] }
    senzaServer = s == nil ? senzaServer + 1 : 0
    aggiornaGuasto()
    if let a = s?["agenda"] as? Int, a > 0, !lavora, parziale.isEmpty, !agendaInCorso, schermoVisto { chiedi("", perche: "", agenda: true) }
  }

  func manda(_ via: String, _ corpo: [String: Any], _ poi: (@MainActor (Int) -> Void)? = nil) {
    var r = URLRequest(url: base.appending(path: via), timeoutInterval: 10)
    r.httpMethod = "POST"; r.setValue("application/json", forHTTPHeaderField: "content-type")
    r.httpBody = try? JSONSerialization.data(withJSONObject: corpo)
    URLSession.shared.dataTask(with: r) { _, r, _ in if let poi { Task { @MainActor in poi((r as? HTTPURLResponse)?.statusCode ?? 0) } } }.resume()
  }
  func registra(_ riga: String) { manda("api/log", ["line": riga]) } // mai le frasi: solo di che tipo erano

  private func aggiornaGuasto() {
    let testi: [Orecchio.Stato: String] = [.negato: "Microfono negato: clicca", .manca: "Il Mac non sa trascrivere l'italiano", .muto: "Il microfono è muto", .guasto: "Riaccendo l'orecchio"]
    let nuovo = senzaServer >= 2 ? "Il server non risponde" : testi[orecchio.stato] ?? ""
    if nuovo != guasto { guasto = nuovo }
  }
}
