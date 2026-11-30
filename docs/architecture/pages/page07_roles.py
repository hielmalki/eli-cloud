# -*- coding: utf-8 -*-
"""Seite 07 · Rollen und Rechte."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

ACTOR = 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;fontSize=17;'
CASE = 'ellipse;whiteSpace=wrap;html=0;fillColor=#ffffff;strokeColor=#64748b;fontSize=16;'
LINK = 'edgeStyle=none;endArrow=none;'
YES, NO = '#ecfdf5', '#fef2f2'


def build():
    p = Page('p07', '07 · Roles & permissions', 1800)
    p.heading('07 · Roles & permissions', 40, 20, 1720, 27)
    p.box('IST · Rollen gelten je Projekt. Die Plattform-Admin-Rolle allein gibt keinen Zugriff auf Inhalte '
          'von Kunden. Jede Prüfung liest den aktuellen Stand aus PostgreSQL, nie eine Rolle aus dem Browser.',
          40, 70, 1720, 55, TEXT + 'fontSize=15;fontColor=#475569;')

    p.box('Small Software Cloud', 330, 150, 1140, 760,
          'rounded=0;fillColor=#f8fafc;strokeColor=#64748b;verticalAlign=top;align=left;spacing=15;fontSize=20;')
    owner = p.box('Owner', 110, 330, 80, 110, ACTOR)
    member = p.box('Member', 110, 700, 80, 110, ACTOR)
    admin = p.box('Plattform-Admin', 1580, 380, 90, 120, ACTOR)
    cases = {}
    for key, label, x, y in [
        ('create', 'Create project', 400, 210), ('connect', 'Connect AI agent / publish', 400, 340),
        ('grant', 'Grant / revoke member', 400, 470), ('open', 'Open ready private app', 400, 640),
        ('members', 'See project members', 400, 780),
        ('list', 'List all users and project metadata', 890, 250), ('suspend', 'Suspend / unsuspend user', 890, 400),
        ('block', 'Block project + request stop', 890, 550),
    ]:
        cases[key] = p.box(label, x, y, 320, 90, CASE)
    for key in ['create', 'connect', 'grant', 'open', 'members']:
        p.edge(owner, cases[key], '', LINK)
    for key in ['open', 'members']:
        p.edge(member, cases[key], '', LINK)
    for key in ['list', 'suspend', 'block']:
        p.edge(admin, cases[key], '', LINK)
    p.box('Jeder angemeldete Nutzer darf ein eigenes Projekt erstellen. Wer kein Projekt besitzt und keine '
          'Freigabe hat (Outsider), sieht nichts davon. Ein Admin kann zusätzlich Owner oder Member sein.',
          890, 710, 540, 150, TEXT + 'fontSize=15;fontColor=#475569;')

    y = 940
    p.box('A · Wer darf was? (Rechte-Matrix, Stand 02.11.2026 und Code)', 40, y, 1720, 40,
          TEXT + 'fontSize=22;fontStyle=1;')
    rows = [
        ('Eigenes Projekt erstellen', 'ja', 'ja', 'ja', 'ja', 'ja · POST /api/projects'),
        ('Alle Plattformnutzer sehen', 'ja', 'nein', 'nein', 'nein', 'ja · GET /api/admin/users'),
        ('Projektname und Status sehen', 'alle', 'eigene', 'freigegebene', 'nein', 'ja · GET /api/platform/overview'),
        ('App öffnen und benutzen', 'nein', 'ja', 'ja', 'nein', 'nur lokal · POST …/launch'),
        ('Projektmitglieder sehen', 'nein', 'ja', 'ja', 'nein', 'ja · GET …/access'),
        ('Nutzer hinzufügen / entziehen', 'nein', 'ja', 'nein', 'nein', 'ja · POST …/grants, …/revoke'),
        ('MCP verbinden / veröffentlichen', 'nein', 'ja', 'nein', 'nein', 'ja, in Produktion bis zur Freigabe'),
        ('Projekt umbenennen, Einstellungen', 'nein', 'ja', 'nein', 'nein', 'noch nicht umgesetzt'),
        ('App-Logs und Geheimnisse verwalten', 'nein', 'ja', 'nein', 'nein', 'noch nicht umgesetzt'),
        ('Projekt starten / stoppen / archivieren', 'nein', 'ja', 'nein', 'nein', 'für Owner noch nicht umgesetzt'),
        ('Nutzerkonto sperren', 'ja', 'nein', 'nein', 'nein', 'ja · PATCH /api/admin/users/:id/status'),
        ('Missbräuchliches Projekt sperren', 'ja', 'nein', 'nein', 'nein', 'ja · POST /api/admin/projects/:id/stop'),
    ]

    def fill(r, c, text):
        if c in (1, 2, 3, 4):
            return NO if text == 'nein' else YES
        if c == 5:
            return '#fffbeb' if text.startswith(('noch', 'nur', 'für', 'ja, in')) else None
        return None

    y = p.grid(y + 50, [('Handlung', 410), ('Admin allein', 170), ('Owner', 170), ('Member', 170),
                        ('Outsider', 170), ('Umsetzung im Code', 630)], rows, fill_for=fill)
    y += 30

    p.box('B · Die fünf Prüffunktionen im Code (backend/authorization.mjs)', 40, y, 1720, 40,
          TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Funktion', 330), ('Regel', 880), ('Wo sie gebraucht wird', 510)], [
        ('requireActive', 'Das Konto muss existieren und status = active sein. Gilt immer zuerst.', 'jede geschützte Route'),
        ('requirePlatformAdmin', 'dazu platform_role = platform_admin', '/api/admin/*, Sperren und Stoppen'),
        ('requireProjectAccess',
         'dazu Projekt enabled, aktive Freigabe und "bereit" (MCP verbunden und aktive Version erfolgreich)',
         'App öffnen (launch, appVersion)'),
        ('requireGrantManager', 'dazu Projekt enabled und Nutzer ist der Owner', 'Freigaben erteilen und entziehen'),
        ('requireProjectSetup', 'dazu Projekt enabled und Nutzer ist der Owner', 'Einrichtung, Verbindungsschlüssel, MCP'),
    ])
    y += 20
    p.box('Einzelheiten: Die Freigabe erfolgt per E-Mail an ein bereits registriertes Konto (sonst 404, bei '
          'gesperrtem Konto 409). Der Owner selbst lässt sich nicht entziehen (409). Eine zweite Freigabe an '
          'dieselbe Person ist wirkungslos, ein widerrufener Zugriff lässt sich erneut erteilen.',
          40, y, 1720, 60, TEXT + 'fontSize=15;fontColor=#475569;')
    y += 90

    p.notes(y,
            'Das Diagramm zeigt, wer in der Plattform was tun darf.\n'
            'Es gibt vier Rollen im Blick auf ein Projekt: Plattform-Admin, Owner, Member und Outsider.\n'
            'Der Owner besitzt das Projekt und verwaltet es. Ein Member darf die App benutzen. Ein '
            'Outsider hat keinen Zugriff. Der Plattform-Admin betreibt die Plattform und sieht nur '
            'Metadaten, keine Inhalte.\n'
            'Dieselbe Person kann bei einem Projekt Owner und bei einem anderen Member sein. Jede Prüfung '
            'schaut zuerst, ob das Konto aktiv ist.',
            [('Plattformrolle gegen Projektrolle',
              'Die Rolle im Konto (users.platform_role) und die Rolle im Projekt (Besitz, Freigabe) sind '
              'zwei getrennte Dinge.',
              'docs/permissions.md; docs/server-authorization.md'),
             ('Least Privilege',
              'Wer nur Metadaten braucht, bekommt keine Inhalte. Das gilt auch für Admins.',
              'backend/authorization.mjs'),
             ('Autorisierung gegen Authentifizierung',
              'Authentifizierung fragt: Wer bist du? Autorisierung fragt: Was darfst du hier?',
              'Seite 03 und backend/authorization.mjs'),
             ('Aktuelle Daten statt Rollen im Token',
              'Jede Prüfung liest den aktuellen Stand. Ein Entzug wirkt sofort.',
              'backend/platform.mjs:42-47 (actor)'),
             ('Audit-Spur',
              'Jede Änderung von Rechten schreibt ein Ereignis mit Request-ID.',
              'backend/platform.mjs:57 (audit)')],
            ['Ben ist Owner von Projekt A und Member von Projekt B. Was darf er in B nicht?',
             'Warum darf ein Plattform-Admin die App eines Kunden nicht öffnen, obwohl er alle '
             'Projekte sieht?',
             'Ein Member ist in der Datenbank noch gültig, aber sein Konto wird gesperrt. Welche '
             'Funktion verhindert den Zugriff, und ab wann?',
             'Ein Projekt ist freigegeben, aber der Agent war nie verbunden. Warum bekommt der Member '
             'trotzdem keinen "Open app"-Knopf?',
             'Warum fragt jede Route zuerst requireActive?'])
    return p
