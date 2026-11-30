# -*- coding: utf-8 -*-
"""Seite 08 · Projekt-Lebenszyklus: sechs abgeleitete Zustände."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

NOTE = ('shape=note;whiteSpace=wrap;html=0;align=left;verticalAlign=top;spacing=12;'
        'fillColor=#fff3d6;strokeColor=#d6b656;fontSize=15;')


def state(p, title, lines, x, y, fill, stroke, dashed=False):
    return p.box('%s\n─────────────\n%s' % (title, lines), x, y, 260, 150,
                 'rounded=1;arcSize=12;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;fontSize=15;%s'
                 % (fill, stroke, 'dashed=1;' if dashed else ''))


def build():
    p = Page('p08', '08 · Project lifecycle — state machine', 1800)
    p.heading('08 · Project lifecycle — state machine', 40, 20, 1720, 27)
    p.box('IST · Der Zustand steht in keiner Spalte. backend/projectLifecycle.mjs berechnet ihn bei jedem '
          'Abruf aus gespeicherten Nachweisen: Verbindung, Deployments und Besitz. Nur der Owner sieht ihn.',
          40, 70, 1720, 55, TEXT + 'fontSize=15;fontColor=#475569;')

    p.box('A · Zustände und Übergänge', 40, 140, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    start = p.box('', 40, 275, 26, 26, 'ellipse;fillColor=#0f172a;strokeColor=#0f172a;')
    created = state(p, 'Created', 'Projekt angelegt\nnoch nie verbunden', 100, 215, '#eef2ff', '#6366f1')
    connected = state(p, 'Connected', 'aktive, geprüfte\nVerbindung des Owners', 540, 215, '#ecfdf5', '#059669')
    building = state(p, 'Building', 'neuestes Deployment:\nqueued, building oder deploying', 980, 215, '#fff7ed', '#ed7100')
    ready = state(p, 'Ready', 'aktive Version erfolgreich\nund mcp_connected_at gesetzt', 1420, 215, '#dcfce7', '#16a34a')
    disconnected = state(p, 'Disconnected', 'war verbunden, jetzt\nkeine aktive Verbindung', 540, 520, '#f1f5f9', '#64748b')
    failed = state(p, 'Failed', 'neuestes Deployment failed\nkeine funktionierende Version', 980, 520, '#fef2f2', '#dc2626')

    p.edge(start, created, '', 'exitX=1;exitY=0.5;entryX=0;entryY=0.5;')
    p.box('POST\n/api/projects', 8, 222, 90, 40, TEXT + 'fontSize=12;fontColor=#475569;')
    p.edge(created, connected, 'project_connect ok\n[Key gültig, Owner]', 'exitX=1;exitY=0.5;entryX=0;entryY=0.5;')
    p.edge(connected, building, 'Release freigegeben\n[nur wo Pipeline läuft]',
           'exitX=1;exitY=0.5;entryX=0;entryY=0.5;')
    p.edge(building, ready, 'Health-Test 200\n→ aktive Version', 'exitX=1;exitY=0.5;entryX=0;entryY=0.5;')
    p.edge(connected, disconnected, 'widerrufen /\nabgelaufen', 'exitX=0.3;exitY=1;entryX=0.3;entryY=0;')
    p.edge(disconnected, connected, 'neuer Key +\nproject_connect', 'exitX=0.7;exitY=0;entryX=0.7;entryY=1;')
    p.edge(building, failed, 'Deployment\nfehlgeschlagen', 'exitX=0.3;exitY=1;entryX=0.3;entryY=0;')
    p.edge(failed, building, 'neuer Release', 'exitX=0.7;exitY=0;entryX=0.7;entryY=1;')
    p.edge(ready, building, 'Update freigegeben', 'exitX=0.5;exitY=0;entryX=0.5;entryY=0;')

    p.box('Ready vor Connected: Ist eine Version aktiv, bleibt der Zustand Ready, auch wenn die Verbindung '
          'widerrufen wurde. Schlägt ein Update fehl, bleibt es Ready. Die alte Version läuft weiter und '
          'updateFailed ist true.', 100, 520, 400, 190, NOTE)
    p.box('Sperren ist kein Zustand. Ein gesperrtes Projekt (access_status = blocked) wirkt als Schalter über '
          'allem. Es verbietet das Öffnen der App, auch dem Owner.', 1420, 520, 340, 190, NOTE)

    y = 750
    p.box('B · So wird der Zustand berechnet (Vorrang von oben nach unten)', 40, y, 1720, 40,
          TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Nr.', 80), ('Bedingung', 1080), ('Ergebnis', 560)], [
        ('1', 'Das neueste Deployment hat den Status queued, building oder deploying', 'Building'),
        ('2', 'Das Projekt ist "bereit": mcp_connected_at ist gesetzt und die aktive Version hat Status succeeded', 'Ready'),
        ('3', 'Das neueste Deployment hat den Status failed', 'Failed'),
        ('4', 'Der Owner hat eine aktive, geprüfte, nicht widerrufene Verbindung', 'Connected'),
        ('5', 'mcp_connected_at ist gesetzt, aber es gibt keine aktive Verbindung', 'Disconnected'),
        ('6', 'sonst', 'Created'),
    ])
    y += 30

    p.box('C · Was der Owner sieht (src/pages/projects/SetupView.tsx)', 40, y, 1720, 40,
          TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Zustand', 220), ('Abzeichen', 420), ('Inhalt der Seite', 1080)], [
        ('Created, Disconnected', 'keines', 'Anleitung "Connect an AI agent" mit kopierbarer Nachricht und Einmalschlüssel'),
        ('Connected', 'Not published yet', 'Hinweise zum Veröffentlichen und die Release-Prüfung, sobald ein ZIP eingereicht ist'),
        ('Building', 'Publishing', 'Fortschritt des laufenden Deployments'),
        ('Ready', 'Ready, oder Live wenn die App-Hosting-Fähigkeit da ist', 'Übersicht mit "Open app", Teilen und Update veröffentlichen'),
        ('Failed', 'Last publish failed', 'Fehlgeschlagene Veröffentlichung mit Hinweis zum Beheben'),
        ('Ready mit Update-Fehler', 'Ready und Last publish failed', 'wie Ready, dazu die fehlgeschlagene Veröffentlichung'),
    ])
    y += 30

    p.notes(y,
            'Das Diagramm zeigt die sechs Zustände eines Projekts aus Sicht des Owners.\n'
            'Ein neues Projekt ist Created. Nach der ersten geprüften Verbindung eines KI-Agenten ist es '
            'Connected. Läuft ein Deployment, ist es Building. Hat die neue Version den Health-Test '
            'bestanden, ist es Ready.\n'
            'Der Zustand wird nicht gespeichert. Das Backend rechnet ihn bei jedem Abruf neu aus. Dabei '
            'gilt eine feste Reihenfolge.\n'
            'Darum hängt der Zustand immer an Beweisen aus der Datenbank, nie an dem, was der Browser '
            'gerade anzeigt.',
            [('Abgeleiteter gegen gespeicherter Zustand',
              'Ein berechneter Zustand kann nicht von den Daten abweichen. Ein gespeicherter schon.',
              'backend/projectLifecycle.mjs'),
             ('Zustandsautomat',
              'Zustände, Übergänge und Bedingungen in eckigen Klammern. So liest man das Diagramm.',
              'Diese Seite, Teil A'),
             ('Vorrangregeln',
              'Mehrere Bedingungen können zugleich zutreffen. Die Reihenfolge entscheidet.',
              'backend/projectLifecycle.mjs:3-6'),
             ('Verbunden heißt nicht veröffentlicht',
              'Ein Handshake beweist nur, dass ein Agent einmal verbunden war. Ready braucht eine '
              'erfolgreiche aktive Version.',
              'backend/platform.mjs:10-11 (READY, CONNECTED)'),
             ('Sperre als Schalter',
              'Eine Sperre (access_status) ist unabhängig vom Lebenszyklus.',
              'backend/authorization.mjs; Seite 07')],
            ['Ein Release wurde freigegeben und CodeBuild baut das Image. Welchen Zustand liefert '
             'projectLifecycle, und warum nicht Building?',
             'Der Owner widerruft die Verbindung, die App läuft aber. Welcher Zustand gilt?',
             'Ein Update schlägt beim Health-Test fehl. Welche Version sehen die Member, und welcher '
             'Zustand wird angezeigt?',
             'Warum steht der Zustand nicht als Spalte in projects?',
             'Warum ist Failed erst Platz 3 der Vorrangliste und nicht Platz 1?'])
    return p
