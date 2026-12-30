// L'orecchio: il microfono e il trascrittore di macOS (SpeechTranscriber), tutto sul Mac: l'audio della stanza non esce.
// Dà le parole mentre arrivano e dice quando la frase è finita. Il testo definitivo di macOS da solo arriva circa 2,6 s dopo la
// voce, e quello provvisorio perde l'ultima parola («apri l'HUD» → «apri», 30/12): a mezzo secondo di silenzio glielo si chiede.
import AVFoundation
import CoreAudio
import Speech

// Sempre il microfono del Mac (scelta di Tony, 30/12): quello delle cuffie va e viene, e a tratti manda zero assoluto. Un Mac che
// non ce l'ha usa quello predefinito
private func microfonoDelMac() -> AudioDeviceID? {
  var nome = "BuiltInMicrophoneDevice" as CFString, id = AudioDeviceID(kAudioObjectUnknown), n = UInt32(MemoryLayout<AudioDeviceID>.size)
  var via = AudioObjectPropertyAddress(mSelector: kAudioHardwarePropertyTranslateUIDToDevice, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
  let esito = withUnsafeMutablePointer(to: &nome) { AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &via, UInt32(MemoryLayout<CFString>.size), $0, &n, &id) }
  return esito == noErr && id != kAudioObjectUnknown ? id : nil
}

// Dal microfono (o da un file, nelle prove) al formato del trascrittore. Vive sul filo dell'audio.
private final class Condotto: @unchecked Sendable {
  let formato: AVAudioFormat
  let uscita: AsyncStream<AnalyzerInput>.Continuation
  let onBlocco: @Sendable (_ dB: Float, _ secondi: Double) -> Void
  private var conv: AVAudioConverter?
  private var secondi = 0.0

  init(formato: AVAudioFormat, uscita: AsyncStream<AnalyzerInput>.Continuation, onBlocco: @escaping @Sendable (Float, Double) -> Void) {
    self.formato = formato; self.uscita = uscita; self.onBlocco = onBlocco
  }

  func ricevi(_ b: AVAudioPCMBuffer) {
    if conv?.inputFormat != b.format { conv = AVAudioConverter(from: b.format, to: formato); conv?.primeMethod = .none }
    guard let conv, let out = AVAudioPCMBuffer(pcmFormat: formato,
      frameCapacity: AVAudioFrameCount(Double(b.frameLength) * formato.sampleRate / b.format.sampleRate) + 64) else { return }
    var dato = false
    conv.convert(to: out, error: nil) { _, stato in
      if dato { stato.pointee = .noDataNow; return nil }
      dato = true; stato.pointee = .haveData; return b
    }
    guard out.frameLength > 0 else { return }
    secondi += Double(out.frameLength) / formato.sampleRate
    uscita.yield(AnalyzerInput(buffer: out))
    onBlocco(Self.decibel(b), secondi)
  }

  static func decibel(_ b: AVAudioPCMBuffer) -> Float { // -160 = zero assoluto: il microfono è muto
    guard let c = b.floatChannelData?[0], b.frameLength > 0 else { return -160 }
    var somma: Float = 0
    for i in 0..<Int(b.frameLength) { somma += c[i] * c[i] }
    return max(-160, 10 * log10(max(somma / Float(b.frameLength), 1e-16)))
  }
}

@MainActor final class Orecchio {
  enum Stato: String { case preparo, acceso, negato, manca, muto, guasto }

  var onParziale: (String) -> Void = { _ in }
  var onFrase: (_ testo: String, _ inizio: Date, _ fineVoce: Date) -> Void = { _, _, _ in }
  var onLivello: (Float) -> Void = { _ in }
  var onStato: (Stato) -> Void = { _ in }
  private(set) var stato = Stato.preparo { didSet { if stato != oldValue { onStato(stato) } } }
  private(set) var picco: Float = 0 // il più forte dall'ultima lettura, per il registro

  private var motore: AVAudioEngine? // uno nuovo a ogni accensione: quello vecchio ricorda la velocità del microfono di prima
  private var analizzatore: SpeechAnalyzer?
  private var condotto: Condotto?
  private var lettore: Task<Void, Never>?
  private var giro = 0          // un avvio nuovo rende vecchi i risultati e i blocchi di quello prima
  private var riprova: Task<Void, Never>?
  private let file: URL?        // solo per le prove

  private var finali = "", volatili = ""
  private var taglio = 0.0, sentiti = 0.0 // secondi di audio: fin dove è già stata decisa una frase, e quanti ne sono arrivati
  private var inizio: Date?, cambiato = Date.distantPast, voce = Date.distantPast
  private var chiesto: Date?, pronto = false // il testo definitivo di questo silenzio: chiesto, arrivato
  private var fondo: Float = -60
  private var ultimoBlocco = Date(), ultimoSuono = Date()
  private var orologio: Timer?, guardia: Timer?

