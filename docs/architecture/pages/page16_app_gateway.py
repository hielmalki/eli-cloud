# -*- coding: utf-8 -*-
"""Seite 16 · App-Gateway in Produktion: eine veröffentlichte App im Browser öffnen (gebaut)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

PANEL = ('rounded=1;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;fontSize=15;'
         'align=left;verticalAlign=top;spacing=12;')


def panel(p, y, title, lines, fill, stroke, x=40, w=1720):
    """Kasten mit Überschrift und Aufzählung. Gibt das neue y zurück."""
    text = title + '\n\n' + '\n'.join(lines)
    height = p.count_lines(text, int((w - 24) / 8.2)) * 21 + 30
    p.box(text, x, y, w, height, PANEL % (fill, stroke))
    return y + height + 24


def build():
    p = Page('p16', '16 · App gateway in production', 1800)
    p.heading('16 · App gateway in production', 40, 20, 1720, 27)
    p.box('IST seit 22.11.2026 · Gebaut und in Produktion geprüft: test4 (Version 1) lässt sich unter '
          '<projekt-id>.eli-cloud.app öffnen. Das Gateway läuft in der Plattform-Lambda (backend/appGateway.mjs) und '
          'ruft die private Lambda ssc-app-<id> auf. Gegenüber dem Entwurf vom 03.11.2026 (CloudFront, eigene '
          'Gateway-Lambda) gibt es keine zusätzliche Lambda und keine zusätzliche HTTP API. Die Anfragen an '
          'Cloudflare, API Gateway und Plattform-Lambda laufen wie bei jeder anderen Anfrage (Seite 01). Der '
          'Cloudflare Worker ist in den Schritten unten nur dort eingezeichnet, wo er etwas entscheidet.',
          40, 70, 1720, 95, TEXT + 'fontSize=15;fontColor=#475569;')

    y = p.sequence(
        ['Member browser', 'Cloudflare Worker', 'Platform Lambda', 'PostgreSQL', 'App Lambda'],
        [(0, 1, 'GET https://<id>.eli-cloud.app/ (no cookie yet)'),
         (1, 2, '/api/app-gateway/ + x-ssc-app-host, client value dropped'),
         (2, 0, '303 to eli-cloud.com/shared/<id> (sign in, no app data)'),
         (0, 2, 'on eli-cloud.com: "Open app" = POST /api/projects/:id/launch'),
         (2, 3, 'session, grant, active deployment · store ticket hash (30 s)'),
         (2, 0, 'one-time ticket + https://<id>.eli-cloud.app/_ssc/launch'),
         (0, 2, 'hidden form POST /_ssc/launch, ticket in the body, Origin eli-cloud.com'),
         (2, 3, 'delete ticket (once) · recheck access · store session hash (60 min)'),
         (2, 0, 'Set-Cookie __Host-ssc_app (Secure, HttpOnly) · 303 to /'),
         (0, 2, 'GET / with the app cookie (GET and HEAD only)'),
         (2, 3, 'app session, platform session, grant, active lambda_version'),
         (2, 4, 'Invoke ssc-app-<id>, Qualifier = version, IPv6 endpoint'),
         (4, 2, 'statusCode + body'),
         (2, 0, 'response: content-type only, no-store, no cookie from the app')],
        y_top=190, step=62)

    y += 20
    p.box('A · Zwei Websites: Plattform und Apps', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Adresse', 330), ('Wofür', 560), ('Was der Worker (workers/entry.js) damit macht', 830)], [
        ('eli-cloud.com', 'Plattform: Oberfläche und /api', 'Assets aus dist/, /api/* an das API Gateway'),
        ('mcp.eli-cloud.com', 'MCP-Adresse für KI-Agenten', 'wird zu /api/mcp umgelenkt'),
        ('mcp.eli-cloud.app', 'alte MCP-Adresse, läuft vorerst weiter', 'wird zu /api/mcp umgelenkt, vor der Prüfung auf App-Hosts, damit sie nicht als App gilt'),
        ('<projekt-id>.eli-cloud.app', 'eine Adresse je veröffentlichter App', 'nur gültige UUIDs. Weiter an /api/app-gateway, dazu setzt der Worker x-ssc-app-host'),
        ('eli-cloud.app, www.eli-cloud.app', 'alte Hauptadresse', '308-Umleitung auf eli-cloud.com mit Pfad und Query. Alte Links, auch das Publish-Skript, funktionieren weiter'),
        ('jeder andere Name unter eli-cloud.app', 'nichts', '404, nichts wird weitergeleitet'),
    ], fill_for=lambda r, c, t: '#fffbeb' if r == 3 else None)
    y += 30
    p.box('Warum zwei Domains? Ein Browser rechnet alle Subdomains einer Domain zur selben Website. Läge eine App unter '
          'eli-cloud.com, könnte ihr JavaScript Cookies der Plattform setzen oder die Anmeldung stören. Darum prüft '
          'backend/config.mjs beim Start: SSC_APP_DOMAIN darf weder dieselbe Domain noch Ober- oder Unterdomain von '
          'APP_ORIGIN sein, sonst startet das Backend nicht.',
          40, y, 1720, 75, TEXT + 'fontSize=15;fontColor=#9a3412;')
    y += 100

    p.box('B · Bausteine', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Baustein', 360), ('Wo', 470), ('Aufgabe', 890)], [
        ('Cloudflare Worker', 'workers/entry.js, wrangler.jsonc', 'Routing nach Host, setzt x-ssc-app-host und entfernt eine vom Client mitgeschickte Kopfzeile dieses Namens, auch bei /api und MCP'),
        ('DNS und Route', 'Cloudflare, Zone eli-cloud.app', 'Wildcard-Eintrag * (AAAA 100::, proxied) als Platzhalter, dazu die Worker-Route *.eli-cloud.app/*. Antworten kommen immer vom Worker'),
        ('Gateway-Kern', 'backend/appGateway.mjs', 'Ticket einlösen, Sitzung prüfen, Freigabe prüfen, App aufrufen, Antwort filtern. Eine Datei für lokal und Produktion'),
        ('Produktions-Adapter', 'backend/productionAppGateway.mjs', 'Projekt aus dem Host x-ssc-app-host, Zustand in PostgreSQL, Cookie __Host-ssc_app, Zeitlimit 10 s, Lambda-Client mit Dual-Stack-Endpunkt'),
        ('Lokaler Adapter', 'backend/localAppGateway.mjs', 'Ein Projekt, Host ssc-app.localhost:5180, Zustand im Arbeitsspeicher. Derselbe Kern'),
        ('Zustand', 'backend/appGatewayState.mjs, Migration 015', 'Tabelle app_gateway_tokens: Tickets und Sitzungen als SHA-256-Hash, mit Projekt, Hash der Plattform-Sitzung und Ablauf'),
        ('Einbindung', 'backend/app.mjs, backend/lambda.mjs', 'Der Router hängt unter /api/app-gateway vor Session und CSRF der Plattform. Nur aktiv, wenn SSC_APP_DOMAIN gesetzt ist'),
        ('Adresse im Projekt', 'backend/platform.mjs', 'can_launch gilt, sobald die Domain gesetzt ist. app_url liefert https://<id>.eli-cloud.app für Share-Link und Publish-Seite'),
        ('Recht in AWS', 'IAM der Plattform-Lambda-Rolle', 'lambda:InvokeFunction nur auf ssc-app-*:* (nummerierte Versionen), als Inline-Policy von Hand angelegt'),
    ])
    y += 30

    y = panel(p, y, 'C · Wie die Sicherheit gebaut ist (alle Punkte sind im Code und in Tests)', [
        '· Das Projekt kommt nur aus x-ssc-app-host, nie aus dem Pfad oder einem Header des Clients. Der Wert muss genau <UUID>.<App-Domain> sein, sonst 421.',
        '· Ein Ticket gilt 30 Sekunden und einmal (DELETE ... RETURNING). Es gehört zu einem Projekt. Ein Ticket von Projekt A funktioniert nicht an Host B.',
        '· Tickets und Sitzungen liegen nur als Hash in der Datenbank. Auch die Plattform-Sitzung wird nur als Hash referenziert. Ein Auszug der Tabelle reicht nicht, um sich als Nutzer auszugeben.',
        '· /_ssc/launch verlangt den Origin der Plattform. Ein Browser kann diese Kopfzeile nicht fälschen.',
        '· Bei jeder Anfrage: Cookie, Sitzung des richtigen Projekts, Plattform-Sitzung, aktuelle Freigabe und aktive Version (Platform.appVersion). Entzug der Freigabe: 403 ab der nächsten Anfrage. Abmeldung: Weiterleitung zur Anmeldung.',
        '· Die App sieht nie ein Cookie. Weitergegeben werden nur host und accept. Von der Antwort der App zählt nur der Inhaltstyp. Set-Cookie und Weiterleitungen der App entfallen.',
        '· Antwort mit Cache-Control: private, no-store, frame-ancestors none und Service-Worker-Sperre. Nur GET und HEAD.',
        '· Fehler führen zu 502, nicht zu einem durchgelassenen Aufruf. Zeitlimit 10 s, ein FunctionError der App wird zu 502.',
    ], '#ecfdf5', '#059669')

    y = panel(p, y, 'D · Was anders ist als im Entwurf vom 03.11.2026 und warum', [
        '· Keine eigene Gateway-Lambda und keine eigene HTTP API: Die Plattform-Lambda ist schon in der VPC, liest die Datenbank und hat IPv6-Ausgang. Das spart Betrieb und Verbindungen. Dafür teilen sich Plattform und Apps das Aufruflimit der HTTP API.',
        '· Keine Übergabe per Weiterleitung mit Browser-Bindung. Das Ticket kommt aus der eingeloggten Oberfläche (POST mit CSRF) und wandert im Formular-Body. Das ist dieselbe Technik wie lokal.',
        '· Aufgerufen wird die nummerierte Version der aktiven Bereitstellung (lambda_version), nicht der Alias live. Eine Rücknahme wirkt, sobald die aktive Bereitstellung wechselt.',
        '· Kein Geheimnis zwischen Worker und Gateway. Gefälschte x-ssc-app-host-Werte bringen ohne Ticket oder Sitzung nichts, weil Sitzungen an ein Projekt gebunden sind.',
        '· Cloudflare statt CloudFront. Wildcard-Zertifikat und Routing kommen vom Worker.',
    ], '#eef2ff', '#6366f1')

    y = panel(p, y, 'E · Bekannte Grenzen (ehrlich benannt)', [
        '· Der Standard-Endpunkt der HTTP API (execute-api) ist weiter öffentlich erreichbar. Ein Zugriff dort ohne Ticket oder Sitzung führt zu nichts, ist aber nicht gesperrt.',
        '· Ein Eintrag der Domain in die Public Suffix List fehlt. Apps unter <id>.eli-cloud.app könnten sich per JavaScript gegenseitig Cookies setzen (nicht das Gateway-Cookie, das ist __Host-).',
        '· Es gibt keine eigene Ratenbegrenzung und keine WAF-Regel für Apps. Die Drosselung der HTTP API gilt gemeinsam mit der Plattform.',
        '· Die Zahl der Tickets und Sitzungen ist in der Datenbank nicht begrenzt (im lokalen Speicher gilt ein Limit von 1000). Abgelaufene Zeilen werden beim Schreiben in Paketen von 100 gelöscht.',
        '· Nur GET und HEAD. Apps mit Formularen, die per POST senden, funktionieren nicht. Keine Streams, keine WebSockets. Die Plattform-Lambda läuft maximal 15 Sekunden.',
        '· Ungeprüft: Verhalten bei sehr großen Antworten, bei Datenbankausfall unter Last und bei einer Lastspitze (jede Anfrage fragt PostgreSQL, die Plattform-Lambda hält höchstens 2 Verbindungen je Instanz).',
    ], '#fffbeb', '#b45309')

    y = panel(p, y, 'F · Kosten', [
        '· Im Leerlauf nichts zusätzlich: keine weitere Lambda, keine weitere HTTP API, keine weiteren Zertifikate (Cloudflare Universal SSL deckt *.eli-cloud.app ab).',
        '· Dazu kommt die Domain eli-cloud.com: laut Cloudflare 11,17 USD im Jahr (Verlängerung). eli-cloud.app war schon vorhanden.',
        '· Jeder App-Aufruf läuft in der Plattform-Lambda und fragt einmal PostgreSQL. Preis je 100.000 Anfragen steht auf Seite 14. Die Zahlen dort sind weiter Planwerte.',
    ], '#fff7ed', '#ed7100')

    y = panel(p, y, 'G · Prüfstand der Freigabekriterien aus dem Entwurf', [
        '1. Gültige Anmeldung ohne Freigabe sieht nichts von der App: Test (appVersion verweigert, 403). Live noch nicht mit einem zweiten Konto geprüft.',
        '2. Freigabe gilt nur für das eigene Projekt, gefälschter Host wird abgelehnt (421): Test.',
        '3. Weder die HTTP API noch die App-Funktion lassen sich direkt umgehen: NICHT erfüllt, siehe Teil E (execute-api öffentlich). Die App-Funktion selbst hat keine Function URL.',
        '4. Antworten werden nie zwischengespeichert, Entzug wirkt bei der nächsten Anfrage: Test (no-store, 403 nach Entzug).',
        '5. Wiederverwendetes oder abgelaufenes Ticket scheitert: Test. Login-CSRF: Origin-Prüfung bei /_ssc/launch, Test.',
        '6. Kundencode kann Plattform-Cookies nicht lesen: erfüllt durch zwei Websites (Teil A). Cookies anderer Apps: siehe Teil E.',
        '7. Gesperrte Nutzer und Projekte, nicht bereite Deployments: durch Platform.appVersion abgedeckt. Fehlt als eigener Test im Gateway.',
        '8. Fehler und Zeitüberschreitungen enden in kontrollierten Fehlern: 502. Zu große Antworten sind nicht geprüft.',
    ], '#fef2f2', '#dc2626')

    p.notes(y,
            'Das Diagramm zeigt, wie ein Member eine veröffentlichte App öffnet. Es läuft in Produktion.\n'
            'Die App hat eine eigene Adresse, <projekt-id>.eli-cloud.app, auf einer anderen Website als die Plattform. '
            'Ohne Anmeldung leitet das Gateway zur Plattform um. Dort klickt der Member auf "Open app". Die Plattform '
            'prüft alle Rechte und gibt ein Ticket aus. Es gilt 30 Sekunden und nur einmal.\n'
            'Der Browser schickt das Ticket per verstecktem Formular an die App-Adresse. Das Gateway löst es ein und '
            'setzt ein eigenes Cookie. Bei jeder weiteren Anfrage prüft es erneut, ob die Person noch Zugriff hat, und '
            'ruft dann die aktive Version der App-Lambda auf.\n'
            'Die App sieht nie ein Cookie und nie die Identität der Plattform.',
            [('Gleiche Website (Same-Site) und Cookies',
              'Ein Browser fasst alle Subdomains einer Domain zur selben Website zusammen. Fremder Code braucht darum '
              'eine andere Domain als die Plattform.',
              'backend/config.mjs (SSC_APP_DOMAIN), Teil A dieser Seite'),
             ('__Host-Cookie',
              'Ein Cookie mit diesem Präfix gilt nur für genau einen Host, braucht Secure und kein Domain-Attribut. '
              'Andere Hosts können es nicht überschreiben.',
              'backend/productionAppGateway.mjs (cookieName), backend/appGateway.mjs'),
             ('Einmal-Ticket (Handoff)',
              'Ein kurzlebiges Ticket gibt Rechte weiter, ohne das Plattform-Cookie zu verraten. Es wird beim Einlösen '
              'gelöscht, deshalb gilt es nur einmal.',
              'backend/appGatewayState.mjs (takeTicket)'),
             ('Vertrauen nur dem, was der Worker setzt',
              'Eine Kopfzeile wie x-ssc-app-host ist nur dann sicher, wenn jede Stelle, die sie nicht setzen darf, sie '
              'aus Anfragen des Clients entfernt.',
              'workers/entry.js (forwardToApi), workers/entry.test.mjs'),
             ('Nummerierte Lambda-Version',
              'Das Gateway ruft die Version auf, die in der Bereitstellung steht. Eine Rücknahme wirkt, sobald die '
              'aktive Bereitstellung wechselt.',
              'backend/platform.mjs (appVersion), backend/lambdaDeployments.mjs'),
             ('Fail closed',
              'Wenn eine Prüfung nicht möglich ist, wird abgelehnt, nicht erlaubt.',
              'backend/appGateway.mjs (Fehler-Handler)')],
            ['Warum darf der Code einer App nie unter eli-cloud.com laufen? Was könnte er sonst tun?',
             'Warum steht in der Datenbank nur der Hash des Tickets, und warum gilt es nur einmal?',
             'Ein Angreifer schickt an eli-cloud.com/api/app-gateway/ selbst die Kopfzeile x-ssc-app-host. Was passiert, '
             'und welche beiden Stellen verhindern einen Schaden?',
             'Der Owner entzieht einem Member die Freigabe, während dessen Tab offen ist. Ab welcher Anfrage sieht er die '
             'App nicht mehr?',
             'Warum ist ein Eintrag in die Public Suffix List sinnvoll, obwohl das Gateway-Cookie schon __Host- trägt?'])
    return p
