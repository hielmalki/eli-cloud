# -*- coding: utf-8 -*-
"""Seite 05 · Release-Pipeline: von der Einreichung bis zur aktiven App-Version."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

PANEL = ('rounded=1;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;fontSize=15;'
         'align=left;verticalAlign=top;spacing=12;')
Y_TOP, STEP = 190, 62


def msg_y(index):
    """y-Position der Nachricht mit Nummer index (1-basiert), passend zu Page.sequence."""
    return Y_TOP + 110 + (index - 1) * STEP


def panel(p, y, text, fill, stroke, x=40, w=1720):
    """Kasten, dessen Höhe aus dem Text folgt. Gibt das neue y zurück."""
    height = p.count_lines(text, int((w - 24) / 8.2)) * 21 + 30
    p.box(text, x, y, w, height, PANEL % (fill, stroke))
    return y + height + 24


def build():
    p = Page('p05', '05 · Release pipeline — publish an app', 1800)
    p.heading('05 · Release pipeline — publish an app', 40, 20, 1720, 27)
    p.box('HINWEIS 26.11.2026: Dieses Diagramm zeigt den Image-Weg im Stand 22.11.2026. Heute ruft der Agent das Werkzeug '
          'deploy auf, das Einreichen gilt als Freigabe, und statische Apps sowie Node-Apps ohne Build brauchen keinen '
          'Image-Build. Aktueller Ablauf: Seite 22.',
          40, 150, 1720, 34, TEXT + 'fontSize=14;fontStyle=1;fontColor=#b91c1c;')
    p.box('IST · Stand 22.11.2026. Der ganze Weg ist umgesetzt: Freigabe, Auftrag, Worker, '
          'Ressourcen je App, Build, Version, Health-Aufruf, Alias "live" und Rücknahme. Lokal und im Test '
          'läuft derselbe Worker-Code wie in AWS. In Produktion ist die Pipeline eingeschaltet: Das Projekt test4 '
          'wurde am 20.11.2026 gebaut und als Version 1 veröffentlicht. Was dafür nötig war, steht in Teil C. '
          'Geöffnet wird die App über das App-Gateway (Seite 16).',
          40, 66, 1720, 80, TEXT + 'fontSize=15;fontColor=#475569;')

    # Hintergründe zuerst zeichnen, damit sie hinter den Pfeilen liegen
    p.box('IN PRODUKTION HEUTE', 40, msg_y(1) - 36, 1720, 8 * STEP,
          'rounded=0;fillColor=#f0fdf4;strokeColor=#86efac;dashed=1;verticalAlign=top;align=right;'
          'spacingRight=12;spacingTop=2;fontSize=15;fontStyle=1;fontColor=#15803d;')
    p.box('SEIT 20.11.2026 AUCH IN PRODUKTION EINGESCHALTET (test4 veröffentlicht)', 40, msg_y(9) - 36, 1720,
          10 * STEP,
          'rounded=0;fillColor=#f0fdf4;strokeColor=#86efac;dashed=1;verticalAlign=top;align=right;'
          'spacingRight=12;spacingTop=2;fontSize=15;fontStyle=1;fontColor=#c2410c;')

    y = p.sequence(
        ['AI agent', 'Backend (MCP)', 'S3', 'Owner browser', 'PostgreSQL', 'SQS + Worker',
         'CodeBuild + ECR', 'App Lambda'],
        [(0, 1, 'release_begin_upload'),
         (1, 0, 'presigned PUT URL (10 min)'),
         (0, 2, 'PUT the ZIP straight to S3'),
         (0, 1, 'release_submit(uploadId)'),
         (1, 2, 'read, check, store'),
         (1, 4, 'release_reviews = pending'),
         (0, 1, 'get_status: waiting'),
         (3, 1, 'owner approves (browser, CSRF)'),
         (1, 4, 'approved + release_jobs in one transaction'),
         (1, 5, 'SendMessage (FIFO, group = projectId)'),
         (5, 5, 'ensure_resources: roles, ECR repo, logs'),
         (5, 6, 'StartBuild, own role'),
         (6, 6, 'docker build, readiness test, push, digest'),
         (6, 5, 'build done (event)'),
         (5, 7, 'create/update function, publish'),
         (5, 7, 'health invoke must return 200'),
         (5, 4, 'alias live, DB active'),
         (0, 1, 'release_get_status: live')],
        y_top=Y_TOP, step=STEP)

    y += 10
    p.box('A · Statuswerte in der Datenbank', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Tabelle', 300), ('Status, in dieser Reihenfolge', 900), ('Wer setzt ihn', 520)], [
        ('release_reviews', 'pending → approved  oder  declined', 'ReleaseReviews.submit und decide (Owner im Browser)'),
        ('release_jobs', 'queued → running → queued (nächster Schritt) … → done  oder  failed / dead / superseded',
         'ReleaseJobs, nur mit passender Generation. Schritte: ensure_resources, start_build, await_build, '
         'publish_version, activate_alias'),
        ('release_builds', 'starting → building → succeeded  oder  failed  oder  unknown',
         'ReleaseBuilds (liest CodeBuild und den Digest des Images)'),
        ('deployments', 'deploying → succeeded  oder  failed  oder  rolled_back',
         'LambdaDeployments nach dem Health-Aufruf und bei der Rücknahme'),
        ('app_resources', 'eine Zeile je Projekt: Rollen, Repository, Funktion, Log-Gruppe',
         'AppResources.ensure (Worker), wiederholbar'),
    ])
    y += 30

    p.box('B · Was jede Stufe absichert', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    p.box('Beim Einreichen\n\n· Der S3-Schlüssel entsteht aus dem angemeldeten Projekt, nie aus Eingaben des Agenten.\n'
          '· Objekte über 5 MiB werden abgelehnt.\n· Pfadregeln und Dateigrenzen werden erneut geprüft. Ein Manifest gibt es nicht mehr.\n'
          '· Das ZIP wird mit fester VersionId gespeichert. Gebaut wird genau diese Version.\n'
          '· Das Zwischenobjekt im Upload-Ordner wird gelöscht.',
          40, y, 840, 215, PANEL % ('#ecfdf5', '#059669'))
    p.box('Beim Freigeben, Bauen und Veröffentlichen\n\n· Nur der Owner im Browser darf freigeben. Der Agent kann nur lesen.\n'
          '· Freigabe und Auftrag stehen in einer Transaktion (Outbox). Nichts geht zwischen beiden verloren.\n'
          '· Ein Lease mit Ablaufdatum und ein Zaun-Zähler pro Projekt: Ein Worker, der den Lease verloren '
          'hat, kann nichts mehr schreiben.\n'
          '· Jede Rolle trägt eine Permissions Boundary. Die Build-Rolle sieht nur den eigenen Quellpfad und das '
          'eigene Repository.\n'
          '· Deployt wird per Digest aus dem Build, nie per Tag. Der Alias wechselt erst nach HTTP 200.',
          920, y, 840, 215, PANEL % ('#fff7ed', '#ed7100'))
    y += 245

    p.box('C · Was zum Einschalten in Produktion nötig war (erledigt)', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    y = panel(p, y,
              '· Migration 014_release_jobs auf RDS anwenden. Das Backend startet sonst nicht (Platform.check).\n'
              '· terraform apply: Boundaries, Queue mit DLQ, Worker-Lambda, EventBridge, CodeBuild-Projekt '
              '(erst importieren). Der Zustand liegt lokal und ohne Sperre: vorher S3-Backend einrichten oder nur '
              'von einem Rechner anwenden. Nichts davon ist angewendet.\n'
              '· scripts/deploy-worker.sh ausführen und DATABASE_URL an der Worker-Lambda setzen.\n'
              '· An der Plattform-Lambda SSC_RELEASE_QUEUE_URL, SSC_APP_BOUNDARY_ARN, SSC_BUILD_BOUNDARY_ARN und '
              'SSC_CODEBUILD_PROJECT setzen. Erst damit ist die Pipeline an.\n'
              '· Zuerst ein Projekt freigeben (SSC_CODEBUILD_PROJECT_ID), dann die Variable entfernen.',
              '#fef2f2', '#dc2626')

    p.box('D · Grenzen und Ungeprüftes', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    y = panel(p, y,
              '· Eine veröffentlichte App öffnet seit 22.11.2026 das App-Gateway (Seite 16) im Browser, unter '
              '<projekt-id>.eli-cloud.app.\n'
              '· Kein getrenntes Build-Konto (Seite 14). Der Build läuft privilegiert im Plattform-Konto. Die '
              'Build-Rolle je Projekt ist die Grenze, aber kein Ersatz.\n'
              '· Nicht gegen echtes AWS geprüft: die Wirkung '
              'der ECR-Richtlinie mit aws:sourceArn auf eine noch nicht angelegte Funktion und der erste echte Lauf. '
              'Die Egress-Probe ist bestanden (20.11.2026). Alles Übrige ist mit Fakes getestet (npm run test:release).\n'
              '· Es gibt kein Manifest mehr: Railpack erkennt jede App selbst. Was im Build passiert und welche Grenzen gelten, steht auf Seite 21.',
              '#fffbeb', '#b45309')

    p.notes(y,
            'Das Diagramm zeigt den Weg einer neuen App-Version von der Einreichung bis zur Aktivierung.\n'
            'Der KI-Agent packt den Code als ZIP und lädt es direkt zu S3 hoch. Das Backend prüft das ZIP '
            'und legt eine Prüfung an.\n'
            'Der Owner gibt im Browser frei. In derselben Transaktion entsteht ein Auftrag. Ein eigener Worker '
            'legt die Ressourcen der App an, lässt CodeBuild ein Docker-Image bauen und veröffentlicht eine '
            'neue Version der App-Lambda.\n'
            'Erst wenn ein Test-Aufruf 200 liefert, zeigt der Alias "live" auf die Version.\n'
            'In Produktion läuft der ganze Weg. Der obere Teil gilt seit dem ersten Release, der untere seit '
            'dem 20.11.2026.',
            [('Presigned URL',
              'Eine Upload-Adresse, die nur kurz und nur für eine Datei gilt.',
              'backend/mcpServer.mjs (ReleaseUploads.begin)'),
             ('S3-Versionierung und VersionId',
              'Die VersionId zeigt auf genau eine Fassung der Datei. So wird nie etwas anderes gebaut '
              'als das, was geprüft wurde.',
              'backend/releaseReviews.mjs (submit)'),
             ('Outbox-Muster',
              'Eine Änderung und der Auftrag dazu werden in einer Transaktion gespeichert. So geht keins von '
              'beiden verloren.',
              'backend/releaseReviews.mjs (decide), backend/releaseJobs.mjs (enqueueReleaseJob, publish)'),
             ('Lease und Zaun-Zähler',
              'Ein Schloss mit Ablaufdatum plus eine Zahl, die bei jedem Beanspruchen steigt. Wer mit einer '
              'älteren Zahl schreibt, wird abgewiesen.',
              'backend/releaseJobs.mjs (claim, advance); database/tests/releasePipeline.mjs'),
             ('Container-Image für Lambda',
              'Die App wird als Docker-Image gebaut. Ein Adapter übersetzt zwischen Lambda und der '
              'Web-App im Image.',
              'backend/releaseImage.mjs'),
             ('Lambda-Version, Digest und Alias',
              'Eine veröffentlichte Version ändert sich nie. Der Digest bezeichnet genau ein Image. Der Alias '
              'zeigt auf eine Version, zurückschalten heißt, ihn umzusetzen.',
              'backend/lambdaDeployments.mjs (publish, activate, rollback)'),
             ('Permissions Boundary',
              'Eine Obergrenze für IAM-Rechte. Auch eine vom Worker angelegte Rolle kann sie nicht '
              'überschreiten.',
              'terraform/iam.tf.json; backend/appResources.mjs')],
            ['Warum geht das ZIP nicht durch das Backend, sondern direkt zu S3?',
             'Was verhindert, dass nach der Prüfung eine andere Datei gebaut wird, als der Owner '
             'freigegeben hat?',
             'Warum darf der Agent die Freigabe nicht selbst erteilen, obwohl sein Schlüssel auf den '
             'Owner zurückgeht?',
             'Der Health-Aufruf liefert 500. Was passiert mit der neuen Version, und was mit der '
             'bisher aktiven?',
             'Zwei Worker bekommen dieselbe Nachricht. Warum richtet das keinen Schaden an, und was '
             'passiert mit dem, dessen Lease abgelaufen ist?',
             'Warum steht der Auftrag in derselben Transaktion wie die Freigabe, und nicht erst danach?'])
    return p