  init(file: URL? = nil) { self.file = file }

  func accendi() {
    riprova?.cancel()
    Task { await parti() }
    guardia?.invalidate()
    guardia = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.controlla() } }
    if file == nil {
      NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: nil, queue: .main) { [weak self] n in
        let chi = n.object as AnyObject?
        MainActor.assumeIsolated { if let self, chi === self.motore { self.riparti(tra: 0.5) } } // cuffie, monitor, microfono cambiato
      }
    }
  }

  func spegni() {
    giro += 1
    guardia?.invalidate(); orologio?.invalidate(); orologio = nil; riprova?.cancel()
    smonta()
  }

  func leggiPicco() -> Float { defer { picco = 0 }; return picco }

  private func smonta() {
    motore?.inputNode.removeTap(onBus: 0)
    motore?.stop(); motore = nil
    condotto?.uscita.finish(); condotto = nil
    lettore?.cancel(); lettore = nil
    let a = analizzatore; analizzatore = nil
    Task { await a?.cancelAndFinishNow() }
    finali = ""; volatili = ""; taglio = 0; sentiti = 0; inizio = nil; chiesto = nil; pronto = false
  }

  private func riparti(tra s: Double) {
    riprova?.cancel()
    riprova = Task { try? await Task.sleep(for: .seconds(s)); if !Task.isCancelled { await parti() } }
  }

  // Senza blocchi da 4 s il motore si è fermato (il Mac si è svegliato, il microfono è sparito); 30 s di zero assoluto: muto
  private func controlla() {
    guard file == nil, analizzatore != nil else { return }
    if -ultimoBlocco.timeIntervalSinceNow > 4 { riparti(tra: 0); return }
    if -ultimoSuono.timeIntervalSinceNow > 30 { stato = .muto } else if stato == .muto { stato = .acceso }
  }

  private func parti() async {
    giro += 1
    let mio = giro
    smonta()
    if file == nil {
      switch AVCaptureDevice.authorizationStatus(for: .audio) {
      case .authorized: break
      case .notDetermined: guard await AVCaptureDevice.requestAccess(for: .audio) else { fallthrough }
      default: stato = .negato; riparti(tra: 10); return
      }
      guard mio == giro else { return }
    }
    do {
      let italiano = Locale(identifier: "it-IT")
      guard SpeechTranscriber.isAvailable, await SpeechTranscriber.supportedLocale(equivalentTo: italiano) != nil else { stato = .manca; return }
      // audioTimeRange: per sapere quali parole sono di una frase già decisa
      let tr = SpeechTranscriber(locale: italiano, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [.audioTimeRange])
      if let r = try await AssetInventory.assetInstallationRequest(supporting: [tr]) { stato = .preparo; try await r.downloadAndInstall() }
      guard let formato = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [tr]) else { stato = .manca; return }
      let an = SpeechAnalyzer(modules: [tr])
      let contesto = AnalysisContext()
      contesto.contextualStrings[.general] = ["Oscar", "HUD"]
      try await an.setContext(contesto)
      let (flusso, uscita) = AsyncStream<AnalyzerInput>.makeStream()
      try await an.start(inputSequence: flusso)
      guard mio == giro else { await an.cancelAndFinishNow(); return }
      analizzatore = an
      let c = Condotto(formato: formato, uscita: uscita) { [weak self] dB, s in
        DispatchQueue.main.async { MainActor.assumeIsolated { self?.blocco(dB, s, mio) } }
      }
      condotto = c
      lettore = Task { [weak self] in
        do {
          for try await r in tr.results { self?.risultato(r.text, finale: r.isFinal, mio) }
        } catch {
          guard let self, mio == self.giro, !Task.isCancelled else { return }
          FileHandle.standardError.write(Data("[icona] il trascrittore si è fermato: \(error.localizedDescription)\n".utf8))
          self.stato = .guasto; self.riparti(tra: 2)
        }
      }
      ultimoBlocco = Date(); ultimoSuono = Date()
      if let file { suona(file, in: c) } else {
        let m = AVAudioEngine(), mac = microfonoDelMac()
        motore = m
        if let mac { try m.inputNode.auAudioUnit.setDeviceID(mac) }
        // Se la velocità che il motore ricorda non è quella del microfono, installTap lancia un'eccezione, macOS la inghiotte e
        // l'icona cade al primo timer (14 volte il 30/12, con le cuffie Bluetooth: 48.000 → 24.000)
        let f = m.inputNode.outputFormat(forBus: 0)
        guard f.sampleRate > 0, f.channelCount > 0, f.sampleRate == m.inputNode.inputFormat(forBus: 0).sampleRate else { stato = .guasto; riparti(tra: 1); return }
        m.inputNode.installTap(onBus: 0, bufferSize: AVAudioFrameCount(f.sampleRate / 10), format: f) { b, _ in c.ricevi(b) }
        m.prepare(); try m.start()
        FileHandle.standardError.write(Data("[icona] ascolto dal microfono \(mac == nil ? "predefinito" : "del Mac")\n".utf8))
      }
      stato = .acceso
    } catch {
      guard mio == giro else { return }
      FileHandle.standardError.write(Data("[icona] l'orecchio non parte: \(error.localizedDescription)\n".utf8))
      stato = .guasto; riparti(tra: 5)
    }
  }

  private func blocco(_ dB: Float, _ secondi: Double, _ mio: Int) {
    guard mio == giro else { return }
    let ora = Date()
    sentiti = secondi; ultimoBlocco = ora
    if dB > -120 { ultimoSuono = ora }
    picco = max(picco, pow(10, dB / 20))
    // il fondo della stanza scende subito e risale piano (1 dB al secondo): la voce è 9 dB sopra
    fondo = dB < fondo ? max(dB, -75) : min(fondo + 0.1, -25)
    if dB > fondo + 9 { voce = ora }
    onLivello(max(0, min(1, (dB - fondo) / 35)))
  }

  private func risultato(_ t: AttributedString, finale: Bool, _ mio: Int) {
    guard mio == giro else { return }
    var nuovo = "" // solo le parole dette dopo l'ultima frase decisa
    for r in t.runs {
      if let tempo = r.audioTimeRange, tempo.start.seconds + tempo.duration.seconds / 2 < taglio { continue }
      nuovo += String(t[r.range].characters)
    }
    let prima = finali + volatili
    if !nuovo.isEmpty, !finali.isEmpty, finali.last?.isWhitespace == false, nuovo.first?.isWhitespace == false { nuovo = " " + nuovo }
    if finale { finali += nuovo; volatili = "" } else { volatili = nuovo }
    let testo = unisciSigla(finali + volatili).trimmingCharacters(in: .whitespacesAndNewlines)
    guard finali + volatili != prima, testo.contains(where: \.isLetter) else { return }
    cambiato = Date()
    if inizio == nil { inizio = min(cambiato, voce).addingTimeInterval(-0.3) } // la prima parola è di poco fa
    onParziale(testo)
    if orologio == nil {
      orologio = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.finita() } }
    }
  }

  // La frase è finita? 0,7 s di silenzio e il testo definitivo in mano. Se la stanza non tace mai (musica, ventola), bastano le
  // parole ferme da 1,5 s. Solo il nome, o una frase a metà: di più
  private func finita() {
    let testo = unisciSigla(finali + volatili).trimmingCharacters(in: .whitespacesAndNewlines)
    guard !testo.isEmpty, let da = inizio else { orologio?.invalidate(); orologio = nil; return }
    let soloNome = parole(testo).allSatisfy(eNome), attesa = soloNome ? 1.6 : incompleta(testo) ? 2.6 : 0.7
    let zitto = -voce.timeIntervalSinceNow, fermo = -cambiato.timeIntervalSinceNow
    let troppo = -da.timeIntervalSinceNow > 40
    if let c = chiesto, voce > c { chiesto = nil; pronto = false } // ha ripreso a parlare
    if chiesto == nil, zitto >= 0.45 || fermo >= attesa + 0.5 || troppo {
      let ora = Date(), a = analizzatore, t = CMTime(seconds: sentiti, preferredTimescale: 16000)
      chiesto = ora
      Task { try? await a?.finalize(through: t); if chiesto == ora { pronto = true } }
    }
    guard let c = chiesto, pronto || -c.timeIntervalSinceNow > 1, zitto >= attesa || fermo >= attesa + 0.8 || troppo else { return }
    taglio = sentiti
    finali = ""; volatili = ""; inizio = nil; chiesto = nil; pronto = false
    orologio?.invalidate(); orologio = nil
    onFrase(testo, da, min(voce, cambiato))
  }

  // Le prove: un file al posto del microfono, a velocità reale, poi silenzio
  private func suona(_ url: URL, in c: Condotto) {
    let mio = giro
    Task.detached { [weak self] in
      guard let f = try? AVAudioFile(forReading: url) else { return }
      let passo = AVAudioFrameCount(f.processingFormat.sampleRate / 10), da = Date()
      var n = 0
      while let b = AVAudioPCMBuffer(pcmFormat: f.processingFormat, frameCapacity: passo) {
        if f.framePosition < f.length { try? f.read(into: b, frameCount: passo) } else {
          b.frameLength = passo
          for i in 0..<Int(passo) { b.floatChannelData?[0][i] = Float.random(in: -0.0005...0.0005) }
        }
        if await self?.giro != mio { return }
        c.ricevi(b); n += 1
        let att = da.addingTimeInterval(Double(n) / 10).timeIntervalSinceNow
        if att > 0 { try? await Task.sleep(for: .seconds(att)) }
      }
    }
  }
}
