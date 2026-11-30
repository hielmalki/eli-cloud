# -*- coding: utf-8 -*-
"""Seite 21 · Jede App mit Railpack bauen und als Lambda veröffentlichen (gebaut)."""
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
    p = Page('p21', '21 · Any app, built with Railpack', 1800)
    p.heading('21 · Any app, built with Railpack', 40, 20, 1720, 27)
    p.box('IST seit 24.11.2026 · Gebaut und in Produktion geprüft: eine Node-App ohne Abhängigkeiten (ssc-task-list) und '
          'eine React-Web-App eines Dritten. Es gibt kein Manifest und keine Vorlage: Die Plattform nimmt den App-Ordner so, '
          'wie er ist. Railpack erkennt Framework, Paketmanager und Startbefehl selbst und erzeugt daraus ein Container-Image. '
          'Die Plattform setzt den Lambda Web Adapter darauf und veröffentlicht das Image als Lambda. Der Weg bis zur '
          'Freigabe steht auf Seite 05, das Öffnen im Browser auf Seite 16. Seit Seite 22 ist dieser Weg nur noch der '
          'Rückfall für Apps, die gebaut werden müssen.',
          40, 70, 1720, 110, TEXT + 'fontSize=15;fontColor=#475569;')

    y = p.sequence(
        ['AI agent (publish.mjs)', 'Platform Lambda', 'S3 + PostgreSQL', 'Release worker', 'CodeBuild', 'ECR + App Lambda'],
        [(0, 1, 'release_begin_upload → presigned PUT link (10 min)'),
         (0, 2, 'PUT the source ZIP to S3 (at most 5 MiB, 1000 files, no secrets)'),
         (0, 1, 'release_submit(uploadId): check ZIP, store with fixed VersionId'),
         (1, 2, 'one transaction: release (approved) + release job, then message to SQS'),
         (3, 2, 'step ensure_resources: build role, app role, ECR repo, log group per project'),
         (3, 4, 'StartBuild with the project\'s own build role, source = this S3 version'),
         (4, 4, 'railpack prepare → BuildKit builds ssc-base → adapter layer → readiness probe GET /'),
         (4, 5, 'docker push to ECR, digest reported as SSC_IMAGE_DIGEST'),
         (3, 4, 'step await_build: read status; on failure phase, message and error lines'),
         (3, 5, 'CreateFunction / UpdateFunctionCode by digest, PublishVersion'),
         (3, 5, 'health check on the numbered version, then the version becomes active'),
         (3, 2, 'deployment succeeded, project is live (page 16 opens it)')],
        y_top=190, step=62)

    y += 20
    p.box('A · Was im Build passiert (backend/releaseImage.mjs, imageBuildspec)', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Schritt', 90), ('Befehl', 560), ('Warum', 1070)], [
        ('1', 'Railpack 0.43.1 installieren', 'Feste Version, damit der Build reproduzierbar bleibt. Sie wird nur in releaseImage.mjs geändert'),
        ('2', 'docker buildx create --driver docker-container (moby/buildkit v0.35.1)', 'Eigener BuildKit mit allen Funktionen, bis zu drei Versuche gegen kurze Ausfälle der Registry. Ohne ihn scheitert Railpack (Teil C)'),
        ('3', 'railpack prepare', 'Erkennt die App (zum Beispiel Vite/React, Next.js, Node, Python, Go) und schreibt einen Bauplan'),
        ('4', 'docker buildx build --builder railpack', 'BuildKit führt den Bauplan aus: Abhängigkeiten installieren, App bauen. Ergebnis: lokales Image ssc-base'),
        ('5', 'docker buildx build --builder default', 'Setzt den Lambda Web Adapter auf ssc-base. Er übersetzt Lambda-Aufrufe in HTTP an den Port der App (PORT=8080)'),
        ('6', 'docker run, dann GET / (höchstens 60 s)', 'Startprobe: Jede Antwort unter 500 zählt. Die Plattform beurteilt nicht, ob die App fachlich stimmt'),
        ('7', 'docker push, docker inspect', 'Das Image geht nach ECR. Der Digest bezeichnet genau dieses Image, deployt wird nie per Tag'),
    ])
    y += 30

    p.box('B · Bausteine', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y = p.grid(y + 50, [('Baustein', 330), ('Wo', 500), ('Aufgabe', 890)], [
        ('Publish-Skript', 'mcp/publish.mjs, GET /api/releases/publish.mjs', 'Packt den Ordner (ohne .git, node_modules, .env und Schlüsseldateien), lädt hoch und reicht ein. Ein Befehl für den Agenten'),
        ('Upload und Prüfung', 'backend/mcpServer.mjs (ReleaseUploads), backend/releaseReviews.mjs', 'Presigned-Link, Größen- und Pfadregeln (mcp/releaseArchive.mjs), Speichern mit VersionId, Release und Auftrag in einer Transaktion'),
        ('Auftragsschlange', 'backend/releaseJobs.mjs, SQS FIFO + DLQ', 'Ein Projekt, eine Reihe. Der Abgleich je Minute holt verlorene Nachrichten nach'),
        ('Release-Worker', 'backend/releaseWorker.mjs, backend/worker.mjs', 'Ein Schritt je Nachricht: ensure_resources, start_build, await_build, publish_version, activate_alias'),
        ('Ressourcen je App', 'backend/appResources.mjs', 'App-Rolle, Build-Rolle (je mit Permissions Boundary), ECR-Repository, Log-Gruppe. Wiederholbar'),
        ('Build', 'backend/releaseBuilds.mjs, CodeBuild ssc-release-build', 'Startet den Build mit der Build-Rolle des Projekts, liest Status, Digest und bei Fehlern die Gründe'),
        ('Lambda-Veröffentlichung', 'backend/lambdaDeployments.mjs', 'Funktion ssc-app-<id> (512 MB, 30 s) aus dem Image per Digest, Version, Health-Aufruf, aktive Version'),
        ('Rechte', 'terraform/iam.tf.json, terraform/codebuild.tf.json', 'Boundaries für App- und Build-Rollen, Rechte des Workers, Build-Projekt (privilegiert wegen Docker, 10 Minuten, BUILD_GENERAL1_SMALL)'),
    ])
    y += 30

    y = panel(p, y, 'C · Das Problem beim ersten Lauf: MergeOp (und die Lösung)', [
        '· Fehler im CodeBuild-Log: "failed to solve: requested experimental feature mergeop has been disabled on the build server: only enabled with containerd image store backend".',
        '· Ursache: Das Frontend von Railpack nutzt MergeOp, eine Funktion von BuildKit zum Zusammenführen von Schichten. Der in Docker eingebaute BuildKit auf aws/codebuild/standard:7.0 hat sie abgeschaltet. Es lag nicht an der App: Download, Install und railpack prepare liefen durch. Jede App wäre gescheitert.',
        '· Lösung: Der Build startet einen eigenen BuildKit als Container (Treiber docker-container) und baut Railpack darauf. Die Version ist fest eingestellt (buildkitVersion).',
        '· Warum zwei Builder? Die Adapter-Schicht beginnt mit "FROM ssc-base". Dieses Image liegt im lokalen Speicher von Docker. Ein docker-container-Builder sieht ihn nicht, der Standard-Builder schon. Darum baut er den zweiten Schritt.',
    ], '#fef2f2', '#dc2626')

    y = panel(p, y, 'D · Wenn eine App nicht baut: der Grund kommt bis zum Agenten', [
        '· Der Worker fragt CodeBuild nach den Phasen. Die erste Phase, die nicht gelingt, und ihre Meldung stehen im Log (image build failed: phase, message).',
        '· Scheitert die Phase BUILD, liest der Worker die letzten 100 Zeilen des Build-Logs und behält nur Fehlerzeilen (zum Beispiel npm ERR! missing script: build). Höchstens 5 Zeilen und 500 Zeichen, ohne Zeilen des CodeBuild-Agenten und ohne Farbcodes.',
        '· Der Text landet in release_jobs.last_error und damit auf der Projektseite und beim Agenten ("Publishing failed: ..."). Der Agent veröffentlicht eine korrigierte Version.',
        '· Das Lesen darf nichts aufhalten: Ist das Log nicht lesbar, bleibt die Meldung der Phase. Dafür braucht der Worker logs:GetLogEvents auf /aws/codebuild/ssc-release-build (Anweisung ReadBuildLogs).',
        '· Der Text stammt aus der Ausgabe der App. Er wird nur als Text angezeigt und ist kurz gehalten.',
    ], '#ecfdf5', '#059669')

    y = panel(p, y, 'E · Den Ablauf im Log verfolgen', [
        '· Jeder wichtige Schritt schreibt eine Zeile mit api, outcome (ok, failed, waiting), ms, projectId und releaseId (traceStep in backend/logger.mjs): s3.PutObject, db.insertRelease, iam.ensureRole, ecr.ensureRepository, codebuild.StartBuild, lambda.CreateFunction, lambda.PublishVersion und weitere.',
        '· Der Worker schreibt je Schritt "release step started" und "release step finished" mit Ergebnis und Dauer. Abgelehnte Anfragen (zum Beispiel ein ungültiges ZIP) stehen als Warnung im Backend-Log.',
        '· Live ansehen: aws logs tail /aws/lambda/ssc-platform-backend --follow, aws logs tail /aws/lambda/ssc-release-worker --follow und aws logs tail /aws/codebuild/ssc-release-build --follow (jeweils mit --format short, Profil und Region).',
        '· Einen Release verfolgen: --filter-pattern \'{ $.releaseId = "<id>" }\' am Worker-Log.',
    ], '#eef2ff', '#6366f1')

    y = panel(p, y, 'F · Grenzen (ehrlich benannt)', [
        '· Es werden nur Apps gebaut, die Railpack erkennt. Die App muss in einem Prozess laufen, auf den Port aus PORT hören und unter "/" antworten. Kein dauerhafter Zustand im Prozess oder im Dateisystem, keine Hintergrundjobs, keine WebSockets.',
        '· Quelltext höchstens 5 MiB als ZIP, 20 MiB entpackt, 1000 Dateien. Der Build ist auf 10 Minuten begrenzt und läuft auf BUILD_GENERAL1_SMALL ohne Cache: Jeder Build beginnt bei null.',
        '· Das BuildKit-Image kommt von Docker Hub. Für anonyme Abrufe gibt es Limits. Die drei Versuche fangen kurze Ausfälle ab, ein Limit nicht. Ein Spiegel in ECR gibt es noch nicht.',
        '· Der Build läuft privilegiert (Docker) im Plattform-Konto. Die Build-Rolle je Projekt ist die Grenze zwischen Apps. Ein getrenntes Build-Konto fehlt (Seite 14).',
        '· Die App-Lambda hat 30 Sekunden und 512 MB. Im Browser kommen über das Gateway nur GET und HEAD an (Seite 16).',
        '· Getestet sind zwei Apps. Andere Frameworks erkennt Railpack laut Hersteller, hier aber nicht einzeln geprüft.',
    ], '#fffbeb', '#b45309')

    p.notes(y,
            'Das Diagramm zeigt, wie aus dem Ordner einer beliebigen App eine laufende Lambda wird.\n'
            'Der Agent lädt das ZIP hoch und reicht es ein. Der Worker legt Rollen und Repository an und startet CodeBuild. '
            'CodeBuild lässt Railpack die App erkennen, baut das Image mit einem eigenen BuildKit, setzt den Lambda Web Adapter '
            'darauf, prüft einmal GET / und schiebt das Image nach ECR. Der Worker veröffentlicht daraus eine Lambda-Version '
            'und aktiviert sie.\n'
            'Scheitert der Build, steht der Grund im Log und auf der Projektseite.',
            [('Railpack',
              'Ein Werkzeug, das aus dem Quellcode erkennt, wie die App gebaut und gestartet wird, und daraus einen Bauplan für '
              'Container-Images macht. Es ersetzt ein selbst geschriebenes Dockerfile.',
              'backend/releaseImage.mjs (railpackVersion)'),
             ('BuildKit und Builder',
              'BuildKit ist der Motor, der ein Image baut. Docker kann mehrere Builder haben. Der eingebaute kann weniger '
              'als ein eigener BuildKit-Container.',
              'backend/releaseImage.mjs (buildkitVersion, railpackBuilder)'),
             ('MergeOp',
              'Eine BuildKit-Funktion, die Schichten zusammenführt. Railpack braucht sie, der eingebaute Builder auf CodeBuild hat sie aus.',
              'Teil C dieser Seite'),
             ('Lambda Web Adapter',
              'Eine Erweiterung, die Lambda-Aufrufe in normale HTTP-Anfragen an die App umsetzt. So braucht die App keinen Lambda-Code.',
              'backend/releaseImage.mjs (lambdaLayer)'),
             ('Digest statt Tag',
              'Ein Tag lässt sich auf ein anderes Image umhängen, ein Digest nicht. Deshalb wird per Digest deployt.',
              'backend/releaseBuilds.mjs (digestPattern), backend/lambdaDeployments.mjs'),
             ('Schritt je Nachricht (Outbox)',
              'Jeder Worker-Schritt endet nach einer Aufgabe. Der Zustand liegt in der Datenbank, die Nachricht ist nur das Wecksignal.',
              'backend/releaseWorker.mjs, backend/releaseJobs.mjs')],
            ['Warum scheiterte der erste Build, obwohl die App in Ordnung war?',
             'Warum läuft der zweite Docker-Build auf dem Standard-Builder und nicht auf dem eigenen BuildKit?',
             'Woher weiß der Agent, warum sein Build scheiterte, und welches AWS-Recht braucht der Worker dafür?',
             'Was passiert, wenn das BuildKit-Image von Docker Hub nicht geladen werden kann?',
             'Warum wird per Digest statt per Tag deployt?'])
    return p
