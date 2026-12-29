// È per O.S.C.A.R.? Le stesse regole dell'HUD (public/nome.js e public/oscar.js), qui in Swift: prove/icona.mjs le confronta.
import Foundation

let NOME = "oscar"

func norm(_ w: String) -> String {
  w.lowercased().folding(options: .diacriticInsensitive, locale: Locale(identifier: "it_IT")).filter { $0.isASCII && $0.isLetter }
}

func distanza(_ a: String, _ b: String) -> Int {
  let a = Array(a), b = Array(b)
  var riga = Array(0...b.count)
  for i in 0..<a.count {
    var sopra = riga
    sopra[0] = i + 1
    for j in 0..<b.count { sopra[j + 1] = min(riga[j + 1] + 1, sopra[j] + 1, riga[j] + (a[i] == b[j] ? 0 : 1)) }
    riga = sopra
  }
  return riga[b.count]
}

func parole(_ t: String) -> [String] { t.split(whereSeparator: \.isWhitespace).map(String.init) }
func eNome(_ w: String) -> Bool { let a = norm(w); return abs(a.count - NOME.count) <= 1 && distanza(a, NOME) <= 1 }

// La sigla puntata e «Oscar» hanno la stessa forma
func unisciSigla(_ t: String) -> String {
  t.replacingOccurrences(of: #"\bo[.\s]+s[.\s]+c[.\s]+a[.\s]+r\b\.?"#, with: "Oscar", options: [.regularExpression, .caseInsensitive])
}

// La frase senza il nome, se il nome c'è
func senzaNome(_ t: String) -> String? {
  var p = parole(t)
  guard let i = p.firstIndex(where: eNome) else { return nil }
  p.remove(at: i)
  return p.joined(separator: " ").trimmingCharacters(in: CharacterSet(charactersIn: " ,.:;!?"))
    + (t.trimmingCharacters(in: .whitespaces).hasSuffix("?") ? "?" : "")
}

// Le parole dopo cui una frase non è finita: si aspettano 2,6 s invece di 0,7. Gli accenti contano: «è» chiude, «e» no
private let SOSPESE = Set(("e ed o oppure ma però che cioè tipo quindi allora di del dello della dei degli delle a al allo alla ai agli alle " +
  "da dal dallo dalla dai dagli dalle in nel nello nella nei negli nelle con col per su sul sullo sulla sui tra fra il lo la i gli le " +
  "un uno una mi ti ci vi se non eh ehm uhm mh mm mmm beh insomma praticamente diciamo").split(separator: " ").map(String.init))
func incompleta(_ t: String) -> Bool {
  SOSPESE.contains((parole(t).last ?? "").lowercased().filter { $0.isLetter })
}

// «basta», «stop grazie», «Oscar, fermati», «Oscar, chiudi»: non diventano mai una domanda
private let STOP: Set = ["stop", "basta", "zitto", "fermati", "aspetta", "silenzio", "chiudi"]
private let CORTESIE = Set("un attimo momento cosi ok okay grazie va bene per favore adesso ora dai ti prego no".split(separator: " ").map(String.init))
func soloStop(_ t: String) -> Bool {
  let p = parole(t).map(norm).filter { !$0.isEmpty && !eNome($0) }
  return p.contains(where: STOP.contains) && p.allSatisfy { STOP.contains($0) || CORTESIE.contains($0) }
}

// Per il registro: quante parole, la prima e quella più simile al nome. Mai la frase
func indizio(_ t: String) -> String {
  let p = parole(t).map(norm).filter { !$0.isEmpty }
  let vicina = p.map { ($0, distanza($0, NOME)) }.min { $0.1 < $1.1 }
  return "\(p.count) parole; prima: \"\(p.first ?? "")\"" + (vicina.map { $0.1 <= 3 ? "; più simile a \(NOME): \"\($0.0)\" (distanza \($0.1))" : "" } ?? "")
}
