# Dauer eines Deployments

Stand 26.11.2026.

## Ausgangslage: Release f241328f in Produktion, 3:36 von der Freigabe bis live

| Abschnitt | Zeit | Ursache |
|---|---|---|
| `start_build` scheitert, neuer Versuch | 77 s | Frisch angelegte Build-Rolle, CodeBuild kann sie noch nicht übernehmen. Der neue Versuch wartete auf den Minutentakt |
| CodeBuild | 90 s | Image-Build ohne Cache auf der kleinen Maschine |
| `publish_version` wartet | 29 s | Nächster Versuch erst mit dem Minutentakt |
| `activate_alias` | 18 s | Kaltstart eines 150-MB-Images |

## Vergleich Netlify (Beispiel-App ssc-task-list)

| Weg | Dauer | Was passiert |
|---|---|---|
| CLI, `netlify deploy --prod --dir dist` | ca. 6 s | Gebaut wird lokal, hochgeladen werden nur fehlende Dateien |
| MCP, Werkzeug `deploy-site` | 23 s | Das Werkzeug liefert einen `npx`-Befehl. Der lädt den Quellcode hoch, Netlify baut selbst. Enthält den Download des `npx`-Pakets |

Übernommen: ein Werkzeug, das einen einzigen Befehl liefert, und nur fehlende Dateien hochladen.

## Neu: gemessen nur lokal

Seit dem 26.11.2026 in AWS ausgerollt und dort ausprobiert. Zeiten aus AWS sind hier noch nicht eingetragen.

`npm run test:fast-deploy` nutzt echtes PostgreSQL und das echte Publish-Skript. S3 und Lambda
sind nachgebildet, deshalb fehlen Netzwerk und AWS-Zeiten.

| Weg | Lokal | Ziel in AWS (nicht gemessen) |
|---|---|---|
| statisch | 0,1–0,5 s | 2–5 s |
| Node-ZIP über den Worker | ca. 4 s | 5–10 s |
| Image | unverändert | – |

## Offen

- Zeiten der schnellen Wege in AWS messen und hier eintragen.
- Der Image-Weg ist nur beim Warten schneller geworden. Ein eigenes Build-Image, ein Build-Cache
  und das frühere Anlegen der IAM-Rollen sind nicht umgesetzt.
