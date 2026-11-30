# -*- coding: utf-8 -*-
"""Seite 15 · Preisstrategie, Deckungsbeitrag und Marge (Inhalt der früheren Seite 19)."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT, BOX

# ---------------------------------------------------------------- Modell
FIX_HEUTE = {
    'NAT Gateway': 0.052 * 730,
    'RDS db.t4g.micro': 0.020 * 730,
    'öffentliche IPv4': 0.005 * 730,
    'CloudWatch Grundlast': 3.00,
    'RDS Speicher 20 GB gp3': 20 * 0.1326,
    'Secrets Manager (3)': 1.20,
    'Domain umgelegt': 1.00,
    'Route 53 Zone': 0.50,
    'S3 Grundlast': 0.50,
}
FIX_OPT = dict(FIX_HEUTE)
FIX_OPT.pop('NAT Gateway')
FIX_OPT.pop('öffentliche IPv4')
A_FIX = sum(FIX_HEUTE.values())
B_FIX = sum(FIX_OPT.values())

PLANS = [
    ('Free', 0.00, 0.09),
    ('Starter', 9.00, 1.40),
    ('Pro', 29.00, 4.60),
    ('Team', 99.00, 13.50),
]
fee = lambda price: 0.0 if price == 0 else 0.02 * price + 0.30
USERS = [10, 50, 100, 250, 500, 1000, 5000, 10000]


def fixed(n):
    if n <= 500:
        return round(B_FIX)
    if n <= 2000:
        return 40
    return 150


def money(value, decimals=0):
    sign = '-' if value < 0 else ''
    body = ('%0.*f' % (decimals, abs(value)))
    whole, _, frac = body.partition('.')
    grouped = '{:,}'.format(int(whole)).replace(',', '.')
    return sign + '$' + grouped + (',' + frac if frac else '')



def build():
    p = Page('p15', '15 · Preisstrategie, Deckungsbeitrag und Marge')
    p.heading('15 · Preisstrategie, Deckungsbeitrag und Marge', 40, 20, 1720, 27)
    p.box('VORSCHLAG · Alle Beträge in USD je Monat, netto. Planwerte für Frankfurt auf Basis der '
          'Listenpreise, keine AWS-Rechnung geprüft. Personal, Support und Steuern sind nicht '
          'enthalten: was hier Gewinn heißt, ist der Beitrag nach Infrastruktur und Zahlungsgebühren.',
          40, 70, 1720, 55, TEXT + 'fontSize=15;fontColor=#475569;')

    NOTE = ('rounded=1;whiteSpace=wrap;html=0;fillColor=#ffffff;strokeColor=%s;fontSize=15;'
            'align=left;verticalAlign=top;spacing=12;')

    # ---------------------------------------------------------------- Band 1 · Fixkosten
    p.band('1 · FIXKOSTEN IM LEERLAUF · was die Plattform kostet, wenn kein einziger Nutzer da ist',
           40, 150, 1720, 320, '#eef2ff', '#818cf8')


    def cost_list(items):
        return '\n'.join('%-26s %7s' % (k, money(v, 2)) for k, v in
                         sorted(items.items(), key=lambda kv: -kv[1]))


    p.box('A · Stand heute (vor dem NAT-Rückbau)\n\n' + cost_list(FIX_HEUTE) +
          '\n\nSumme ' + money(A_FIX, 2) + ' je Monat',
          70, 215, 530, 235, NOTE % '#dc2626')
    p.box('B · ohne NAT, IPv6-Ausgang (Plan)\n\n' + cost_list(FIX_OPT) +
          '\n\nSumme ' + money(B_FIX, 2) + ' je Monat',
          640, 215, 530, 235, NOTE % '#10b981')
    p.box('C · ganz ohne eigene VPC (später)\n\n'
          'Lambda ausserhalb der VPC, Plattformdaten in\nDynamoDB: NAT und IPv4 entfallen ganz.\n\n'
          'Rest (Logs, Secrets, Domain, S3)   $6,20\n\n'
          'Summe rund $6 je Monat.\n\n'
          'Ersparnis gegenüber B: rund $17. Der Umbau\n'
          'von PostgreSQL auf DynamoDB kostet aber\n'
          'rund $3.000 — Amortisation über 170 Monate.\n'
          'Deshalb nicht jetzt.',
          1210, 215, 530, 235, NOTE % '#64748b')
    p.box('Der eine Hebel, der sich sofort lohnt: ganz ohne NAT arbeiten. Die Plattform-Lambda geht ausgehend über IPv6 '
          '(Egress-Only Gateway, kostenlos), S3 über einen Gateway-Endpunkt. Das spart ' + money(A_FIX - B_FIX, 2) + ' je Monat '
          'und kostet einen Tag Umbau. Wegfallen NAT Gateway (' + money(FIX_HEUTE['NAT Gateway'], 2) + ') und seine öffentliche IPv4 ('
          + money(FIX_HEUTE['öffentliche IPv4'], 2) + '). Die Fixkosten sind gemeinsame Kosten: sie ändern sich '
          'nicht mit der Zahl der Nutzer, sondern nur in Stufen (größere Datenbank, Mehrfach-Verfügbarkeit).',
          40, 485, 1720, 70, TEXT + 'fontSize=15;fontColor=#3730a3;')

    # ---------------------------------------------------------------- Band 2 · Stückkosten
    p.band('2 · WAS EIN EINZELNES PROJEKT KOSTET · die variablen Kosten', 40, 560, 1720, 245,
           '#fff7ed', '#ed7100')
    p.box('Aktives Projekt · $0,90 je Monat\n\n'
          'CodeBuild 20 Builds x 3 min      $0,30\n'
          'App-Lambda 100.000 Requests      $0,19\n'
          'Gateway und Plattformanteil      $0,20\n'
          'ECR 1 GB Image                   $0,10\n'
          'CloudWatch Logs                  $0,08\n'
          'S3 und Transfer                  $0,03',
          70, 625, 530, 165, NOTE % '#ed7100')
    p.box('Ruhendes Projekt · $0,08 je Monat\n\n'
          'Es rechnet nichts, es liegt nur etwas herum:\n'
          'ECR-Image $0,06, Logreste $0,01, ZIP $0,01.\n\n'
          'Mit der Schlafregel fällt auch das weg: nach\n'
          '30 Tagen ohne Zugriff löschen wir das Image\n'
          'und behalten nur das ZIP. Dann $0,01.',
          640, 625, 530, 165, NOTE % '#ed7100')
    p.box('Free-Nutzer · $0,09 je Monat\n\n'
          'Eine App mit harter Obergrenze: 5 Builds und\n'
          '10.000 Requests. Aktiv kostet sie uns $0,20,\n'
          'ruhend $0,01. Bei angenommenen 40 Prozent\n'
          'aktiven Free-Nutzern im Monat sind das $0,09.\n'
          '1.000 Free-Nutzer kosten also rund $90.',
          1210, 625, 530, 165, NOTE % '#ed7100')

    # ---------------------------------------------------------------- Band 3 · Pläne
    p.band('3 · PLÄNE · wir geben zuerst: Free ist kein Testzeitraum, sondern ein dauerhafter Plan '
           'mit fester Obergrenze', 40, 825, 1720, 335, '#f0fdf4', '#7aa116')
    PLAN_CARDS = [
        ('Free · $0', '#7aa116',
         '1 App · 1 GB Image\n5 Builds je Monat\n10.000 Requests\n3 eingeladene Gäste\n'
         'Key-Value 100 MB\nLogs 3 Tage\n\nSchläft nach 14 Tagen ohne\nZugriff, Image weg nach 30.\n'
         'Das ZIP bleibt, ein Klick\nbaut die App neu.\n\nKostet uns $0,09'),
        ('Starter · $9', '#0ea5e9',
         '3 Apps\n50 Builds je Monat\n250.000 Requests\n25 Gäste\neigene Subdomain\n'
         'Key-Value 1 GB\nLogs 14 Tage\n\n\n\n\nKostet uns $1,40\nDeckungsbeitrag $7,12 · 79 %'),
        ('Pro · $29', '#6366f1',
         '10 Apps\n200 Builds je Monat\n1 Mio Requests\nGäste unbegrenzt\nRollback-Verlauf\n'
         'Key-Value 10 GB\nSQL zubuchbar\nLogs 30 Tage\n\n\nKostet uns $4,60\n'
         'Deckungsbeitrag $23,52 · 81 %'),
        ('Team · $99', '#a855f7',
         '25 Apps · 5 Sitze\n1.000 Builds je Monat\n5 Mio Requests\ngemeinsame Projekte\n'
         'Antwort in 1 Werktag\nLogs 90 Tage\nSSO später\n\n\n\nKostet uns $13,50\n'
         'Deckungsbeitrag $83,22 · 84 %'),
        ('Zubuchbar', '#64748b',
         '+100.000 Requests $1,50\n   (kostet uns $0,31)\n+1 Build-Minute $0,02\n   (kostet uns $0,005)\n'
         '+1 GB Speicher $0,30\n   (kostet uns $0,10)\n\nSQL-Schema auf der\nPlattform-Datenbank $9\n\n'
         'Eigene SQL-Datenbank ab\n$79, darüber nach\nVerbrauch. Keine Flatrate.'),
    ]
    for i, (title, colour, body) in enumerate(PLAN_CARDS):
        x = 70 + i * 340
        p.box(title, x, 885, 325, 36,
              'rounded=0;whiteSpace=wrap;html=0;fillColor=%s;strokeColor=%s;fontColor=#ffffff;'
              'fontSize=17;fontStyle=1;' % (colour, colour))
        p.box(body, x, 921, 325, 220,
              'rounded=0;whiteSpace=wrap;html=0;fillColor=#ffffff;strokeColor=%s;fontSize=14;'
              'align=left;verticalAlign=top;spacing=10;' % colour)

    # ---------------------------------------------------------------- Tabellen
    y = 1205
    y = p.paragraph(
        'Wie viel bleibt je zahlendem Kunden?',
        'Der Deckungsbeitrag ist der Preis abzüglich der AWS-Kosten dieses Kunden und der '
        'Zahlungsgebühr (angenommen 2,0 Prozent plus $0,30 je Abbuchung). Auffällig: bei $9 frisst '
        'die Zahlungsgebühr allein 5,3 Prozent des Preises — ein guter Grund, Jahreszahlung mit '
        'zwei Freimonaten anzubieten.', 40, y, 1720)

    y = p.table(40, y, 296, 284,
                ['Preis', 'AWS-Kosten', 'Zahlungsgebühr', 'Deckungsbeitrag', 'Marge'],
                [('normal' if name != 'Free' else 'sum', name,
                  [money(price, 2), money(var, 2), money(fee(price), 2),
                   money(price - var - fee(price), 2),
                   ('%.0f %%' % ((price - var - fee(price)) / price * 100)) if price else '—'])
                 for name, price, var in PLANS],
                row_h=32, font=15) + 40

    y = p.paragraph(
        'Schwankt die Marge von Kunde zu Kunde? Ja, und zwar stark.',
        'Derselbe Pro-Plan für $29 kann uns zwischen $0,25 und $70 kosten. Nach oben ist die '
        'Spanne nur durch die Quote begrenzt — ohne harte Obergrenze kippt ein einziger Kunde mit '
        'einer viralen App die Marge des gesamten Plans. Quote und Zusatzpreise sind deshalb keine '
        'Komfortfunktion, sondern tragen das Geschäftsmodell.', 40, y, 1720)

    y = p.table(40, y, 700, 340, ['AWS-Kosten', 'Deckungsbeitrag', 'Marge'],
                [('normal', 'ruhend · 1 App, kein Traffic', ['$0,25', '$27,87', '96 %']),
                 ('normal', 'typisch · 4 aktive Apps', ['$4,60', '$23,52', '81 %']),
                 ('normal', 'am Quotenlimit · 10 Apps, 1 Mio Requests, 200 Builds',
                  ['$8,02', '$20,10', '69 %']),
                 ('profit', 'über dem Limit ohne Sperre · 20 Mio Requests',
                  ['$70,00', '-$41,88', '-144 %'])],
                row_h=32, font=15) + 40

    y = p.paragraph(
        'Kosten, Umsatz und Gewinn je Plan und Nutzerzahl',
        'Jeder Block rechnet so, als gäbe es nur diese eine Nutzergruppe. Die Fixkosten stecken '
        'deshalb in jedem Block einmal drin — man darf die Blöcke nicht addieren. Die Fixkosten '
        'steigen in Stufen (Planwerte): ' + money(B_FIX) + ' bis 500 Nutzer, $40 bis 2.000 Nutzer (größere '
        'Datenbank), $150 darüber (Mehrfach-Verfügbarkeit der Datenbank, mehr Monitoring).',
        40, y, 1720)

    rows = []
    for name, price, var in PLANS:
        rows.append(('group', '%s · %s je Monat' % (name, money(price, 2)), [''] * len(USERS)))
        series = {'Umsatz': [], 'Variable AWS-Kosten': [], 'Zahlungsgebühren': [],
                  'Fixkosten (einmal)': [], 'Kosten gesamt': [], 'Gewinn': []}
        for n in USERS:
            revenue = n * price
            variable = n * var
            fees = n * fee(price)
            fx = fixed(n)
            series['Umsatz'].append(revenue)
            series['Variable AWS-Kosten'].append(variable)
            series['Zahlungsgebühren'].append(fees)
            series['Fixkosten (einmal)'].append(fx)
            series['Kosten gesamt'].append(variable + fees + fx)
            series['Gewinn'].append(revenue - variable - fees - fx)
        for key in ['Umsatz', 'Variable AWS-Kosten', 'Zahlungsgebühren', 'Fixkosten (einmal)']:
            rows.append(('normal', key, [money(v) for v in series[key]]))
        rows.append(('sum', 'Kosten gesamt', [money(v) for v in series['Kosten gesamt']]))
        rows.append(('profit', 'Gewinn', [money(v) for v in series['Gewinn']]))

    y = p.table(40, y, 296, 178, ['%s Nutzer' % '{:,}'.format(n).replace(',', '.') for n in USERS],
                rows) + 40

    MIXES = [
        ('Konservativ · 5 % zahlen (95 % Free, 3,5 % Starter, 1,2 % Pro, 0,3 % Team)',
         {'Free': .95, 'Starter': .035, 'Pro': .012, 'Team': .003}),
        ('Optimistisch · 30 % zahlen (70 % Free, 20 % Starter, 8 % Pro, 2 % Team)',
         {'Free': .70, 'Starter': .20, 'Pro': .08, 'Team': .02}),
    ]
    price_of = {n: p_ for n, p_, v in PLANS}
    var_of = {n: v for n, p_, v in PLANS}

    mix_rows = []
    break_even = {}
    for label, mix in MIXES:
        per_user = sum(share * (price_of[k] - var_of[k] - fee(price_of[k]))
                       for k, share in mix.items())
        break_even[label] = B_FIX / per_user
        mix_rows.append(('group', label, [''] * len(USERS)))
        revenue_row, cost_row, profit_row = [], [], []
        for n in USERS:
            revenue = sum(n * share * price_of[k] for k, share in mix.items())
            cost = (sum(n * share * var_of[k] for k, share in mix.items())
                    + sum(n * share * fee(price_of[k]) for k, share in mix.items())
                    + fixed(n))
            revenue_row.append(money(revenue))
            cost_row.append(money(cost))
            profit_row.append(money(revenue - cost))
        mix_rows.append(('normal', 'Umsatz', revenue_row))
        mix_rows.append(('sum', 'Kosten gesamt', cost_row))
        mix_rows.append(('profit', 'Gewinn', profit_row))

    y = p.paragraph(
        'Der realistische Fall: ein Mix aus allen Plänen',
        'Einzelne Pläne sagen wenig, weil fast alle Nutzer im Free-Plan sitzen. Entscheidend ist der '
        'Beitrag je Nutzer über alle Pläne hinweg: konservativ rund $0,70, optimistisch rund $4,91. '
        'Die Fixkosten von ' + money(B_FIX) + ' sind damit ab etwa %d Nutzern gedeckt (konservativ) '
        'beziehungsweise ab %d Nutzern (optimistisch).'
        % (round(break_even[MIXES[0][0]]), round(break_even[MIXES[1][0]])), 40, y, 1720)

    y = p.table(40, y, 296, 178, ['%s Nutzer' % '{:,}'.format(n).replace(',', '.') for n in USERS],
                mix_rows) + 40

    # ---------------------------------------------------------------- Text
    SECTIONS = [
        ('Die Strategie: zuerst geben, dann den Preis verlangen',
         'Free ist bei uns kein Testzeitraum mit Ablaufdatum, sondern ein Plan, den man dauerhaft '
         'behalten darf. Die Grenze ist nicht die Zeit, sondern der Verbrauch: eine App, fünf Builds, '
         'zehntausend Aufrufe im Monat. Wer nur etwas ausprobiert, zahlt nie. Wer die Plattform '
         'wirklich benutzt, stößt von selbst an die Grenze — und zahlt dann für etwas, das er bereits '
         'funktionieren gesehen hat. Dazu gehört, dass eine Free-App nie hart gelöscht wird: sie '
         'schläft ein, das Image verschwindet, das ZIP bleibt. Ein Klick weckt sie wieder. Das kostet '
         'uns fast nichts und nimmt dem Nutzer die Angst, etwas zu verlieren.'),
        ('Was die Großzügigkeit kostet',
         'Genau beziffert: $0,09 je Free-Nutzer und Monat. 1.000 Free-Nutzer kosten rund $90 plus '
         'Fixkosten, 10.000 Free-Nutzer rund $900 plus $150 Fixkosten. Das ist der Preis der '
         'Strategie, und er ist nach oben begrenzt, weil die Quote hart ist. Ohne Quote wäre er '
         'unbegrenzt — darum steht die Quote im Code und nicht in den AGB. Getragen wird dieser '
         'Betrag von wenigen Zahlern: 13 Starter-Kunden oder 4 Pro-Kunden decken 1.000 Free-Nutzer.'),
        ('Wo die Marge wirklich herkommt — und wo sie kippt',
         'Die Marge je zahlendem Kunden liegt zwischen 79 und 84 Prozent und steigt mit dem Preis, '
         'weil die festen Anteile (Zahlungsgebühr, Plattformanteil) gleich bleiben. Sie schwankt '
         'aber von Kunde zu Kunde erheblich, weil nicht der Plan die Kosten bestimmt, sondern die '
         'Nutzung: Build-Minuten, Aufrufe, Laufzeit je Aufruf und Logmenge. Drei Dinge halten die '
         'Schwankung im Rahmen: harte Quoten je Plan, Zusatzpreise jenseits der Quote mit drei- bis '
         'fünffachem Aufschlag auf unsere Kosten, und reservierte Parallelität je App, damit eine '
         'einzelne App nicht das ganze Konto blockiert. Ohne diese drei Dinge ist jeder Preis geraten.'),
        ('Was in diesen Zahlen nicht steckt',
         'Personal, Support, Entwicklung, Buchhaltung und Steuern. Der hier ausgewiesene Gewinn ist '
         'der Beitrag nach Infrastruktur und Zahlungsgebühren — bei zehn Kunden ist das eine '
         'Rechengröße, kein Einkommen. Ebenfalls nicht enthalten: Datenverkehr (Egress) bei großen '
         'Antworten, Sicherheits-Scans der Images, und der Aufwand für Missbrauchsfälle. Erfahrungsgemäß '
         'ist Missbrauch im Free-Plan (Mining, Weiterleitungsdienste, Dateiablage) der teuerste '
         'Einzelposten, den eine Preistabelle nicht zeigt. Dagegen helfen nur Laufzeitgrenzen, '
         'Egress-Deckel je Projekt und eine Sperre, die ein Mensch in einer Minute ziehen kann.'),
        ('Nächste Schritte zur Preisfreigabe',
         '1. Die drei Fixkostenvarianten im AWS-Preisrechner für eu-central-1 nachrechnen, mit '
         'Datenbankklasse, Backups, Logs und Egress.      2. Der NAT-Rückbau ist erledigt (Seite 02). Die $41,61 '
         'Ersparnis an der Rechnung des Folgemonats belegen.      3. Quoten im Code verankern, bevor der erste Preis veröffentlicht '
         'wird.      4. Zahlungsanbieter und Umsatzsteuer klären (Stripe Tax oder Merchant of Record). Stripe hat kein IPv6: Zahlungsaufrufe laufen über eine Proxy-Lambda '
         'ohne VPC (siehe terraform/README.md), nicht über die Plattform-Lambda; '
         'die Gebührenannahme von 2,0 Prozent plus $0,30 danach korrigieren.      5. Preise in Euro '
         'festlegen und den Wechselkurs mit Puffer ansetzen, weil AWS in Dollar abrechnet.      '
         '6. Jahreszahlung mit zwei Freimonaten anbieten, besonders für Starter.'),
    ]
    for title, body in SECTIONS:
        y = p.paragraph(title, body, 40, y, 1720)

    p.notes(p.bottom() + 40,
            'Diese Seite rechnet, was die Plattform kostet und was ein Kunde bringen muss.\n'
            'Zuerst stehen die Fixkosten, die auch ohne einen einzigen Nutzer anfallen. Dann die '
            'Kosten je Projekt. Dann vier Preispläne: Free, Starter, Pro und Team.\n'
            'Bei jedem Plan steht, was nach den AWS-Kosten und der Zahlungsgebühr übrig bleibt. '
            'Das heißt Deckungsbeitrag.\n'
            'Alle Zahlen sind Planwerte aus Listenpreisen. Es ist keine echte Rechnung. Personal, '
            'Support und Steuern fehlen.',
            [('Fixkosten und variable Kosten',
              'Fixkosten laufen ohne Nutzer weiter. Variable Kosten wachsen mit jedem Projekt. '
              'Das bestimmt, ab wann sich ein Preis lohnt.',
              'Diese Seite, Bänder 1 und 2'),
             ('Deckungsbeitrag und Marge',
              'Deckungsbeitrag = Preis minus AWS-Kosten minus Zahlungsgebühr. Marge ist derselbe '
              'Betrag in Prozent vom Preis. Beides ist noch kein Gewinn.',
              'Diese Seite, Tabelle "Wie viel bleibt je zahlendem Kunden?"'),
             ('Zahlungsgebühren',
              'Eine feste Gebühr je Abbuchung trifft kleine Preise stärker.',
              'Annahme 2,0 Prozent plus 0,30 Dollar in pages/page15_pricing.py (fee)'),
             ('Quoten als Schutz',
              'Ohne harte Obergrenze kann ein einzelner Kunde die Marge eines ganzen Plans zerstören.',
              'Diese Seite, Tabelle "Schwankt die Marge von Kunde zu Kunde?"'),
             ('Preise gegen echte Rechnungen prüfen',
              'Listenpreise sind Annahmen. Der AWS-Preisrechner und die Rechnung des Folgemonats '
              'sind die Belege.',
              'Abschnitt "Nächste Schritte zur Preisfreigabe" auf dieser Seite')],
            ['Was ist der Unterschied zwischen Deckungsbeitrag und Gewinn? Was fehlt in der '
             'Rechnung noch?',
             'Warum frisst die Zahlungsgebühr beim Starter-Plan einen größeren Anteil des Preises '
             'als beim Team-Plan?',
             'Warum darf man die Blöcke der Tabelle "Kosten, Umsatz und Gewinn je Plan und '
             'Nutzerzahl" nicht addieren?',
             'Was passiert mit der Marge, wenn eine App ihre Quote weit überschreitet? Welche '
             'drei Maßnahmen verhindern das?'])
    return p
