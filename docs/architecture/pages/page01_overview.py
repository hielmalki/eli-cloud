# -*- coding: utf-8 -*-
"""Seite 01 · Gesamtbild: was heute wirklich läuft."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

DASHED = ('rounded=1;whiteSpace=wrap;html=0;fillColor=#ffffff;strokeColor=#64748b;dashed=1;'
          'fontSize=15;align=left;verticalAlign=top;spacing=10;')


def build():
    p = Page('p01', '01 · System overview — what runs today', 1800)
    p.heading('01 · System overview — what runs today', 40, 20, 1720, 27)
    p.box('IST-Stand 22.11.2026 · Durchgezogen = läuft in Produktion. Gestrichelt = nur auf dem Entwicklungsrechner. Die '
          'Plattform läuft auf eli-cloud.com, veröffentlichte Apps unter <projekt-id>.eli-cloud.app (Seite 16).',
          40, 70, 1720, 55, TEXT + 'fontSize=15;fontColor=#475569;')

    # --- Menschen und Agenten
    browser = p.box('Browser\nBesucher, Owner, Member', 50, 230, 210, 80)
    agent = p.box('KI-Agent\nz. B. Codex oder Claude Code', 50, 400, 210, 80)

    # --- Cloudflare
    p.band('CLOUDFLARE · eli-cloud.com + eli-cloud.app', 300, 170, 370, 380, '#fff7ed', '#f48120')
    worker = p.box('Worker "small-software-cloud"\n\n· liefert die React-App aus dist/\n'
                   '· /api/* geht weiter an AWS\n· mcp.eli-cloud.com wird\n  zu /api/mcp umgelenkt\n'
                   '· <id>.eli-cloud.app geht an das\n  App-Gateway (Seite 16)\n· eli-cloud.app leitet auf .com um',
                   320, 230, 330, 200, 'rounded=1;whiteSpace=wrap;html=0;fillColor=#ffffff;'
                   'strokeColor=#f48120;fontSize=15;align=left;verticalAlign=top;spacing=12;')
    p.box('Der Worker wird von Hand veröffentlicht (wrangler). Es gibt dafür kein npm-Skript.',
          320, 450, 330, 80, TEXT + 'fontSize=14;fontColor=#9a3412;')

    # --- AWS Produktion
    p.band('AWS · eu-central-1 (Frankfurt)', 710, 170, 1050, 520, '#f8fafc', '#232f3e')
    apigw = p.service('API Gateway HTTP API\nANY /api/{proxy+}', 'api_gateway', 800, 320, '#8C4FFF', 210)
    lam = p.service('Lambda ssc-platform-backend\nExpress + MCP + App-Gateway · Node 24 · in der VPC', 'lambda',
                    1090, 320, '#ED7100', 330, 60, above=True)
    rds = p.service('RDS PostgreSQL\nprivat, TLS verify-full\nPlattformdaten + Sitzungen',
                    'rds', 1380, 320, '#3B48CC', 250, 85)
    cognito = p.service('Cognito\nLogin mit SRP + MFA', 'cognito', 900, 530, '#DD344C', 200, 50)
    ses = p.service('SES\nWartelisten-Mails', 'simple_email_service', 1190, 530, '#DD344C', 200, 50)
    s3 = p.service('S3 ssc-s3-prod\nhochgeladene Release-ZIPs', 's3', 1480, 530, '#7AA116', 240, 50)
    p.edge(apigw, lam, 'AWS_PROXY')
    p.edge(lam, rds, 'TCP 5432')
    p.edge(lam, cognito, 'IPv6', 'exitX=0.5;exitY=1;entryX=0.5;entryY=0;')
    p.edge(lam, ses, 'IPv6', 'exitX=0.5;exitY=1;entryX=0.5;entryY=0;')
    p.edge(lam, s3, 'Gateway-Endpunkt', 'exitX=0.5;exitY=1;entryX=0.5;entryY=0;')

    p.edge(browser, worker, 'HTTPS')
    p.edge(agent, worker, 'HTTPS · mcp.eli-cloud.com',
           'exitX=1;exitY=0.5;entryX=0;entryY=0.8;')
    p.edge(worker, apigw, '/api/*', 'exitX=1;exitY=0.5;entryX=0;entryY=0.5;')

    # --- nur lokal
    p.band('LOKAL · npm run dev (dein Rechner)', 40, 730, 640, 330, '#f1f5f9', '#475569')
    p.box('Vite :5173\nleitet /api weiter', 60, 790, 170, 80)
    p.box('App-Gateway :5180\n"Open app" für ein Projekt', 250, 790, 190, 100, DASHED)
    express = p.box('Express-Backend :3001\nSessions in SQLite\nRelease-Worker alle 5 s,\nderselbe Code wie in AWS',
                    460, 790, 200, 100, DASHED)
    p.box('PostgreSQL 16\nlocalhost:5432', 60, 920, 220, 70)
    p.box('.data/sessions.sqlite\nnur lokale Sitzungen', 300, 920, 240, 70)

    p.band('AWS · Release-Pipeline: läuft in Produktion (test4 am 20.11.2026 veröffentlicht)', 710, 730, 1050, 330,
           '#fff7ed', '#ed7100')
    queue = p.service('SQS FIFO\nssc-release-jobs · DLQ', 'sqs', 760, 800, '#E7157B', 190)
    wk = p.service('Worker-Lambda\nssc-release-worker', 'lambda', 965, 800, '#ED7100', 190)
    cb = p.service('CodeBuild\nBuild-Rolle je Projekt', 'codebuild', 1170, 800, '#ED7100', 190)
    ecr = p.service('ECR je App\nImage + Digest', 'ecr', 1375, 800, '#ED7100', 190)
    app = p.service('App-Lambda je Projekt\nvom App-Gateway aufgerufen', 'lambda', 1580, 800, '#ED7100', 190)
    p.edge(queue, wk)
    p.edge(wk, cb)
    p.edge(cb, ecr)
    p.edge(ecr, app)
    p.box('Die Pipeline ist in Produktion eingeschaltet (Seite 05). Die App-Lambda ist privat, ohne Function-URL: Im Browser '
          'erreichbar ist sie nur über das App-Gateway in der Plattform-Lambda. Seit 26.11.2026 (Seite 22) liefert das Gateway '
          'statische Apps direkt aus S3, und Node-Apps ohne Build gehen ohne CodeBuild und ECR als ZIP zur App-Lambda.',
          750, 965, 980, 85, TEXT + 'fontSize=14;fontColor=#9a3412;')

    p.notes(1100,
            'Das Bild zeigt, was heute wirklich läuft.\n'
            'Ein Besucher öffnet eli-cloud.com. Zuerst antwortet ein Cloudflare Worker '
            '(ein kleines Programm am Rand des Internets).\n'
            'Der Worker liefert die Webseite aus. Alle Aufrufe mit /api schickt er nach AWS.\n'
            'In AWS nimmt das API Gateway die Anfrage an und startet die Lambda '
            'ssc-platform-backend.\n'
            'Die Lambda spricht mit der Datenbank, mit Cognito für den Login, mit SES für Mails '
            'und mit S3 für hochgeladene ZIP-Dateien.\n'
            'KI-Agenten rufen mcp.eli-cloud.com auf. Der Worker lenkt das auf /api/mcp um.\n'
            'Veröffentlichte Apps öffnet ein Member unter <projekt-id>.eli-cloud.app. Dort prüft das App-Gateway '
            'in der Plattform-Lambda die Freigabe und ruft die private App-Lambda auf (Seite 16).\n'
            'Gestrichelte Teile laufen nur auf deinem Rechner.',
            [('Der Weg einer Anfrage',
              'Bei jedem Fehler musst du sagen können, an welcher Station er entsteht.',
              'workers/entry.js, terraform/api_gateway.tf.json, backend/lambda.mjs'),
             ('Serverless',
              'Eine Lambda ist kein Server, den du betreibst. Sie startet pro Anfrage und hat '
              'keinen Speicher, der bleibt.',
              'backend/lambda.mjs (Adapter serverless-express)'),
             ('Drei Einstiegspunkte, ein Code',
              'Lokal startet backend/index.mjs, in AWS backend/lambda.mjs und der Release-Worker '
              'backend/worker.mjs. Lokal ruft index.mjs denselben Worker-Code wie AWS.',
              'backend/index.mjs, backend/lambda.mjs, backend/worker.mjs'),
             ('Was Terraform verwaltet und was nicht',
              'API Gateway, Netz und (geschrieben, nicht angewendet) Queue, Worker und Boundaries '
              'kommen aus Terraform. Plattform-Lambda, RDS und Cognito wurden von Hand angelegt.',
              'terraform/README.md (Absatz unter der Tabelle)'),
             ('Umgebungsvariablen als Schalter',
              'Ob Upload, Mails oder Build aktiv sind, entscheiden gesetzte Variablen.',
              '.env.example; README.md (Abschnitte Early-access signup und Lambda)')],
            ['Ein Besucher ruft https://eli-cloud.com/api/me auf. Nenne jede Station bis zur '
             'Datenbank und zurück.',
             'Welche Teile der gestrichelten Zone laufen nur lokal, und wodurch ersetzt Produktion sie?',
             'Warum lenkt der Worker den Host mcp.eli-cloud.com auf /api/mcp um, statt dass '
             'der Agent direkt das API Gateway aufruft?',
             'Welche Ressourcen kommen aus Terraform, welche nicht? Was folgt daraus, wenn du '
             'die Lambda-Einstellungen ändern willst?'])
    return p
