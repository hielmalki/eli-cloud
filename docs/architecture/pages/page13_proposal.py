# -*- coding: utf-8 -*-
"""Seite 13 · Automatischer Build und Deploy je App: der Entwurf, jetzt im Code umgesetzt."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT, BOX

PANEL = ('rounded=1;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;fontSize=15;'
         'align=left;verticalAlign=top;spacing=12;')


def panel(p, y, title, lines, fill, stroke, x=40, w=1720):
    """Kasten mit Überschrift und Aufzählung. Gibt das neue y zurück."""
    text = title + '\n\n' + '\n'.join(lines)
    height = p.count_lines(text, int((w - 24) / 8.2)) * 21 + 30
    p.box(text, x, y, w, height, PANEL % (fill, stroke))
    return y + height + 24


def build():
    p = Page('p13', '13 · Automatic build & deploy per app — built and live', 1800)
    p.heading('13 · Automatic build & deploy per app — built and live', 40, 20, 1720, 27)
    p.box('GEBAUT UND IN PRODUKTION · Stand 22.11.2026. Der Entwurf wurde mit den Auflagen der Kostenkritik '
          '(Seite 14) gebaut und getestet. In Produktion läuft er seit dem 20.11.2026 (test4 veröffentlicht, Seite 05). '
          'Die Freigabe durch den Owner bleibt der einzige menschliche Schritt. Dauerhafte Ressourcen kommen '
          'aus Terraform, Ressourcen je App legt der Worker über die AWS-SDK an. Abweichungen vom Entwurf: Teil F.',
          40, 70, 1720, 60,
          TEXT + 'fontSize=15;fontColor=#475569;')

    # ---------------------------------------------------------------- Band 1
    p.band('1 · EINREICHEN UND FREIGEBEN · läuft in Produktion', 40, 150, 1720, 250,
           '#eef2ff', '#818cf8')
    ai = p.box('AI-Client über MCP\nrelease_begin_upload\nrelease_submit', 60, 210, 220, 105)
    backend = p.service('ssc-platform-backend\nMCP und Plattform-API', 'lambda', 370, 215,
                        '#ED7100', 230)
    bucket = p.service('S3 ssc-s3-prod\nprojects/<id>/uploads/<uuid>.zip', 's3', 630, 215,
                       '#7AA116', 260)
    pg = p.service('RDS PostgreSQL\nrelease_reviews = pending', 'rds', 890, 215, '#3B48CC', 230)
    owner = p.box('Owner im Browser\nRelease freigeben\nweiter mit Schritt 5', 1070, 210, 220, 105)
    p.box('Die Plattform-Lambda braucht nach draußen nur Cognito, S3 und SES: IPv6 und S3-Gateway-Endpunkt statt NAT. '
          'Ein S3-Event ist hier kein Auslöser. Zum Zeitpunkt des Uploads ist der Code weder '
          'geprüft noch freigegeben, und das Event kennt weder Projekt noch Release-Zustand.',
          1340, 205, 400, 160,
          'rounded=1;whiteSpace=wrap;html=0;fillColor=#fef2f2;strokeColor=#dc2626;dashed=1;'
          'fontSize=14;align=left;spacing=10;')
    p.edge(ai, backend, '1 · begin_upload')
    p.edge(backend, bucket, '2 · presigned PUT')
    p.edge(bucket, pg, '3 · submit prüft Objekt')
    p.edge(pg, owner, '4 · pending')

    # ---------------------------------------------------------------- Band 2
    p.band('2 · ORCHESTRIERUNG · eine Warteschlange, ein Worker, Ereignisse statt Warteschleifen',
           40, 420, 1720, 370, '#fff7ed', '#ed7100')
    outbox = p.box('5 · Freigabe-Transaktion\nrelease_reviews = approved,\n'
                   'release_builds = queued und\nOutbox-Eintrag in einer Transaktion',
                   60, 490, 300, 115, BOX.replace('#eef2ff', '#e5f4ea'))
    queue = p.service('6 · SQS FIFO ssc-release-jobs\nMessageGroupId = projectId · DLQ',
                      'sqs', 520, 495, '#E7157B', 250)
    worker = p.service('7 · ssc-release-worker\nProjekt-Lease + Generation', 'lambda', 830, 495,
                       '#ED7100', 240)
    steps = p.box('Der Worker erledigt je Nachricht genau einen Schritt und endet danach:\n\n'
                  '· Lease auf den Auftrag nehmen, Zaun-Zähler erhöhen\n'
                  '· ensure_resources · start_build · await_build\n'
                  '· publish_version · activate_alias (nach HTTP 200)\n'
                  '· Jeden Wechsel nur mit passender Generation schreiben (CAS)',
                  1080, 470, 640, 170,
                  'rounded=1;whiteSpace=wrap;html=0;fillColor=#ffffff;strokeColor=#ed7100;'
                  'fontSize=15;align=left;verticalAlign=top;spacing=12;')
    p.edge(outbox, queue)
    p.edge(queue, worker)
    p.edge(worker, steps)

    p.box('', 90, 680, 70, 70,
          'shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.eventbridge;'
          'fillColor=#E7157B;strokeColor=none;')
    p.box('EventBridge · fertiger Build\nweckt den Worker sofort',
          175, 680, 380, 70, TEXT + 'fontSize=15;')
    p.box('', 600, 680, 70, 70,
          'shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.eventbridge;'
          'fillColor=#E7157B;strokeColor=none;')
    p.box('EventBridge-Zeitplan · jede Minute: abgelaufene Leases,\n'
          'verlorene Nachrichten, nicht versendete Outbox-Zeilen', 685, 680, 420, 70, TEXT + 'fontSize=15;')
    p.box('FIFO ordnet Nachrichten, serialisiert aber kein mehrstufiges Release und kennt keinen '
          'Timer je Nachricht. Deshalb Lease mit Ablaufdatum, Zaun-Zähler und der Zeitplan.',
          1140, 675, 580, 80, TEXT + 'fontSize=15;fontColor=#9a3412;')

    # ---------------------------------------------------------------- Band 3
    p.band('3 · RESSOURCEN JE APP · der Worker legt sie über die AWS-SDK an · Terraform bleibt in CI '
           'und verwaltet die Steuerebene', 40, 810, 1720, 265, '#f0fdf4', '#7aa116')
    p.service('IAM-Rolle ssc-app-<projectId>\nenge eigene Policy, dazu\nPermissions Boundary',
              'identity_and_access_management', 150, 875, '#DD344C', 250, 85)
    p.service('ECR ssc/app/<projectId>\nPull-Policy für lambda.amazonaws.com\nmit aws:SourceArn',
              'ecr', 520, 875, '#ED7100', 290, 85)
    p.service('Lambda ssc-app-<projectId>\nAlias live, optional\nreservierte Parallelität', 'lambda', 890, 875,
              '#ED7100', 250, 85)
    p.service('Log-Gruppe je App\n/aws/lambda/ssc-app-<projectId>\nmit Aufbewahrungsfrist',
              'cloudwatch_2', 1260, 875, '#E7157B', 250, 85)
    p.box('Feste Namen machen nur das Anlegen wiederholbar. Jeder Zustandswechsel wird mit '
          'Bedingung geschrieben, der Abgleich holt Liegengebliebenes nach.', 1500, 870, 240, 175,
          'rounded=1;whiteSpace=wrap;html=0;fillColor=#ffffff;strokeColor=#7aa116;fontSize=14;'
          'align=left;verticalAlign=top;spacing=10;')

    # ---------------------------------------------------------------- Band 4
    p.band('4 · BUILD UND AKTIVIERUNG · ein geteiltes CodeBuild-Projekt, Build-Rolle je Projekt '
           '(getrenntes Build-Konto noch offen)', 40, 1095, 1720, 340, '#f1f5f9', '#475569')
    src = p.service('8 · S3 Quelle\nreleases/<releaseId>.zip mit fester VersionId', 's3',
                    130, 1160, '#7AA116', 240)
    cb = p.service('9 · CodeBuild\nBuild-Rolle je Projekt, Zeit- und Größenlimit',
                   'codebuild', 450, 1160, '#ED7100', 260)
    ecr = p.service('10 · ECR push, Digest melden\nTag releaseId, Deploy per Digest', 'ecr', 790, 1160,
                    '#ED7100', 240)
    fn = p.service('11 · UpdateFunctionCode mit Digest\ndanach PublishVersion', 'lambda',
                   1130, 1160, '#ED7100', 250)
    health = p.box('12 · Health-Invoke der neuen Version\n\nErst bei HTTP 200 zeigt der Alias live '
                   'darauf, und zwar per Bedingung.\nRücknahme ist ein Alias-Wechsel zurück.',
                   1420, 1150, 300, 190,
                   'rounded=1;whiteSpace=wrap;html=0;fillColor=#ffffff;strokeColor=#475569;'
                   'fontSize=15;align=left;verticalAlign=top;spacing=12;')
    p.edge(src, cb)
    p.edge(cb, ecr)
    p.edge(ecr, fn)
    p.edge(fn, health)
    p.box('Der Build braucht Netz, sonst lassen sich keine Abhängigkeiten installieren. Die Grenze '
          'ist deshalb nicht Docker, sondern die Build-Rolle je Projekt. OFFEN: das getrennte Build-Konto '
          'mit gesperrtem Metadatendienst und Egress nur zur Paketquelle (Seite 14).', 60, 1350, 820, 80,
          TEXT + 'fontSize=15;')
    p.box('Das App-Gateway (Seite 16, gebaut) ruft die nummerierte Version der aktiven Bereitstellung auf, nie $LATEST und nie eine öffentliche '
          'Function-URL. Die Aufräumregel in ECR behält die neuesten drei Images, darunter '
          'aktives und Rollback-Image.', 940, 1350, 780, 80, TEXT + 'fontSize=15;')


    y = 1495
    p.box('A · Was sich gegenüber vorher ändert', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Thema', 250), ('Vorher (Seite 05 alt)', 700), ('Jetzt im Code', 770)], [
        ('Auslöser', 'Timer alle 5 Sekunden im lokalen Prozess fragt die Datenbank', 'Die Freigabe schreibt den Auftrag in derselben Transaktion (Outbox) und sendet ihn an SQS FIFO'),
        ('Wer arbeitet', 'backend/index.mjs, nur lokal', 'eigene Worker-Lambda ssc-release-worker (backend/worker.mjs). Lokal läuft derselbe Code über backend/index.mjs'),
        ('App-Lambda', 'eine feste Funktion für ein Projekt', 'je Projekt eigene Rolle, eigenes ECR-Repository, eigene Lambda, eigene Log-Gruppe'),
        ('Build', 'ein CodeBuild-Projekt im selben Konto', 'geteiltes CodeBuild-Projekt im selben Konto, Build-Rolle je Projekt. Getrenntes Build-Konto: offen'),
        ('Zustand', 'Statuswerte in PostgreSQL, Advisory-Lock je Prozess', 'Lease mit Ablauf und Zaun-Zähler je Auftrag, ein offener Auftrag je Projekt, jeder Wechsel mit Bedingung'),
        ('Rücknahme', 'nicht gebaut', 'gebaut: Alias und aktive Version zurück auf die vorherige erfolgreiche Version, ohne Neubau'),
        ('Netz', 'Plattform-Lambda ohne NAT (Seite 02)', 'Worker in denselben Dual-Stack-Subnetzen, jeder SDK-Client mit useDualstackEndpoint. Per Egress-Probe am 20.11.2026 bestätigt, auch für ECR'),
    ], fill_for=lambda r, c, t: '#fffbeb' if c == 2 else None)
    y += 30

    y = panel(p, y, 'B · Warum kein S3-Ereignis als Auslöser', [
        '· Beim Upload ist der Code weder geprüft noch freigegeben. Ein Build daraus würde die Freigabe umgehen.',
        '· Das Ereignis kennt nur Bucket und Schlüssel. Projekt, Freigabestatus und Besitzer stehen in PostgreSQL.',
        '· S3-Ereignisse kommen mindestens einmal an, manchmal doppelt.',
        '· Als zusätzliches Signal (Upload fertig, Größe, Prüfsumme) bleibt es nützlich.',
    ], '#fef2f2', '#dc2626')
    y = panel(p, y, 'C · Wie die Apps getrennt bleiben', [
        '· Jede App hat eigene Lambda, eigene Ausführungsrolle und eigenes ECR-Repository.',
        '· Die Rolle entsteht nur mit Permissions Boundary. Die Boundary ist die Obergrenze. Dazu kommt eine enge eigene Policy.',
        '· Die App-Lambda liegt nicht in der VPC, erreicht die Plattform-Datenbank nicht und hat keine öffentliche Function-URL.',
        '· Reservierte Parallelität je App begrenzt den Schaden einer einzelnen App. Provisioned Concurrency kostet im Leerlauf und entfällt.',
    ], '#ecfdf5', '#059669')
    y = panel(p, y, 'D · Warum der Ablauf stabil bleibt', [
        '1. Outbox: Freigabe und Auftrag stehen in einer Transaktion.',
        '2. Lease und Generation: je Projekt läuft genau ein Release. Veraltete Nachrichten werden verworfen.',
        '3. Bedingte Schreibvorgänge: ein Zustand oder Alias wechselt nur, wenn der erwartete Vorzustand noch stimmt.',
        '4. Abgleich: ein Lauf je Minute prüft offene Aufträge gegen CodeBuild und Lambda und repariert Abweichungen.',
        '5. DLQ und Alarm: was nach fünf Versuchen scheitert, landet sichtbar in der Dead-Letter-Queue.',
        '6. Deploy per Digest, nicht per Tag: es läuft genau das geprüfte Image. Die Rücknahme ist ein Alias-Wechsel.',
    ], '#eef2ff', '#6366f1')
    y = panel(p, y, 'E · Stand der Umsetzung (ERLEDIGT = im Code und getestet, nichts davon in AWS angewendet)', [
        '1. Build-Konto, Job-Rolle, Plattform-Buildspec: Job-Rolle je Projekt und Buildspec ERLEDIGT. Getrenntes Build-Konto OFFEN.',
        '2. Permissions Boundary und Worker-Rolle in Terraform ERLEDIGT (iam.tf.json). Apply in CI OFFEN: Zustand liegt lokal ohne Sperre.',
        '3. CodeBuild-Projekt als Code ERLEDIGT (Import vor dem Apply nötig). ECR je App legt der Worker an, ERLEDIGT.',
        '4. Worker-Lambda mit SQS, DLQ, Lease und Zaun-Zähler ERLEDIGT.',
        '5. Outbox und Freigabe-Transaktion ERLEDIGT (ReleaseReviews.decide).',
        '6. EventBridge-Regel für CodeBuild und Zeitplan ERLEDIGT (events.tf.json).',
        '7. Abgleich offener Aufträge ERLEDIGT (ReleaseJobs.reconcile).',
        '8. Plattform-Lambda ohne NAT: erledigt, siehe Seite 02.',
        '9. Produktionssperre in backend/mcpRoutes.mjs entfernt ERLEDIGT. Einschalten (Variablen, SSC_CODEBUILD_PROJECT_ID) OFFEN.',
    ], '#fff7ed', '#ed7100')
    y = panel(p, y, 'F · Abweichungen vom Entwurf', [
        '· Zeitplan: eine EventBridge-Regel mit rate(1 minute) statt EventBridge Scheduler. Gleiche Wirkung, keine zusätzliche Rolle. '
        'Einmalige Termine je Auftrag gibt es nicht: next_attempt_at steht in der Tabelle, der Abgleich sendet, was fällig ist.',
        '· Eine neue Freigabe löst einen noch offenen älteren Auftrag desselben Projekts ab (superseded). Die neueste Freigabe gewinnt.',
        '· Der Digest kommt aus dem Build (exported variable), nicht aus ecr:DescribeImages. Im heißen Pfad gibt es keinen ECR-Aufruf.',
        '· Die Rücknahme läuft in der Plattform-Lambda, nicht im Worker. Sie darf nur Aliase von ssc-app-* umsetzen.',
        '· Die Worker-Lambda nutzt nodejs22.x, weil der gepinnte AWS-Provider nodejs24.x noch nicht kennt.',
        '· PostgreSQL bleibt (Seite 14). Kein DynamoDB-Umbau.',
    ], '#f5f3ff', '#7c3aed')

    p.notes(y,
            'Das Diagramm zeigt den Entwurf, der jetzt im Code steht. In Produktion läuft er seit dem 20.11.2026.\n'
            'Nach der Freigabe schreibt die Plattform den Auftrag in eine Warteschlange. Ein eigener '
            'Worker arbeitet ihn in kleinen, wiederholbaren Schritten ab.\n'
            'Der Worker legt die Ressourcen der App an, lässt das Image bauen und veröffentlicht eine '
            'neue Lambda-Version. Erst wenn ein Test-Aufruf klappt, wird die Version live geschaltet.\n'
            'Der Worker ist bewusst nicht das öffentliche Backend. Das Backend im Internet soll keine '
            'Rechte haben, Rollen und Funktionen anzulegen.',
            [('Warteschlange und Dead-Letter-Queue',
              'Eine Warteschlange entkoppelt Auftrag und Arbeit. Was nicht klappt, landet in der DLQ.',
              'terraform/queues.tf.json; backend/releaseJobs.mjs (publish, reconcile)'),
             ('Outbox-Muster',
              'Eine Änderung und der Auftrag dazu werden in einer Transaktion gespeichert. So geht keins '
              'von beiden verloren.',
              'backend/releaseReviews.mjs (decide), backend/releaseJobs.mjs (enqueueReleaseJob)'),
             ('Lease und Generationsnummer',
              'Ein Schloss mit Ablaufdatum plus eine Versionsnummer. So arbeitet nie ein veralteter Lauf '
              'weiter.',
              'backend/releaseJobs.mjs (claim, advance); database/tests/releasePipeline.mjs'),
             ('Permissions Boundary',
              'Eine Obergrenze für IAM-Rechte. Auch eine neu angelegte Rolle kann sie nicht überschreiten.',
              'terraform/iam.tf.json; backend/appResources.mjs'),
             ('Digest gegen Tag',
              'Ein Tag lässt sich umhängen. Ein Digest bezeichnet genau ein Image.',
              'backend/releaseImage.mjs (Digest aus dem Build); backend/lambdaDeployments.mjs'),
             ('Alias und Rücknahme',
              'Ein Alias zeigt auf eine Version. Zurückschalten heißt, ihn umzusetzen.',
              'backend/lambdaDeployments.mjs (activate, rollback)')],
            ['Warum startet der Build nicht direkt, wenn die ZIP-Datei in S3 liegt?',
             'Was verhindert, dass zwei Worker gleichzeitig dasselbe Projekt bearbeiten?',
             'Eine Nachricht kommt doppelt an. Warum richtet sie keinen Schaden an?',
             'Warum läuft der Worker nicht im öffentlichen Backend?',
             'Welche Punkte in Teil E sind offen, und warum lassen sie sich nicht im Code erledigen?'])
    return p
