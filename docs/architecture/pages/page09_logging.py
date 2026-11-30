# -*- coding: utf-8 -*-
"""Seite 09 · Logs, Audit und die durchgehende Request-ID."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

PANEL = ('rounded=1;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;fontSize=15;'
         'align=left;verticalAlign=top;spacing=12;')
DB = 'shape=cylinder3;whiteSpace=wrap;html=0;fillColor=#e5f4ea;strokeColor=#15803d;fontSize=15;'


def build():
    p = Page('p09', '09 · Logging, audit & request id', 1800)
    p.heading('09 · Logging, audit & request id', 40, 20, 1720, 27)
    p.box('IST · Eine Anfrage trägt von API Gateway bis zur Datenbank dieselbe ID. Sie steht in jeder '
          'Logzeile, in der Fehlerantwort und im Audit-Ereignis. Es gibt noch keine Alarme.',
          40, 70, 1720, 50, TEXT + 'fontSize=15;fontColor=#475569;')

    p.band('PRODUKTION · AWS', 40, 150, 1720, 500, '#f8fafc', '#232f3e')
    browser = p.box('Browser\nsieht den Header\nX-Request-Id', 70, 290, 190, 90)
    worker = p.box('Cloudflare Worker\nreicht /api/* durch', 320, 290, 200, 90)
    apigw = p.service('API Gateway\nvergibt die requestId', 'api_gateway', 620, 300, '#8C4FFF', 220, 60, above=True)
    lam = p.service('Lambda\nlogger.mjs: eine JSON-Zeile je Eintrag', 'lambda', 930, 300, '#ED7100', 380, 60, above=True)
    audit = p.box('PostgreSQL\naudit_events\nrequest_id, nur anhängen', 1330, 275, 290, 120, DB)
    cw1 = p.service('CloudWatch\nAccess-Log, 30 Tage\n/aws/apigateway/ssc-platform-api', 'cloudwatch', 620, 470,
                    '#E7157B', 330, 90)
    cw2 = p.service('CloudWatch\nLog-Gruppe der Lambda\nSuche nach requestId', 'cloudwatch', 1000, 470,
                    '#E7157B', 260, 90)
    p.edge(browser, worker, 'HTTPS')
    p.edge(worker, apigw, '/api/*')
    p.edge(apigw, lam, 'x-request-id')
    p.edge(lam, audit, 'Änderung + Audit in einer Transaktion')
    p.edge(apigw, cw1, 'Zugriffslog', 'exitX=0.5;exitY=1;entryX=0.5;entryY=0;')
    p.edge(lam, cw2, 'stdout', 'exitX=0.5;exitY=1;entryX=0.5;entryY=0;')
    p.box('Die ID wandert so: API Gateway vergibt sie. backend/lambda.mjs:47 setzt sie als x-request-id. '
          'Express liest sie, hängt sie als X-Request-Id an jede Antwort, schreibt sie in jede Logzeile '
          '(über AsyncLocalStorage) und in audit_events.request_id.',
          1290, 440, 440, 190, PANEL % ('#fffbeb', '#d6b656'))

    p.band('LOKAL · npm run dev', 40, 680, 1720, 190, '#f1f5f9', '#475569')
    p.box('Express-Backend\nlogger.mjs', 70, 740, 220, 90)
    p.box('Terminal\nlesbares Format, farbig', 380, 740, 260, 90)
    p.box('.data/logs/ssc-JJJJ-MM-TT.log\ntäglich neu, 14 Tage Aufbewahrung', 730, 740, 380, 90)
    p.box('Frontend: nur Browser-Konsole\nwindow.sscLogs() zeigt die letzten 200 Zeilen', 1200, 740, 520, 90)

    y = 900
    p.box('A · Was nie im Log steht', 40, y, 840, 40, TEXT + 'fontSize=22;fontStyle=1;')
    p.box('B · Wie ein Fehler entsteht und geloggt wird', 920, y, 840, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    p.box('Passwörter, Cookies, CSRF-Token, SRP-Werte, Cognito-Tokens und DATABASE_URL\n\n'
          '· redact() schwärzt jedes Feld, dessen Name password, secret, token, authorization, cookie, '
          'credential, srp, session, databaseurl oder connectionstring enthält.\n'
          '· E-Mail-Adressen werden maskiert (h***@gmail.com).\n'
          '· Eine SQL-Meldung mit .detail wird nicht geloggt, nur name, message, code und stack.\n'
          '· Das ist die letzte Absicherung. Neuer Code soll Geheimnisse gar nicht erst an ein Logfeld geben.',
          40, y, 840, 270, PANEL % ('#ecfdf5', '#059669'))
    p.box('Erwartet gegen unerwartet\n\n· Erwartet (ungültige Eingabe, fehlendes Recht): fail(status, message), eine '
          'debug-Zeile, feste Antwort.\n'
          '· Unerwartet (Datenbankfehler, fehlende AWS-Rechte, Programmfehler): eine error-Zeile mit Stacktrace.\n'
          '· Der Client bekommt in beiden Fällen nur einen festen Text und die requestId, nie die SDK- oder '
          'Datenbankmeldung.\n'
          '· Ein 503 lässt sich so ohne Codeänderung finden: requestId in CloudWatch suchen, die Zeile '
          '"unexpected request failure" zeigt Name, Code und Stacktrace.',
          920, y, 840, 270, PANEL % ('#eef2ff', '#6366f1'))
    y += 300

    p.box('C · Audit-Ereignisse (audit_events)', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Aktion', 330), ('Wann', 760), ('Besonderheit', 630)], [
        ('project.created', 'Ein Projekt wird angelegt', 'Der Owner-Eintrag in project_grants entsteht per Trigger'),
        ('project.access_granted / _revoked', 'Der Owner erteilt oder entzieht einem Member den Zugriff', 'nur bei echter Änderung'),
        ('mcp.handshake / mcp.revoked', 'Ein Agent verbindet sich oder die Verbindung wird widerrufen', 'erscheint in der Aktivität des Owners'),
        ('release.requested / .approved / .declined', 'Ein Release wird eingereicht, freigegeben oder abgelehnt',
         'steht mit der Release-ID, nicht der Request-ID, damit ein Release zusammenhängt'),
        ('project.stop_requested', 'Ein Admin sperrt ein Projekt und fordert das Stoppen an',
         'schreibt auch project_operations; den Status liest niemand'),
    ])
    y += 30

    p.box('D · Was noch fehlt', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    p.box('· Es gibt keine Alarme, keine Metrikfilter und kein Budget für Fehler, Latenz oder Drosselung.\n'
          '· Die Aufbewahrung der Lambda-Logs ist in Terraform nicht geregelt. Nur die API-Zugriffslogs haben 30 Tage.\n'
          '· Kein Worker liest project_operations. Eine Stopp-Anforderung sperrt den Zugriff sofort in der '
          'Datenbank, stoppt aber nichts in AWS.\n'
          '· Logs von Kunden-Apps (eigene Log-Gruppe je App) gibt es nicht, weil es keine laufenden Kunden-Apps gibt.',
          40, y, 1720, 150, PANEL % ('#fef2f2', '#dc2626'))
    y += 180

    p.notes(y,
            'Das Diagramm zeigt, wie man eine einzelne Anfrage nachverfolgt.\n'
            'API Gateway vergibt für jede Anfrage eine ID. Sie läuft durch das ganze System: in den '
            'Antwort-Header, in jede Logzeile, in die Fehlerantwort und in das Audit-Ereignis.\n'
            'Mit dieser einen ID findest du alles, was zu einer Anfrage gehört.\n'
            'Passwörter und Tokens landen nie im Log. Fehler zeigen dem Nutzer nur einen festen Text.',
            [('Strukturierte Logs',
              'Eine JSON-Zeile je Eintrag lässt sich in CloudWatch filtern und durchsuchen.',
              'backend/logger.mjs; docs/logging.md'),
             ('Korrelations-ID',
              'Eine ID, die überall mitläuft, verbindet Browser, API Gateway, Lambda und Datenbank.',
              'backend/app.mjs:45-53; backend/lambda.mjs:47'),
             ('AsyncLocalStorage',
              'Damit kennt jede Funktion die ID der aktuellen Anfrage, ohne dass sie überall mitgegeben wird.',
              'backend/logger.mjs (requestContext)'),
             ('Audit gegen Log',
              'Ein Log hilft beim Debuggen und darf verloren gehen. Ein Audit-Ereignis ist ein Beweis und '
              'steht in derselben Transaktion wie die Änderung.',
              'backend/platform.mjs:57 (audit)'),
             ('Schwärzen (Redaction)',
              'Eine Sperrliste von Feldnamen verhindert, dass Geheimnisse in Logs landen.',
              'backend/logger.mjs:25-57'),
             ('Erwarteter gegen unerwarteter Fehler',
              'Nur unerwartete Fehler lösen eine error-Zeile aus. Der Client erfährt nie interne Details.',
              'docs/logging.md, Abschnitt Wie ein Fehler entsteht')],
            ['Ein Nutzer meldet einen 503 mit requestId. Wie findest du die Ursache, Schritt für Schritt?',
             'Warum bekommt der Browser bei einem Datenbankfehler nie die echte Meldung?',
             'Warum steht bei release.approved die Release-ID statt der Request-ID im Audit-Ereignis?',
             'Der Owner sagt: "Ich habe Anna gestern freigegeben, jetzt sagt die App Nein." Wo siehst du, '
             'wer wann was geändert hat?',
             'Warum steht die Änderung und das Audit-Ereignis in derselben Transaktion?'])
    return p
