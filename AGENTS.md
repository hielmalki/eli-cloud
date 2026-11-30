# Arbeitsregeln für dieses Repository

## Git-Workflow

- Jeden abgeschlossenen kleinen Task unmittelbar mit einem eigenen Git-Commit sichern. Nicht auf eine zusätzliche Commit-Aufforderung warten.
- Bei größeren Tasks vor der ersten Änderung einen neuen Feature-Branch mit dem Präfix `codex/` und einem verständlichen Tasknamen erstellen, beispielsweise `codex/project-sharing`.
- Neue Feature-Branches vom aktuellen `dev`-Stand ableiten. Falls `dev` noch nicht existiert, zuerst die lokale und entfernte Branch-Struktur sowie die gültige Integrationsbasis prüfen und `dev` daraus anlegen. Bestehende Arbeit dabei erhalten.
- Zusammenhängende, abgeschlossene Teilschritte größerer Tasks ebenfalls einzeln committen. Kleine Folgeaufgaben auf dem zum Task gehörenden Feature-Branch bearbeiten.
- Nach Abschluss und erfolgreicher Prüfung eines größeren Tasks den Feature-Branch in `dev` mergen. Nicht direkt nach `main`, `master`, `stage` oder `prod` mergen.
- Die vorgesehene Integrationsreihenfolge lautet: **Feature-Branch → dev → stage → prod**.
- **Aktuelle Grenze: nur bis einschließlich `dev` arbeiten.** Keine Merges von `dev` nach `stage` oder von `stage` nach `prod` durchführen, solange der Nutzer diese Grenze nicht ausdrücklich erweitert. Keine Stage- oder Produktionsdeployments aus diesem Workflow ableiten.

## Vor jedem Commit und Merge

- Diff prüfen und die für die Änderung sinnvollen Tests bzw. Checks ausführen. Kleine Dokumentationsänderungen benötigen keinen vollständigen Anwendungstestlauf.
- Nur die Änderungen des abgeschlossenen Tasks aufnehmen. Bereits vorhandene, fremde oder noch nicht abgeschlossene Änderungen nicht beiläufig mit committen, verwerfen oder überschreiben.
- Keine Zugangsdaten, `.env.local`, lokalen Datenbanken, Sicherungen oder temporären Testartefakte committen.
- Verständliche Commit-Nachrichten verwenden, die das Ergebnis der Änderung beschreiben.
- Bei nicht bestandenen Prüfungen den Fehler beheben; unfertige Arbeit nicht als erfolgreich abgeschlossenen Task behandeln.
- Im Abschluss kurz den Commit und bei einem Merge den Zielbranch nennen. Einen Push nur dann als erfolgt melden, wenn er tatsächlich erfolgreich ausgeführt wurde.

## Lesbarer Code

- Schreibe Code für Menschen, die den Ablauf zum ersten Mal lesen. Verwende aussagekräftige Namen, konsistente Einrückung und Leerzeichen um Operatoren sowie nach Kommas.
- Schreibe eine Anweisung pro Zeile. Setze Bedingungen, Fehlerbehandlung und Schleifen in eigene Blöcke. Verteile längere Aufrufe, Objektliterale, JSX und SQL-Abfragen über mehrere Zeilen.
- Trenne fachlich unterschiedliche Abschnitte mit Leerzeilen. Nutze Kommentare für den Zweck und die Gründe einer Entscheidung. Der Code selbst soll den Ablauf erkennen lassen.
- Bewahre den Stil der umliegenden Dateien, soweit er die Lesbarkeit unterstützt. Halte reine Formatierungsänderungen von fachlichen Änderungen getrennt.
