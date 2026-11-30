# -*- coding: utf-8 -*-
"""Seiten 10–12 · Datenbankmodell. Alle Karten kommen aus docs/data-model/schema.json."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

SCHEMA = Path(__file__).parents[2] / 'data-model' / 'schema.json'
CARD_W = 530
GAP = 60
ROW_H = 23
NOTE = ('shape=note;whiteSpace=wrap;html=0;align=left;verticalAlign=top;spacing=12;'
        'fillColor=#fff3d6;strokeColor=#d6b656;fontSize=15;')

# Farbe der Kartenüberschrift je Gruppe
GROUP = {
    'identity': '#4338ca', 'mcp': '#0f766e', 'release': '#c2410c', 'legacy': '#64748b',
    'island': '#15803d', 'dead': '#b91c1c',
}


def load():
    return json.loads(SCHEMA.read_text(encoding='utf-8'))['tables']


def column_lines(table, only_key=False):
    fk_target = {}
    for fk in table['foreign_keys']:
        single = len(fk['target_columns']) == 1
        for column in fk['columns']:
            fk_target[column] = fk['target'] + ('.' + fk['target_columns'][0] if single else '')
    unique_single = {u['columns'][0] for u in table['unique'] if len(u['columns']) == 1}
    lines = []
    for column in table['columns']:
        if only_key and column['name'] not in table['primary_key']:
            continue
        marks = []
        if column['name'] in table['primary_key']:
            marks.append('PK')
        if only_key:
            lines.append('%s  %s   [PK]' % (column['name'], column['type']))
            continue
        if column['name'] in fk_target:
            marks.append('FK → ' + fk_target[column['name']])
        if column['name'] in unique_single:
            marks.append('UQ')
        optional = '?' if column['nullable'] else ''
        lines.append('%s  %s%s%s' % (column['name'], column['type'], optional,
                                     '   [' + ', '.join(marks) + ']' if marks else ''))
    return lines


def card(page, tables, name, x, y, group, ref=False, caption=''):
    table = tables[name]
    lines = column_lines(table, only_key=ref)
    height = 52 + len(lines) * ROW_H + (24 if ref else 0)
    dashed = 'dashed=1;' if group == 'dead' else ''
    outer = page.box('', x, y, CARD_W, height,
                     'rounded=1;fillColor=#f8fafc;strokeColor=%s;%s' % (GROUP[group], dashed))
    title = name + ('   (nur Referenz)' if ref else '') + caption
    page.box(title, x + 12, y + 6, CARD_W - 24, 32,
             TEXT + 'fontSize=18;fontStyle=1;fontColor=%s;' % GROUP[group])
    body = '\n'.join(lines) + ('\n… weitere Spalten auf Seite 10' if ref else '')
    page.box(body, x + 12, y + 42, CARD_W - 24, height - 48,
             TEXT + 'verticalAlign=top;fontSize=13;fontFamily=Courier New;fontColor=#1e293b;')
    return outer, height


def place(page, tables, rows):
    """rows: Liste von Zeilen; jede Zeile enthält (Tabelle, Gruppe, ref, Zusatz) oder eine
    Notiz ('note', Text, Höhe). Gibt (ids, y) zurück."""
    ids, y = {}, 135
    refs = set()
    for row in rows:
        row_height = 0
        for col, item in enumerate(row):
            x = 40 + col * (CARD_W + GAP)
            if item is None:
                continue
            if item[0] == 'note':
                page.box(item[1], x, y, CARD_W, item[2], NOTE)
                row_height = max(row_height, item[2])
                continue
            name, group, ref, caption = item
            ids[name], height = card(page, tables, name, x, y, group, ref, caption)
            if ref:
                refs.add(name)
            row_height = max(row_height, height)
        y += row_height + 70
    page.refs = refs
    return ids, y


def relations(page, tables, ids):
    """Pfeile nur zwischen vollständigen Karten. Fremdschlüssel zu Referenzkarten stehen
    als [FK → tabelle] in der Spalte. Mehrere Fremdschlüssel zwischen denselben zwei Tabellen
    werden zu einem Pfeil zusammengefasst."""
    full = {n for n in ids if n not in page.refs}
    groups = {}
    for name, table in tables.items():
        if name not in full:
            continue
        for fk in table['foreign_keys']:
            if fk['target'] in full:
                groups.setdefault(frozenset((name, fk['target'])), []).append((name, fk))
    for pair, items in groups.items():
        directions = {child for child, _ in items}
        lines, dashed = [], False
        for child, fk in items:
            text = '%s → %s' % (', '.join(fk['columns']), ', '.join(fk['target_columns']))
            lines.append(('%s: ' % child if len(directions) > 1 else '') + text)
            dashed = dashed or fk['deferred'] or fk['target'].startswith('legacy_')
        child, fk = items[0]
        style = 'edgeStyle=orthogonalEdgeStyle;rounded=1;strokeWidth=1.5;' + ('dashed=1;' if dashed else '')
        page.edge(ids[child], ids[fk['target']], '\n'.join(lines), style)


def legend(page, y):
    page.box('Lesehilfe: PK = Primärschlüssel · [FK → tabelle.spalte] = Fremdschlüssel, zeigt auf '
             'diese Zeile · UQ = nur einmal erlaubt · ? hinter dem Typ = darf leer sein. Pfeile '
             'gibt es nur zwischen vollständigen Karten; zu den Referenzkarten steht das Ziel in '
             'der Spalte. Gestrichelt = verzögert geprüft oder auf Altdaten.',
             40, y, 1720, 60, TEXT + 'fontSize=15;fontColor=#475569;')
    return y + 70


def header(page, title, subtitle):
    page.heading(title, 40, 20, 1720, 27)
    page.box(subtitle, 40, 70, 1720, 50, TEXT + 'fontSize=15;fontColor=#475569;')


def page10(tables):
    p = Page('p10', '10 · ERD · Identity, projects, access', 1800)
    header(p, '10 · ERD · Identity, projects, access',
           'IST · Quelle: database/migrations 001–013 · Wer ist wer, wem gehört welches '
           'Projekt, wer darf es öffnen, und was wurde protokolliert.')
    rules = ('Wichtige Regeln der Datenbank\n\n'
             '· users: ein Konto ist (cognito_issuer, cognito_subject) — nicht die E-Mail.\n'
             '· projects: genau ein Besitzer. Ein Trigger legt für ihn automatisch einen '
             'Freigabe-Eintrag an.\n'
             '· project_grants: ein Eintrag je Person und Projekt. Widerruf setzt '
             'revoked_at, löscht nichts.\n'
             '· audit_events: nur anhängen. Ändern, Löschen und TRUNCATE werfen einen Fehler.\n'
             '· Fremdschlüssel sind RESTRICT: ein Projekt mit Freigaben lässt sich nicht '
             'löschen.')
    ids, y = place(p, tables, [
        [('users', 'identity', False, ''), ('projects', 'identity', False, ''),
         ('note', rules, 300)],
        [('project_grants', 'identity', False, ''), ('audit_events', 'identity', False, ''),
         ('legacy_workspaces', 'legacy', True, '')],
    ])
    relations(p, tables, ids)
    y = legend(p, y - 30)
    p.notes(y,
            'Dieses Diagramm zeigt, wer in der Plattform wer ist und was er darf. Ein Konto '
            '(users) entsteht beim ersten Login. Jedes Projekt (projects) hat genau einen '
            'Besitzer. Wer ein Projekt öffnen darf, steht in project_grants: eine Zeile je '
            'Person und Projekt. audit_events ist das Protokoll. Man kann dort nur neue Zeilen '
            'anhängen, nie etwas ändern.',
            [('Primär- und Fremdschlüssel',
              'Jeder Pfeil ist ein Fremdschlüssel. Die Datenbank verbietet eine Zeile ohne '
              'passendes Gegenstück.',
              'database/migrations/001_platform.sql'),
             ('Zusammengesetzter Fremdschlüssel',
              'projects.(id, active_deployment_id) zeigt auf deployments.(project_id, id). '
              'Damit gehört die aktive Version immer zum selben Projekt.',
              '001_platform.sql, Constraint projects_active_deployment_fk'),
             ('Trigger',
              'Ein Trigger ist Code, der in der Datenbank selbst läuft. Hier erzwingt er '
              'Besitzer-Freigabe und Protokollschutz.',
              '002_project_permissions.sql; 001_platform.sql (audit_events_no_mutation)'),
             ('Widerruf statt Löschen',
              'revoked_at und revoked_by_user_id bleiben als Spur erhalten.',
              'backend/platform.mjs, Funktion für Freigabe widerrufen (UPDATE project_grants)'),
             ('Identität aus Cognito',
              'Das Konto wird über issuer + sub erkannt. E-Mails können sich ändern.',
              'backend/platform.mjs (ensureUser), users_cognito_identity_unique')],
            ['Warum steht der Besitzer in projects.owner_user_id und zusätzlich als Zeile in '
             'project_grants? Was gewinnt die Plattform dadurch?',
             'Was passiert, wenn jemand eine Zeile in audit_events ändern will? Wer verhindert das?',
             'Warum ist der Fremdschlüssel der aktiven Version zusammengesetzt und zeigt nicht '
             'einfach auf deployments.id?',
             'Welche zwei Felder erkennen ein Konto eindeutig, und warum nicht die E-Mail?'])
    return p


def page11(tables):
    p = Page('p11', '11 · ERD · AI connections & releases', 1800)
    header(p, '11 · ERD · AI connections & releases',
           'IST · Wie ein KI-Agent mit einem Projekt verbunden wird (grün) und wie eine neue '
           'App-Version von der Einreichung bis zur Bereitstellung wandert (orange).')
    rules = ('Wichtige Regeln der Datenbank\n\n'
             '· Schlüssel und Tokens liegen nur als Hash (token_hash) in der Datenbank.\n'
             '· release_reviews_one_pending: höchstens eine offene Prüfung je Projekt.\n'
             '· release_reviews: entweder lokales ZIP oder S3-Verweis, nie beides.\n'
             '· release_builds: release_id ist Primär- und Fremdschlüssel zugleich (1 zu 1).\n'
             '· release_jobs: eine Zeile je Freigabe, zugleich die Outbox. release_jobs_one_open: höchstens '
             'ein offener Auftrag je Projekt. generation ist der Zaun-Zähler.\n'
             '· app_resources: ON DELETE RESTRICT. Ein Projekt mit lebenden AWS-Ressourcen wird nicht '
             'stillschweigend gelöscht.\n'
             '· mcp_* und release_* löschen sich mit dem Projekt (CASCADE). Freigaben, '
             'Bereitstellungen und Protokoll blockieren das Löschen.\n'
             '· mcp_pairing_requests wird von keinem Code mehr benutzt.')
    ids, y = place(p, tables, [
        [('users', 'identity', True, ''), ('projects', 'identity', True, ''),
         ('note', rules, 300)],
        [('mcp_connection_keys', 'mcp', False, ''), ('mcp_connections', 'mcp', False, ''),
         ('mcp_pairing_requests', 'dead', False, '   (ungenutzt)')],
        [('release_builds', 'release', False, ''), ('release_reviews', 'release', False, ''),
         ('deployments', 'release', False, '')],
        [('app_resources', 'release', False, ''), ('release_jobs', 'release', False, '')],
    ])
    relations(p, tables, ids)
    y = legend(p, y - 30)
    p.notes(y,
            'Hier gibt es zwei Abläufe. Erstens die KI-Verbindung: Der Besitzer erzeugt einen '
            'Einmalschlüssel (mcp_connection_keys). Der Agent löst ihn ein, daraus entsteht '
            'eine Verbindung (mcp_connections). Zweitens der Weg einer App-Version: Der Agent '
            'reicht ein ZIP ein (release_reviews), der Besitzer gibt frei, ein Build läuft '
            '(release_builds), am Ende steht eine Bereitstellung (deployments). Mit der Freigabe entsteht in '
            'derselben Transaktion ein Auftrag (release_jobs), den der Worker Schritt für Schritt abarbeitet. '
            'Was er je App in AWS angelegt hat, steht in app_resources. Die Tabelle '
            'mcp_pairing_requests ist ein Überbleibsel: Migration 007 hat sie ersetzt.',
            [('Hash statt Klartext',
              'Wer die Tabelle kopiert, kann mit den Hashes nichts anfangen.',
              'backend/mcpConnection.mjs:29-58'),
             ('ON DELETE CASCADE und RESTRICT',
              'Sie bestimmen, was beim Löschen eines Projekts passiert.',
              'database/migrations/004_mcp_connections.sql, 008_release_reviews.sql'),
             ('Partieller Unique-Index',
              'Eine Regel, die nur für einen Teil der Zeilen gilt (status = pending).',
              '008_release_reviews.sql, Index release_reviews_one_pending'),
             ('CHECK mit Entweder-oder',
              'Die Datenbank erzwingt, dass genau eine der zwei Quellen gesetzt ist.',
              '008_release_reviews.sql (CHECK über local_archive und source_object_key)'),
             ('Warum alte Tabellen bleiben',
              'Migrationen gehen nur vorwärts. Ungenutztes wird nicht automatisch gelöscht.',
              '004 → 007; database/manage.py')],
            ['Warum speichert mcp_connection_keys nur den Hash des Schlüssels? Was nützt das '
             'bei einem Datenleck?',
             'Wie sorgt die Datenbank dafür, dass ein Projekt nie zwei offene '
             'Release-Prüfungen gleichzeitig hat?',
             'Warum hat release_builds keine eigene id-Spalte?',
             'Wie verhindert die Datenbank, dass zwei Aufträge desselben Projekts gleichzeitig offen sind, '
             'und was geschieht mit dem älteren, wenn eine neue Freigabe kommt?',
             'Welche Tabelle gehört nicht mehr zum Ablauf, und woran erkennst du das im Code?',
             'Ein Projekt soll gelöscht werden. Welche Tabellen verschwinden mit, welche '
             'verhindern das Löschen?'])
    return p


def page12(tables):
    p = Page('p12', '12 · ERD · Operations, sessions, waitlist, legacy', 1800)
    header(p, '12 · ERD · Operations, sessions, waitlist, legacy',
           'IST · Die übrigen Tabellen. Vier davon stehen ganz ohne Fremdschlüssel (grün).')
    rules = ('Wichtige Regeln der Datenbank\n\n'
             '· platform_sessions: id ist der SHA-256-Hash der Sitzungs-ID; die Daten stehen '
             'als JSON darin. Kein Bezug zu users.\n'
             '· waitlist_signups: E-Mail nur einmal (UNIQUE). Doppelte werden still ignoriert.\n'
             '· project_operations: idempotency_key ist UNIQUE. Nur der Typ "stop" ist erlaubt.\n'
             '· legacy_*: Trigger blockieren jedes Schreiben (Fehler 42501).\n'
             '· Die SQLite-Tabelle "sessions" der lokalen Entwicklung gehört nicht hierher.')
    ids, y = place(p, tables, [
        [('project_operations', 'identity', False, ''),
         ('platform_sessions', 'island', False, ''),
         ('waitlist_signups', 'island', False, '')],
        [('schema_migrations', 'island', False, ''),
         ('legacy_workspaces', 'legacy', False, ''),
         ('legacy_workspace_memberships', 'legacy', False, '')],
        [('legacy_project_workspaces', 'island', False, '   (kein Fremdschlüssel)'),
         ('users', 'identity', True, ''), ('note', rules, 300)],
        [('projects', 'identity', True, ''), None, None],
    ])
    relations(p, tables, ids)
    y = legend(p, y - 30)
    p.notes(y,
            'Hier stehen die restlichen Tabellen. platform_sessions speichert Logins, wenn die '
            'App in AWS Lambda läuft. waitlist_signups sammelt E-Mail-Adressen von der '
            'Startseite. project_operations ist für den Befehl "Projekt stoppen" gedacht. Heute '
            'schreibt nur Code hinein, den Status liest niemand. schema_migrations merkt sich, '
            'welche Migration schon lief. Die drei legacy-Tabellen sind eine alte Teamstruktur. '
            'Sie sind schreibgeschützt und werden für keine Berechtigung benutzt.',
            [('Zustandslose Lambda',
              'Eine Lambda behält zwischen zwei Aufrufen nichts im Arbeitsspeicher. Darum liegt '
              'die Sitzung in der Datenbank.',
              'backend/lambda.mjs:22, backend/postgresSessionStore.mjs'),
             ('Idempotenz-Schlüssel',
              'Dieselbe Anfrage zweimal soll nur einmal wirken.',
              'backend/platform.mjs:274-281 (project_operations)'),
             ('INSERT … ON CONFLICT DO NOTHING',
              'Doppelte Eingaben fallen still weg. Daran hängt auch, ob eine Mail verschickt wird.',
              'backend/waitlist.mjs:85'),
             ('Migrationen nur vorwärts',
              'Jede Datei läuft einmal; schema_migrations merkt sich den Stand.',
              'database/manage.py, database/migrations/'),
             ('Schreibschutz per Trigger',
              'Ein Trigger kann jede Änderung mit einem Fehler abbrechen.',
              '002_project_permissions.sql')],
            ['Warum speichert die Lambda Sitzungen in PostgreSQL und nicht im Arbeitsspeicher?',
             'Jemand trägt dieselbe E-Mail zweimal in die Warteliste ein. Was passiert in der '
             'Datenbank, und warum kommt keine zweite Mail?',
             'project_operations hat Spalten für Wiederholungen (attempt_count, next_attempt_at). '
             'Warum nützen sie heute noch nichts?',
             'Warum hat legacy_project_workspaces absichtlich keinen Fremdschlüssel?'])
    return p


def build():
    tables = load()
    return [page10(tables), page11(tables), page12(tables)]
