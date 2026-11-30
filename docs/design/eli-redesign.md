# eli-Cloud-Redesign im Frontend (Stand 26.11.2026)

Das Design-System liegt unverändert in `src/styles/eli/` (`tokens.css`, `bundle.css`), eigene Ergänzungen in
`bridge.css` und `app.css`. Backend, API-Aufrufe und App-Adressen sind unverändert. `/team` leitet auf `/people`
weiter, `/account` auf `/settings`.

## Sichtbar, aber noch ohne Backend

Ein Klick zeigt nur „… is still in development.“ (`src/components/useInDevelopment.ts`) und ändert nichts.

- Workspace wechseln, globale Suche, Listenansicht
- Dateien ablegen, Git-Import
- Live-Vorschau der App, Logs, App umbenennen
- Zugriff per Passwort oder öffentlich
- Name und Passwort ändern, Zwei-Faktor verwalten, Liste aller verbundenen KI-Tools
- Tarife Free, Pro, Enterprise (Vorschlag aus Atlas-Seite 19)

Wird eine Funktion gebaut, ersetzt ihr echter Aufruf an dieser Stelle den Hinweis.

## Wo die Plattform bewusst vom Entwurf abweicht

- Der Entwurf zeigt nach dem Build „Vorschau ansehen, dann veröffentlichen“. Das Backend veröffentlicht nach dem
  Upload von selbst. Die Spur hat deshalb vier Schritte (Connect, Upload, Build, Deploy) und endet bei der laufenden App.
- Die Adresse einer App steht erst nach dem Veröffentlichen fest, sie leitet sich nicht aus dem Namen ab.
- Kacheln zeigen gezeichnete Platzhalter, weil keine Vorschaubilder gespeichert werden.
- Zeiten in der Schrittliste erscheinen nur, wo das Backend einen Zeitpunkt liefert. Für das Ende des Builds gibt es keinen.
- Wird derselbe Quellstand erneut hochgeladen, legt das Backend keinen neuen Release an. Das Fenster wartet dann weiter
  auf den Upload.
