# -*- coding: utf-8 -*-
"""Seite 02 · Netz und Egress ohne NAT, dazu die Einheit-der-Herkunft für den Login."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT

CELL = ('rounded=0;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=#94a3b8;fontSize=14;'
        'align=left;verticalAlign=middle;spacing=8;')


def build():
    p = Page('p02', '02 · Network & egress without NAT', 1800)
    p.heading('02 · Network & egress without NAT', 40, 20, 1720, 27)
    p.box('IST · Am 15.11.2026 mit "aws lambda get-function-configuration" bestätigt: Die '
          'Lambda hängt in den drei Dual-Stack-Subnets, IPv6 ist an. Der Terraform-State '
          'zeigt noch den alten Zustand und stimmt nicht mehr.',
          40, 70, 1720, 55, TEXT + 'fontSize=15;fontColor=#475569;')

    # --- A · Bild
    p.box('A · Wie die Lambda nach draußen kommt', 40, 140, 1720, 40,
          TEXT + 'fontSize=22;fontStyle=1;')
    p.band('VPC vpc-0e99… · IPv4 172.31.0.0/16 · IPv6 2a05:d014:143e:b100::/56',
           40, 190, 1010, 450, '#f8fafc', '#232f3e')
    lam = p.service('Lambda ssc-platform-backend\nIpv6AllowedForDualStack = true', 'lambda',
                    170, 250, '#ED7100', 310, 60)
    rds = p.service('RDS PostgreSQL\nRoute "local"', 'rds', 170, 460, '#3B48CC', 200, 50)
    routes = p.box('Route Table rtb-073e…\n\n::/0  →  Egress-Only Gateway\nS3-Präfix  →  Gateway-Endpunkt\n'
                   'kein 0.0.0.0/0, also kein IPv4-Ausgang', 470, 235, 330, 150,
                   'rounded=1;whiteSpace=wrap;html=0;fillColor=#ffffff;strokeColor=#475569;fontSize=14;'
                   'align=left;verticalAlign=top;spacing=10;')
    for i, (zone, v4, v6) in enumerate([('1a', '172.31.101.0/24', '…b100::/64'),
                                        ('1b', '172.31.102.0/24', '…b101::/64'),
                                        ('1c', '172.31.103.0/24', '…b102::/64')]):
        p.box('Subnet eu-central-%s\n%s\n%s' % (zone, v4, v6), 450 + i * 195, 440, 180, 90,
              'rounded=1;whiteSpace=wrap;html=0;fillColor=#e0f2fe;strokeColor=#0284c7;fontSize=14;')
    p.box('Die Lambda nutzt alle drei Subnets gleichzeitig (eine je Zone).', 450, 545, 580, 40,
          TEXT + 'fontSize=14;fontColor=#475569;')
    eigw = p.box('Egress-Only Internet Gateway\neigw-055f…\nnur ausgehend, nur IPv6', 1110, 230, 250, 90,
                 'rounded=1;whiteSpace=wrap;html=0;fillColor=#eef2ff;strokeColor=#818cf8;fontSize=14;')
    vpce = p.box('S3 Gateway-Endpunkt\nvpce-0938…\nkostenlos, ohne Internet', 1110, 350, 250, 90,
                 'rounded=1;whiteSpace=wrap;html=0;fillColor=#eef2ff;strokeColor=#818cf8;fontSize=14;')
    blocked = p.box('Nur-IPv4-Ziel\nz. B. api.stripe.com\nnicht erreichbar', 1110, 470, 250, 90,
                    'rounded=1;whiteSpace=wrap;html=0;fillColor=#fef2f2;strokeColor=#dc2626;'
                    'dashed=1;fontSize=14;')
    cognito = p.service('Cognito', 'cognito', 1480, 190, '#DD344C', 120, 30)
    ses = p.service('SES · Dual-Stack-Endpunkt', 'simple_email_service', 1640, 300, '#DD344C', 190, 50)
    s3 = p.service('S3 ssc-s3-prod', 's3', 1480, 420, '#7AA116', 190, 30)
    p.edge(lam, routes, 'jeder Aufruf nach draußen')
    p.edge(lam, rds, 'TCP 5432 · nur in der VPC')
    p.edge(routes, eigw, '::/0', 'exitX=1;exitY=0.3;entryX=0;entryY=0.5;')
    p.edge(routes, vpce, 'S3-Präfix', 'exitX=1;exitY=0.6;entryX=0;entryY=0.5;')
    p.edge(routes, blocked, 'keine Route', 'dashed=1;strokeColor=#dc2626;exitX=1;exitY=0.9;entryX=0;entryY=0.5;')
    p.edge(eigw, cognito, 'IPv6')
    p.edge(eigw, ses, 'IPv6')
    p.edge(vpce, s3)

    # --- B · Matrix
    y = 650
    p.box('B · Wohin darf die Lambda? (und wie)', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    cols = [('Ziel', 330), ('Weg', 640), ('Geht?', 140), ('Wo im Code / Konfiguration', 610)]
    x = 40
    for title, width in cols:
        p.box(title, x, y, width, 34,
              'rounded=0;fillColor=#1e293b;strokeColor=#1e293b;fontColor=#ffffff;fontSize=14;'
              'fontStyle=1;align=left;spacing=8;')
        x += width
    rows = [
        ('Cognito', 'IPv6 über das Egress-Only Gateway. Der Name hat IPv6-Adressen.', 'ja',
         'backend/cognito.mjs · Sicherheitsgruppe: TCP 443 nach ::/0'),
        ('SES', 'IPv6 über email.<region>.api.aws', 'ja',
         'backend/waitlist.mjs:35 (useDualstackEndpoint: true)'),
        ('S3 ssc-s3-prod', 'Gateway-Endpunkt in der Route Table', 'ja',
         'terraform/network.tf.json (aws_vpc_endpoint.s3)'),
        ('RDS', 'Route "local" innerhalb der VPC', 'ja', 'DATABASE_URL, sslmode=verify-full'),
        ('CodeBuild, Lambda, SQS, IAM, STS, Logs', 'Dual-Stack-Name *.api.aws hat IPv6-Adressen (mit dig gemessen, 17.11.2026)', 'ja',
         'backend/awsClient.mjs (useDualstackEndpoint je Client). Egress-Probe aus der VPC am 20.11.2026 bestanden'),
        ('ECR', 'ecr.<region>.api.aws hat IPv6, api.ecr.<region>.api.aws hat keine AAAA, das SDK erreicht ECR aus der VPC trotzdem', 'ja',
         'Egress-Probe 20.11.2026 bestanden. Eine Ausweichlösung ohne VPC ist nicht nötig'),
        ('Stripe und andere IPv4-Ziele', 'kein IPv4-Weg', 'nein',
         'Notausgang: zweite Lambda ohne VPC, noch nicht gebaut'),
    ]
    y += 34
    for target, way, ok, where in rows:
        fill = {'ja': '#ecfdf5', 'nein': '#fef2f2'}.get(ok, '#fffbeb')
        x = 40
        for (title, width), text in zip(cols, (target, way, ok, where)):
            p.box(text, x, y, width, 56, CELL % (fill if title == 'Geht?' else '#ffffff'))
            x += width
        y += 56

    # --- C · Login
    y += 40
    p.box('C · Warum der Login nur unter einer Adresse funktioniert', 40, y, 1720, 40,
          TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    text_c = ('Das Sitzungs-Cookie heißt in Produktion __Host-ssc.sid. Der Präfix __Host- erlaubt '
              'es nur für genau eine Adresse. Es ist HttpOnly und SameSite=Lax.\n'
              'Würde die Webseite auf einer anderen Adresse liegen als die API, schickt der '
              'Browser das Cookie bei einem fetch() nicht mit. Jeder Schreibzugriff scheitert.\n'
              'Darum steht der Cloudflare Worker davor: Browser, Webseite und API haben dieselbe '
              'Adresse. CORS wird nie gebraucht. Das API Gateway erlaubt nur https://localhost:5173.')
    p.box(text_c, 40, y, 1720, 125,
          'rounded=1;whiteSpace=wrap;html=0;fillColor=#f8fafc;strokeColor=#94a3b8;fontSize=15;'
          'align=left;verticalAlign=top;spacing=12;')
    y += 150

    # --- D · Prüfen und zurück
    p.box('D · Prüfen und zurückgehen', 40, y, 1720, 40, TEXT + 'fontSize=22;fontStyle=1;')
    y += 50
    p.box('scripts/egress-probe.sh startet eine kurze Test-Lambda im selben Netz. Geprüft werden '
          'Cognito JWKS, Cognito SDK, SES, S3 und der RDS-Port. Neu für den Release-Worker: CodeBuild, '
          'ECR, Lambda, IAM, SQS und STS. Alle müssen klappen. Die letzte Prüfung muss scheitern: '
          'api.stripe.com. Gelingt sie, gibt es noch einen IPv4-Weg. Die erweiterte Probe ist geschrieben, '
          'am 20.11.2026 gelaufen: alle zwölf Prüfungen bestanden, auch ECR. Die Stripe-Gegenprobe scheitert wie vorgesehen.\n'
          'scripts/set-lambda-network.sh stellt die Lambda auf andere Subnets um und prüft das '
          'Ergebnis. Der Rückweg mit --ipv4 setzt ein bestehendes NAT Gateway voraus. Das gibt es '
          'nicht mehr. Zurück geht es nur über den Terraform-Stand 3f77b65 und ein neues NAT.',
          40, y, 1720, 155,
          'rounded=1;whiteSpace=wrap;html=0;fillColor=#fff7ed;strokeColor=#ed7100;fontSize=15;'
          'align=left;verticalAlign=top;spacing=12;')
    y += 190

    p.notes(y,
            'Eine Lambda in einer VPC (einem privaten Netz) kommt nicht von selbst ins Internet.\n'
            'Früher löste das ein NAT Gateway. Es kostete rund 42 Dollar im Monat, auch ohne '
            'einen Nutzer. Es ist gelöscht.\n'
            'Jetzt geht die Lambda über IPv6 hinaus. Ein Egress-Only Internet Gateway lässt nur '
            'ausgehende Verbindungen zu. S3 ist über einen Gateway-Endpunkt erreichbar, ohne '
            'Umweg über das Internet. RDS liegt im selben Netz.\n'
            'Es gibt keinen IPv4-Ausgang mehr. Jedes neue Ziel braucht darum eine IPv6-Adresse.\n'
            'Unten steht, warum der Login nur klappt, wenn Webseite und API dieselbe Adresse haben.',
            [('IPv4 und IPv6',
              'Ohne IPv4-Ausgang scheitert jedes Ziel, das nur eine IPv4-Adresse hat. Prüfe '
              'vorher: dig +short AAAA <host>.',
              'terraform/README.md, Abschnitt "Was das bedeutet"'),
             ('NAT Gateway gegen Egress-Only Gateway',
              'NAT übersetzt IPv4-Adressen und kostet Grundgebühr. Das Egress-Only Gateway lässt '
              'nur IPv6 hinaus und ist gratis.',
              'terraform/network.tf.json'),
             ('Route Table',
              'Sie sagt: Verkehr mit diesem Ziel geht diesen Weg. Hier gibt es genau eine '
              'Internet-Route.',
              'terraform/network.tf.json (aws_route.lambda_ipv6_egress)'),
             ('Gateway-Endpunkt',
              'Ein privater Weg zu S3 innerhalb von AWS. Er steht in der Route Table.',
              'terraform/network.tf.json (aws_vpc_endpoint.s3)'),
             ('SDK-Endpunkte mit Dualstack',
              'Manche AWS-Namen haben kein IPv6. Darum wird useDualstackEndpoint einzeln am '
              'Client gesetzt, nie global.',
              'backend/waitlist.mjs:35; terraform/README.md'),
             ('Cookie-Präfix __Host- und SameSite',
              'Sie erklären, warum Webseite und API dieselbe Adresse brauchen.',
              'backend/app.mjs (Cookie-Einstellungen); workers/entry.js')],
            ['Die Lambda soll morgen die Stripe-API aufrufen. Warum scheitert das, und welche '
             'Lösung sieht das Repo vor?',
             'Warum setzt man AWS_USE_DUALSTACK_ENDPOINT nicht für die ganze Lambda, sondern nur '
             'am SES-Client?',
             'Warum läuft der Weg zu S3 nicht über das Egress-Only Gateway?',
             'Wie beweist du, dass es keinen IPv4-Ausgang mehr gibt?',
             'Warum steht der Terraform-State nicht mehr im Einklang mit der echten Lambda, und '
             'wie findest du den wahren Zustand heraus?'])
    return p
