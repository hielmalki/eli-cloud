# -*- coding: utf-8 -*-
"""Seite 14 · Kostenkritik und Serverless-Alternative (Inhalt unverändert aus pages/page14_costs.xml)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page


def build():
    xml = (Path(__file__).parent / 'page14_costs.xml').read_text(encoding='utf-8')
    p = Page.from_xml(xml, 'p14', '14 · Kostenkritik und Serverless-Alternative', 1800)
    # Was gebaut wurde, gegen die Rechnung gehalten. Die Zahlen stehen auf dieser Seite, hier steht nur,
    # was die Umsetzung davon abweicht oder zusätzlich kostet.
    y = p.bottom() + 40
    text = ('Nachtrag 17.11.2026 · Die Umsetzung gegen diese Rechnung\n\n'
            '· Gebaut wurde die Empfehlung dieser Seite: Freigabe, Outbox, Worker, Digest und Rücknahme bleiben, '
            'PostgreSQL bleibt, die App-Lambda liegt ohne VPC, keine Provisioned Concurrency, kein NAT.\n'
            '· Neu und nicht in der Rechnung: der Abgleich läuft jede Minute als EventBridge-Zeitplan. Das sind '
            'rund 43.200 kurze Worker-Aufrufe im Monat, nach den Preisen dieser Seite unter 0,05 USD. Der '
            'Worker hält bis zu zwei Datenbankverbindungen je Instanz und läuft mit höchstens zwei Instanzen.\n'
            '· ECR: Die Lebenszyklusregel behält die neuesten drei Images je App (aktiv, Rücknahme, neuester '
            'Kandidat). Mit fünf wäre der Speicher je App bis zu fünfmal so groß wie im Modell von 1 GB.\n'
            '· Je Release fallen Build-Minuten an (Modell: 3 Minuten). Das CodeBuild-Projekt begrenzt die '
            'gleichzeitigen Builds auf zwei und jeden Build auf zehn Minuten.\n'
            '· Nicht umgesetzt, aber verlangt: das getrennte Build-Konto. Es verursacht keine Grundgebühr, '
            'aber Betriebsaufwand.\n'
            '· Nicht gegen eine AWS-Rechnung geprüft. Alle Zahlen bleiben US-Referenzpreise.')
    height = p.count_lines(text, int((1720 - 24) / 8.2)) * 21 + 30
    p.box(text, 40, y, 1720, height,
          'rounded=1;whiteSpace=wrap;html=0;fillColor=#fff7ed;strokeColor=#ed7100;fontSize=15;'
          'align=left;verticalAlign=top;spacing=12;')
    p.notes(y + height + 24,
            'Diese Seite prüft den Vorschlag von Seite 13 auf seine Kosten.\n'
            'Ergebnis: Der Ablauf mit Freigabe, Warteschlange und Worker bleibt. Die Datenbank '
            '(RDS) ist aber ein Fixposten, den jeder Kunde mitträgt.\n'
            'Die Seite zeigt eine Alternative mit niedrigen Leerlaufkosten: DynamoDB statt '
            'PostgreSQL und eine Lambda ohne eigenes Netz.\n'
            'Die Rechnung zeigt auch: Der Umbau lohnt sich für den ersten Start nicht. Der '
            'Hebel mit dem besten Verhältnis war der Wegfall des NAT Gateways. Der ist erledigt '
            '(siehe Seite 02).\n'
            'Alle Preise sind US-Referenzpreise und kein Angebot für Frankfurt.',
            [('Fixe und gemeinsame Kosten',
              'RDS und NAT kosten gleich viel bei einem Nutzer und bei hundert. Je Kunde sinkt der '
              'Anteil mit jedem Zahler.',
              'Diese Seite, Kasten "Szenarien / Rentabilität"'),
             ('Amortisation',
              'Umbaukosten geteilt durch monatliche Ersparnis ergibt die Monate bis zum '
              'Break-even.',
              'Diese Seite, Kasten "Empfehlung & Migration"'),
             ('DynamoDB gegen PostgreSQL',
              'DynamoDB braucht ein anderes Datenmodell und hat andere Transaktionsgrenzen. Der '
              'Umstieg ist ein Umbau, kein Tausch der Verbindungs-URL.',
              'backend/platform.mjs (SQL-Zugriffe), database/migrations/'),
             ('SQS FIFO und Nebenläufigkeit',
              'FIFO ordnet Nachrichten. Ein Release besteht aber aus mehreren Schritten. Darum '
              'braucht es zusätzlich Lease und Generationsnummer.',
              'Diese Seite, Kasten "Stabilität & Isolation"; Seite 13'),
             ('Ruhende Apps kosten trotzdem',
              'Images in ECR, Daten, Backups und Logs verursachen Kosten ohne Datenverkehr.',
              'Diese Seite, Kasten "Szenarien / Rentabilität"')],
            ['Warum sind RDS und NAT "gemeinsame Fixkosten"? Was bedeutet das für die Kosten '
             'je Kunde bei 1, 10 und 100 Zahlern?',
             'Warum lohnt sich der Umbau von PostgreSQL auf DynamoDB nach der Rechnung auf dieser '
             'Seite nicht?',
             'Was ist der Unterschied zwischen "Nachrichten ordnen" und "ein Release sicher '
             'abarbeiten"?',
             'Warum kostet eine App Geld, obwohl niemand sie benutzt?'])
    return p
