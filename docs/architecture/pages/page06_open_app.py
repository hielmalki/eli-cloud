# -*- coding: utf-8 -*-
"""Seite 06 · Eine geteilte App öffnen: der lokale Ablauf, dazu der Vergleich mit Produktion."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

PANEL = ('rounded=1;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;fontSize=15;'
         'align=left;verticalAlign=top;spacing=12;')


def build():
    p = Page('p06', '06 · Opening a shared app', 1800)
    p.heading('06 · Opening a shared app', 40, 20, 1720, 27)
    p.box('IST lokal und in Produktion · Das Diagramm zeigt den lokalen Ablauf (ein Projekt, Host ssc-app.localhost:5180). '
          'In Produktion läuft derselbe Kern (backend/appGateway.mjs) unter <projekt-id>.eli-cloud.app, mit dem Zustand in '
          'PostgreSQL. Den Ablauf in Produktion und die Unterschiede zeigt Seite 16.',
          40, 70, 1720, 55, TEXT + 'fontSize=15;fontColor=#475569;')

    y = p.sequence(
        ['Member browser', 'Platform backend :3001', 'Local app gateway :5180', 'PostgreSQL', 'App Lambda (AWS)'],
        [(0, 1, 'click "Open app" → POST /api/projects/:id/launch'),
         (1, 3, 'account, grant, project enabled, MCP connected, active deployment'),
         (1, 0, 'one-time ticket (30 s) + gateway address'),
         (0, 2, 'hidden form POST /_ssc/launch in a new tab, ticket in the body'),
         (2, 3, 'use ticket once · check access again'),
         (2, 0, 'Set-Cookie ssc_app · 303 to /'),
         (0, 2, 'GET / with cookie ssc_app (GET and HEAD only)'),
         (2, 3, 'read platform session · appVersion(): active lambda_version'),
         (2, 4, 'Invoke RequestResponse, Qualifier = version, no cookies passed on'),
         (4, 2, 'statusCode + body'),
         (2, 0, 'response with CSP and no-store')])

    y += 10
    p.box('A · Warum Ticket, eigener Host und eigenes Cookie?', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    p.box('Die App läuft auf einer anderen Adresse\n\n· Code von Kunden darf nie auf der Plattform-Adresse laufen. '
          'Sonst könnte er das Plattform-Cookie benutzen.\n· Lokal ist das ssc-app.localhost:5180. Eine falsche '
          'Host-Angabe bekommt 421.\n· Die Antwort sperrt Einbettung (frame-ancestors none) und Zwischenspeicher (no-store).\n'
          '· Anfragen von Service Workern bekommen 403.',
          40, y, 840, 215, PANEL % ('#eef2ff', '#6366f1'))
    p.box('Das Ticket und das App-Cookie\n\n· Das Ticket gilt 30 Sekunden und nur einmal.\n'
          '· Es wandert im Formular-Body, nie in der Adresszeile. So landet es nicht in Verlauf oder Logs.\n'
          '· Das Gateway prüft den Origin und beim Einlösen den Zugriff noch einmal.\n'
          '· ssc_app ist HttpOnly, SameSite=Lax und gilt 60 Minuten.\n'
          '· Plattform-Cookies gehen nie an die App. Nur host und accept werden weitergegeben.',
          920, y, 840, 215, PANEL % ('#ecfdf5', '#059669'))
    y += 245

    p.box('B · Lokal gegen Produktion', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    y = p.grid(y, [('', 250), ('Lokal (npm run dev)', 700), ('Produktion (Seite 16)', 770)], [
        ('Eingang', 'eigener Express-Server auf 127.0.0.1:5180', 'Router /api/app-gateway in der Plattform-Lambda, davor Cloudflare Worker und API Gateway'),
        ('Adresse', 'ssc-app.localhost:5180', '<projekt-id>.eli-cloud.app, eine andere Website als eli-cloud.com'),
        ('Ticket / Code', 'im Arbeitsspeicher, 30 s, einmal', 'Ticket in PostgreSQL (Tabelle app_gateway_tokens), nur als Hash, 30 s, einmal, an ein Projekt gebunden'),
        ('App-Sitzung', 'im Arbeitsspeicher, 60 min, max. 1000 Einträge', 'Hash in PostgreSQL, 60 min, an ein Projekt gebunden'),
        ('Cookie', 'ssc_app', '__Host-ssc_app, Secure, HttpOnly, ohne Domain-Attribut'),
        ('Prüfung je Anfrage', 'Sitzung + Freigabe + aktive Version', 'dasselbe, dazu Projekt aus dem Host, den der Worker setzt (x-ssc-app-host)'),
        ('Antwort der App', 'wird durchgereicht, Fehler → 502', 'nur der Inhaltstyp wird übernommen, Set-Cookie der App entfällt'),
        ('Fehlerfall', '401 → Login, 403 → Text', 'Datenbank nicht erreichbar → 502 (fail closed)'),
    ], fill_for=lambda r, c, t: '#fffbeb' if c == 2 else None)
    p.box('Hinweis: Den Entwurf vom 03.11.2026 (CloudFront, eigene Gateway-Lambda) hat die gebaute Lösung nicht übernommen. '
          'Die Unterschiede und Gründe stehen auf Seite 16, Teil D.', 40, y + 10, 1720, 50, TEXT + 'fontSize=15;fontColor=#9a3412;')
    y += 80

    p.notes(y,
            'Das Diagramm zeigt, wie ein Member eine freigegebene App öffnet.\n'
            'Beim Klick prüft die Plattform alle Rechte und gibt ein Ticket aus. Es gilt 30 Sekunden und '
            'nur einmal.\n'
            'Der Browser öffnet damit in einem neuen Tab das App-Gateway. Das Gateway setzt ein eigenes '
            'Cookie.\n'
            'Bei jeder weiteren Anfrage prüft es erneut, ob die Person noch Zugriff hat. Dann ruft es die '
            'aktive Version der App-Lambda auf.\n'
            'Lokal läuft das auf deinem Rechner. In Produktion gilt derselbe Ablauf mit anderer Adresse und Zustand in der Datenbank (Seite 16).',
            [('Same-Origin-Policy',
              'Ein Browser trennt Webseiten nach ihrer Adresse. Darum braucht Kundencode eine eigene Adresse.',
              'docs/architecture/private-app-access.md, Abschnitt Infrastructure contract'),
             ('Einmal-Ticket (Handoff)',
              'Ein kurzlebiges Ticket gibt Rechte weiter, ohne das Plattform-Cookie zu verraten.',
              'backend/localAppGateway.mjs:60-72, 129-134'),
             ('Prüfung bei jeder Anfrage',
              'Rechte werden nicht nur beim Öffnen geprüft. Ein Widerruf wirkt bei der nächsten Anfrage.',
              'backend/platform.mjs:134-146 (appVersion)'),
             ('Lambda Invoke mit Version',
              'Das Gateway ruft eine feste, veröffentlichte Version auf. So läuft nie "irgendein" Stand.',
              'backend/localAppGateway.mjs:87-103'),
             ('Fail closed',
              'Wenn eine Prüfung nicht möglich ist, wird abgelehnt, nicht erlaubt.',
              'docs/architecture/private-app-access.md, Abschnitt Every request')],
            ['Warum läuft die App nicht unter derselben Adresse wie die Plattform? Was könnte Kundencode '
             'sonst tun?',
             'Warum wird das Ticket per verstecktem Formular gesendet und nicht als Link mit ?ticket=…?',
             'Dem Member wird die Freigabe entzogen, während sein Tab offen ist. Wann merkt die App das?',
             'Warum gibt das Gateway die Plattform-Cookies nicht an die App-Lambda weiter?',
             'Warum zeigt die Oberfläche "Browser access is not configured", wenn SSC_APP_DOMAIN fehlt, und welche '
             'Zeile in backend/platform.mjs entscheidet das?'])
    return p
