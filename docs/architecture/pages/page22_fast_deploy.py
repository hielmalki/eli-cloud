# -*- coding: utf-8 -*-
"""Seite 22 · Schnelles Veröffentlichen: statisch, Node-ZIP oder Image-Build."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

CARD = ('rounded=1;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;fontSize=15;'
        'align=center;verticalAlign=middle;spacing=8;')
BLUE = ('#eff6ff', '#2563eb')
GREEN = ('#ecfdf5', '#059669')
AMBER = ('#fffbeb', '#b45309')
GREY = ('#f1f5f9', '#64748b')


def card(p, text, x, y, w, h, colors):
    return p.box(text, x, y, w, h, CARD % colors)


def build():
    p = Page('p22', '22 · Fast deploys (static, ZIP, image)', 1800)
    p.heading('22 · Fast deploys: drei Wege vom Ordner zur laufenden App', 40, 20, 1720, 27)
    p.box('IST · Stand 26.11.2026, in AWS ausgerollt und dort erfolgreich ausprobiert. Die Zielzeiten sind noch nicht gemessen. Auslöser: Ein Release '
          'dauerte in Produktion 3:36, weil jede App ein Container-Image bekam. Jetzt wählt das Publish-Skript den '
          'schnellsten sicheren Weg. Nach dem Netlify-Prinzip wird nur noch gebaut, was gebaut werden muss.',
          40, 70, 1720, 70, TEXT + 'fontSize=15;fontColor=#475569;')

    # Gemeinsamer Anfang
    agent = card(p, 'AI agent\n"deploy to SSC"', 40, 190, 220, 80, BLUE)
    tool = card(p, 'MCP tool deploy\n(Platform Lambda)\nToken 10 min + ein Befehl', 340, 190, 280, 80, BLUE)
    script = card(p, 'publish.mjs auf dem Rechner des Nutzers\nwählt den Weg', 700, 190, 360, 80, BLUE)
    p.edge(agent, tool, 'Aufruf')
    p.edge(tool, script, 'Befehl ausführen')

    # Weg 1: statisch
    p.band('1 · static: nur Dateien (Ziel 2–5 s)', 40, 330, 1720, 190, '#f7fefb', '#059669')
    s1 = card(p, 'prepare\nPfad + SHA-256 + Größe', 80, 390, 270, 90, GREEN)
    s2 = card(p, 'S3 projects/<id>/blobs/<sha>\nnur fehlende Inhalte,\nsigniert mit Prüfsumme', 440, 390, 320, 90, GREEN)
    s3 = card(p, 'finish (eine Transaktion)\nManifest in deployments.static_files\nVersion sofort aktiv', 850, 390, 340, 90, GREEN)
    s4 = card(p, 'App-Gateway\nprüft Zugriff, liest die Datei aus S3\nkeine App-Lambda', 1380, 390, 340, 90, GREY)
    p.edge(s1, s2, 'PUT, 12 parallel')
    p.edge(s2, s3)
    p.edge(s3, s4, 'Browser')

    # Weg 2: ZIP
    p.band('2 · zip: Node-Server ohne Build (Ziel 5–10 s)', 40, 550, 1720, 190, '#f8faff', '#2563eb')
    z1 = card(p, 'Skript: npm ci --omit=dev\n--ignore-scripts, ZIP mit\nnode_modules (≤ 20 MiB)', 80, 610, 270, 90, BLUE)
    z2 = card(p, 'submit\nServer prüft Pfade und Weg\n(backend/buildPath.mjs)', 440, 610, 320, 90, BLUE)
    z3 = card(p, 'Release-Worker über SQS\nensure_resources → publish_version\n→ activate_alias, fügt run.sh hinzu', 850, 610, 340, 90, BLUE)
    z4 = card(p, 'Lambda ssc-app-<id>-zip\nnodejs22.x arm64 +\nLambda Web Adapter Layer', 1380, 610, 340, 90, GREY)
    p.edge(z1, z2, 'PUT ZIP')
    p.edge(z2, z3, 'Auftrag')
    p.edge(z3, z4, 'ZipFile')

    # Weg 3: Image
    p.band('3 · image: alles andere (Rückfall, wie Seite 21)', 40, 770, 1720, 190, '#fffdf5', '#b45309')
    i1 = card(p, 'Build-Schritt, native Pakete,\nandere Sprache oder Dockerfile\nZIP ≤ 5 MiB ohne node_modules', 80, 830, 270, 90, AMBER)
    i2 = card(p, 'submit\nRelease + Auftrag', 440, 830, 320, 90, AMBER)
    i3 = card(p, 'Release-Worker → CodeBuild\nRailpack, Adapter, Probe GET /\nPush nach ECR', 850, 830, 340, 90, AMBER)
    i4 = card(p, 'Lambda ssc-app-<id>\nContainer-Image x86_64', 1380, 830, 340, 90, GREY)
    p.edge(i1, i2, 'PUT ZIP')
    p.edge(i2, i3, 'Auftrag')
    p.edge(i3, i4, 'Digest')

    y = 1000
    p.box('A · Wie der Weg gewählt wird', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Weg', 120), ('Bedingung', 1000), ('Beispiel', 600)], [
        ('static', '--static <Ordner>; oder kein Startbefehl und index.html im Ordner; oder der Build schreibt dist/, build/ oder out/', 'Reine HTML-Seite, React mit Vite'),
        ('zip', 'scripts.start ist "node <Datei>", kein Build- oder Installations-Skript, kein Dockerfile, Node ≤ 22, Pakete ohne nativen Code und mit package-lock.json', 'examples/task-list, Express-App'),
        ('image', 'Alles, was keine der Bedingungen oben erfüllt', 'Next.js, Python, Go, sharp, TypeScript-Server'),
    ])
    y += 30

    p.box('B · Wo vorher die Zeit verloren ging (Release f241328f, 3:36)', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Ursache', 520), ('Zeit', 100), ('Jetzt', 1100)], [
        ('Neue Build-Rolle noch nicht verwendbar', '77 s', 'Warten im selben Worker-Aufruf (1, 2, 4, 8 s), kein Fehlversuch. static und zip brauchen CodeBuild nicht'),
        ('CodeBuild mit Image-Build ohne Cache', '90 s', 'Entfällt bei static und zip. Der Image-Weg ist unverändert'),
        ('Warten auf den Minutentakt', '29 s', 'publish_version und activate_alias fragen bis zu 45 s selbst nach'),
        ('Kaltstart eines 150-MB-Images', '18 s', 'static hat keine Lambda; ein kleines ZIP startet deutlich schneller (in AWS noch zu messen)'),
    ])
    y += 30

    p.notes(y,
            'Die Seite zeigt die drei Wege, auf denen eine App veröffentlicht wird. Gemeinsam ist der Anfang: Der Agent ruft '
            'das Werkzeug deploy auf und führt genau einen Befehl aus. Das Skript entscheidet, wie viel überhaupt nötig ist.\n'
            'Statische Dateien werden nach ihrem Inhalt gespeichert: Was schon da ist, wird nicht erneut hochgeladen.\n'
            'Zum Ausrollen gehörten Migration 018, terraform apply (neue S3- und Layer-Rechte) und beide Lambda-Deployments.',
            [('Inhaltsadressierter Speicher',
              'Der Name einer Datei ist ihre Prüfsumme. Gleicher Inhalt liegt nur einmal da, und eine Version ist nur eine Liste von Namen.',
              'backend/staticDeploys.mjs, backend/staticContent.mjs'),
             ('Signierte Upload-Adresse mit Prüfsumme',
              'S3 nimmt unter der Adresse nur genau den angekündigten Inhalt an.',
              'backend/staticDeploys.mjs (prepare)'),
             ('Lambda-Layer und Web Adapter',
              'Der Adapter kommt als fertige Schicht dazu, die App bleibt ein normaler HTTP-Server.',
              'backend/lambdaDeployments.mjs (zipTarget)'),
             ('Warum die Pakete beim Nutzer installiert werden',
              'Der Worker hat Datenbank- und AWS-Rechte. Er packt nur um und führt nichts aus der App aus.',
              'mcp/publish.mjs (installDependencies), backend/zipPackage.mjs')],
            ['Warum braucht eine statische App weder CodeBuild noch Lambda?',
             'Was passiert beim zweiten Veröffentlichen ohne Änderungen?',
             'Wann fällt eine Node-App auf den Image-Weg zurück?',
             'Warum haben ZIP-Apps eine eigene Funktion mit der Endung -zip?',
             'Was verhindert, dass ein langsamer alter Build eine neuere Version überschreibt?'])
    return p
