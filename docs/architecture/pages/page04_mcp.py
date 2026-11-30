# -*- coding: utf-8 -*-
"""Seite 04 · Verbindung eines KI-Agenten über MCP."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

PANEL = ('rounded=1;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;fontSize=15;'
         'align=left;verticalAlign=top;spacing=12;')


def build():
    p = Page('p04', '04 · AI agent connection over MCP', 1800)
    p.heading('04 · AI agent connection over MCP', 40, 20, 1720, 27)
    p.box('IST · Der MCP-Server läuft in der Plattform selbst (POST /api/mcp, Streamable HTTP). '
          'Es gibt kein lokales Programm und kein stdio. Auf deinem Rechner läuft nur der Agent.',
          40, 70, 1720, 50, TEXT + 'fontSize=15;fontColor=#475569;')

    y = p.sequence(
        ['Owner browser', 'AI agent', 'Cloudflare Worker', 'Backend (Lambda)', 'PostgreSQL'],
        [(0, 3, 'POST …/mcp/connection-key (session + CSRF)'),
         (3, 4, 'store SHA-256 of the key · expires in 15 min'),
         (3, 0, 'message with the one-time key (shown once)'),
         (0, 1, 'owner pastes the message into the agent'),
         (1, 2, 'tools/call project_connect {secret} to mcp.eli-cloud.com'),
         (2, 3, 'host mcp.eli-cloud.com (and mcp.eli-cloud.app) → POST /api/mcp'),
         (3, 4, 'redeem key · bind to sha256(mcp-session-id) · 30 days'),
         (3, 1, 'result + Mcp-Session-Id header'),
         (1, 3, 'later tool call, e.g. project_get_status'),
         (3, 4, 'recheck owner · extend 30 days · set mcp_connected_at'),
         (0, 3, 'owner revokes in "AI connections" → revoked_at')])

    y += 20
    p.box('A · Werkzeuge, die der Agent aufrufen kann', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Werkzeug', 320), ('Wofür', 900), ('Verfügbar', 500)], [
        ('project_connect', 'Einmalschlüssel einlösen und die Verbindung herstellen', 'immer'),
        ('project_get_status', 'Verbindungs- und Projektstatus lesen', 'immer'),
        ('project_get_requirements', 'Regeln und Grenzen für eine App lesen', 'immer'),
        ('deploy', 'Liefert einen Befehl mit 10 Minuten gültigem Token. Er packt, lädt hoch und veröffentlicht (Seite 22)',
         'nur mit Upload-Bucket'),
        ('release_get_status', 'Stand von Release, Build und Deployment lesen. Ändert nichts.',
         'nur mit Upload-Bucket'),
    ], fill_for=lambda r, c, t: '#fffbeb' if c == 2 and t.startswith('nur') else None)
    p.box('Ein geschütztes Werkzeug ohne Verbindung liefert keinen HTTP-Fehler, sondern einen normalen '
          'MCP-Fehler (isError). Er bittet den Agenten, zuerst project_connect aufzurufen.',
          40, y + 10, 1720, 50, TEXT + 'fontSize=15;fontColor=#475569;')
    y += 80

    p.box('B · Zwei Schlüssel mit verschiedener Lebensdauer', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    p.box('Einmalschlüssel (mcp_connection_keys)\n\n· 32 zufällige Bytes, nur der Hash liegt in der Datenbank\n'
          '· gilt 15 Minuten und nur einmal\n· gehört zu einem Projekt und einem Owner\n'
          '· ein neuer Schlüssel macht den alten ungültig\n· steht im kopierten Text und ist für den KI-Anbieter sichtbar',
          40, y, 840, 190, PANEL % ('#ecfdf5', '#059669'))
    p.box('Verbindung (mcp_connections)\n\n· gebunden an die Sitzungs-ID des Servers (Mcp-Session-Id)\n'
          '· gilt 30 Tage und verlängert sich bei jeder Nutzung\n· jede Anfrage prüft Owner und Konto neu\n'
          '· der Owner kann sie widerrufen\n· eine zweite Agent-Sitzung braucht einen eigenen Schlüssel',
          920, y, 840, 190, PANEL % ('#eef2ff', '#6366f1'))
    y += 220

    p.box('C · Technische Eckdaten und Lücken', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    p.box('Transport\n\n· zustandslos: je Anfrage ein neuer McpServer\n· nur POST und DELETE, GET gibt 405\n'
          '· eine Antwort als JSON, kein Datenstrom\n· 12 Sekunden Budget, 256 kB Anfragegröße\n'
          '· 240 Anfragen je Minute je Sitzung\n· vor der Browser-Sitzung eingehängt: keine Cookies',
          40, y, 840, 200, PANEL % ('#f8fafc', '#94a3b8'))
    p.box('Noch nicht da\n\n· OAuth 2.1 und /.well-known/oauth-protected-resource\n'
          '· Datenströme (API Gateway und Lambda-Adapter erlauben keine)\n'
          '· ein stdio-Programm auf dem Rechner (gab es früher, ist entfernt)\n'
          '· ein langlebiges Bearer-Token zum Kopieren (bewusst entfernt)',
          920, y, 840, 200, PANEL % ('#fef2f2', '#dc2626'))
    y += 230

    p.notes(y,
            'Das Diagramm zeigt, wie ein KI-Agent mit einem Projekt verbunden wird.\n'
            'Der Owner klickt im Browser auf "Connect an AI agent". Das Backend erzeugt einen '
            'Einmalschlüssel und speichert nur dessen Hash. Der Owner kopiert eine Nachricht mit dem '
            'Schlüssel in den Agenten.\n'
            'Der Agent ruft project_connect auf. Das Backend löst den Schlüssel ein und bindet die '
            'Verbindung an die Sitzungs-ID des Servers.\n'
            'Bei jedem weiteren Aufruf prüft das Backend Owner und Konto neu und verlängert die '
            'Verbindung. Der Owner kann sie jederzeit widerrufen.',
            [('MCP (Model Context Protocol)',
              'Ein Standard, mit dem ein KI-Agent Werkzeuge eines Servers aufruft.',
              'docs/mcp-contract.md; mcp/tools.json'),
             ('Einmalschlüssel gegen langlebiges Token',
              'Ein kurzer, einmaliger Schlüssel liegt nach 15 Minuten wertlos in der Zwischenablage.',
              'backend/mcpConnection.mjs:29-58'),
             ('Zustandsloser Server',
              'Der Server merkt sich nichts im Speicher. Die Verbindung steht in der Datenbank.',
              'backend/mcpServer.mjs:468-494'),
             ('Reihenfolge der Middleware',
              'MCP wird vor der Browser-Sitzung eingehängt. Darum entstehen keine Sitzungszeilen und '
              'keine Cookies.',
              'backend/app.mjs:79'),
             ('Fehler als MCP-Ergebnis',
              'Ein MCP-Fehler (isError) ist kein HTTP-Fehler. Der Agent kann ihn lesen und reagieren.',
              'docs/mcp-contract.md, Abschnitt Authentication'),
             ('Rate Limit je Sitzung',
              'Der Zähler hängt am Hash der Sitzungs-ID, bei unbekannten Aufrufern an der Adresse.',
              'backend/mcpServer.mjs:79-97')],
            ['Warum speichert die Datenbank nur den Hash des Einmalschlüssels? Was passiert, wenn der '
             'Schlüssel nach 20 Minuten benutzt wird?',
             'Du öffnest ein zweites Terminal mit demselben Agenten. Warum ist es nicht automatisch '
             'verbunden?',
             'Der Owner widerruft die Verbindung. Was bemerkt der Agent bei seinem nächsten Aufruf?',
             'Warum erzeugt MCP keine Zeilen in platform_sessions, obwohl es über dieselbe Lambda läuft?',
             'Warum steht in der Verbindung kein Passwort und kein Cognito-Token? Wer prüft, dass der '
             'Owner wirklich Owner ist?'])
    return p
