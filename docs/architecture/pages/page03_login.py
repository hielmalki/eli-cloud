# -*- coding: utf-8 -*-
"""Seite 03 · Anmeldung: Sequenz und je Schritt ein Beispielobjekt."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from drawio_lib import Page, TEXT


def build():
    p = Page('p03', '03 · Login sequence', 1800)
    p.heading('03 · Login sequence', 40, 20, 1720, 27)
    p.box('IST · Lokal und in AWS derselbe Ablauf. Der Unterschied liegt nur im Sitzungsspeicher: '
          'lokal SQLite, in AWS PostgreSQL (Tabelle platform_sessions).',
          40, 70, 1720, 50, TEXT + 'fontSize=15;fontColor=#475569;')
    y = p.sequence(
        ['Browser', 'Backend (Lambda)', 'Cognito', 'PostgreSQL users', 'Session store'],
        [(0, 1, 'POST /api/auth/sign-in: e-mail + password'),
         (1, 2, 'SRP + MFA challenge'),
         (2, 1, 'signed ID + access token'),
         (1, 3, 'verify tokens; issuer + sub → user'),
         (3, 1, 'active account, role from DB'),
         (1, 4, 'create expiring session (hash of id)'),
         (1, 0, 'Set-Cookie: HttpOnly session id'),
         (0, 1, 'GET /api/platform/me with cookie (POST: + CSRF)'),
         (1, 3, 'read current status and rights'),
         (1, 0, '200 allowed, or 403')])

    p.box('Objekte je Schritt · Schritt 1 bis 10 entspricht den Pfeilen oben', 40, y + 10, 1720, 40,
          TEXT + 'fontSize=22;fontStyle=1;')
    p.box('Es sind Ausschnitte mit erfundenen Werten. <sub> ist die Cognito-ID, <interne ID> die '
          'ID in PostgreSQL. Die JSON-Blöcke sind Beispiele und keine zusätzlichen API-Antworten. '
          'Schritt 2 und 3 fassen mehrere MFA-Nachrichten zusammen.',
          40, y + 55, 1720, 50, TEXT + 'fontSize=15;fontColor=#475569;')

    steps = [
        ('1 · Submit credentials',
         'Browser → Backend · POST /api/auth/sign-in\n\n{"email":"anna@example.com","password":"<Eingabe>"}',
         'Anna gibt E-Mail und Passwort ein. Noch ist niemand angemeldet. Der Browser schickt auch '
         'sein Cookie, den Origin-Wert und ein CSRF-Token. Das Token schützt vor fremden Seiten, die '
         'in Annas Namen senden. Das Backend erneuert die Sitzungs-ID schon jetzt.'),
        ('2 · SRP + MFA challenge',
         'Backend ↔ Cognito · InitiateAuth, RespondToAuthChallenge\n\n'
         '{"ChallengeName":"SOFTWARE_TOKEN_MFA","Session":"<Cognito-Sitzung>"}',
         'Cognito prüft das Passwort mit SRP. Dabei wandert das Passwort nie im Klartext zu Cognito. '
         'Dann verlangt Cognito den Code aus der Authenticator-App. Der Browser sieht nur '
         '{"user":null,"challenge":{"kind":"SOFTWARE_TOKEN_MFA"}}. Er schickt den 6-stelligen Code '
         'an /api/auth/challenge. Die Cognito-Sitzung bleibt im Backend.'),
        ('3 · Signed tokens',
         'Cognito → Backend · nach richtigem MFA-Code\n\n'
         '{"AuthenticationResult":{"IdToken":"<signiertes JWT>","AccessToken":"<signiertes JWT>"}}',
         'Cognito gibt zwei Ausweise zurück, die Tokens. Das Backend prüft Signatur, Aussteller, '
         'Ablaufzeit und App-Client. Beide Tokens müssen dieselbe Benutzer-ID (sub) tragen. Der '
         'Browser sieht diese Tokens nie.'),
        ('4 · Issuer + sub → user',
         'Backend → PostgreSQL · ensureUser()\n\n{"cognito_issuer":"<Aussteller>","cognito_subject":"<sub>",\n'
         ' "email":"anna@example.com","display_name":"Anna"}',
         'Aus dem geprüften Token nimmt das Backend Aussteller und Benutzer-ID. Gibt es das Konto noch '
         'nicht, legt das Backend es an. Ein vorhandenes Konto bleibt unverändert. Rolle und Status '
         'werden nie überschrieben.'),
        ('5 · Active account, role from the database',
         'PostgreSQL → Backend · Zeile aus public.users\n\n{"id":"<interne ID>","cognito_subject":"<sub>",\n'
         ' "platform_role":"user","status":"active"}',
         'Nur aktive Konten dürfen weiter. Ein gesperrtes Konto bekommt hier 403 und nie eine Sitzung. '
         'Die Rolle kommt aus der Datenbank, nie aus dem Anmeldeformular. Die Anmeldung legt keine '
         'Projekte an.'),
        ('6 · Create expiring server session',
         'Backend → Session-Speicher · lokal SQLite, in AWS PostgreSQL\n\n'
         '{"user":{"id":"<sub>","email":"anna@example.com","name":"Anna"},\n'
         ' "csrfToken":"<neu>","expiresAt":2000000000000}',
         'Das Backend merkt sich, wer angemeldet ist. Die Sitzung gilt höchstens eine Stunde oder bis '
         'das Token abläuft. Die Sitzungs-ID wird neu erzeugt. Im Speicher steht nur der Hash der ID '
         '(SHA-256). Passwörter und Cognito-Tokens stehen dort nicht.'),
        ('7 · HttpOnly session cookie',
         'Backend → Browser · HTTP-Antwort (vereinfacht)\n\n'
         '{"headers":{"Set-Cookie":"ssc.sid=<signierte ID>; HttpOnly; SameSite=Lax; Path=/"},\n'
         ' "body":{"user":{"name":"Anna"},"challenge":null}}',
         'Das Cookie enthält nur eine signierte Sitzungs-ID, keine Benutzerdaten. In AWS heißt es '
         '__Host-ssc.sid und hat zusätzlich Secure (nur über https). HttpOnly heißt: Das JavaScript '
         'der Seite kann das Cookie nicht lesen.'),
        ('8 · Protected request, CSRF for writes',
         'Browser → Backend · GET /api/platform/me\n\n{"headers":{"Cookie":"ssc.sid=<signierte ID>"}}',
         'Der Browser schickt das Cookie von selbst mit. Damit findet das Backend die Sitzung aus '
         'Schritt 6. Bei Schreibzugriffen (POST) kommen Origin und X-CSRF-Token dazu. Fehlen sie, '
         'antwortet das Backend mit 403. Das JSON zeigt nur die Header.'),
        ('9 · Read current status and rights',
         'Backend ↔ PostgreSQL · platform.me() und actor()\n\n'
         '{"id":"<interne ID>","platform_role":"user","status":"active"}',
         'Bei jeder Anfrage liest das Backend den aktuellen Stand. Wird ein Konto gesperrt, wirkt das '
         'sofort. Rechte aus einem Zwischenspeicher gibt es nicht. Für Projekte kommen Freigaben und '
         'Projektdaten dazu.'),
        ('10 · Allowed response or 403',
         'Backend → Browser · GET /api/platform/me → 200\n\n{"id":"<interne ID>","email":"anna@example.com",\n'
         ' "displayName":"Anna","platformRole":"user","status":"active"}',
         'Ist alles in Ordnung, bekommt Anna ihre Daten. Bei ungültiger Sitzung oder gesperrtem Konto '
         'kommt 403 mit einer festen Meldung. Geschützte Daten werden dann nie mitgeschickt.'),
    ]
    y = p.cards(y + 120, steps)
    p.box('Code: backend/app.mjs · backend/cognito.mjs · backend/platform.mjs · backend/sessionStore.mjs · '
          'backend/postgresSessionStore.mjs. Beim allerersten Login kommt vor Schritt 3 noch die '
          'QR-Code-Einrichtung (MFA_SETUP).', 40, y, 1720, 50, TEXT + 'fontSize=15;fontColor=#475569;')

    p.notes(y + 70,
            'Das Diagramm zeigt, wie sich Anna anmeldet.\n'
            'Ihr Browser schickt E-Mail und Passwort an das Backend. Das Backend lässt Cognito '
            'Passwort und Authenticator-Code prüfen.\n'
            'Danach sucht das Backend Annas Konto in PostgreSQL und legt eine Sitzung an. Der Browser '
            'bekommt nur ein Cookie mit einer Sitzungs-ID.\n'
            'Passwörter und Cognito-Tokens bleiben im Backend. Bei jeder späteren Anfrage prüft das '
            'Backend das Konto neu.',
            [('Cookies: HttpOnly, SameSite, Secure, __Host-',
              'Diese Merkmale entscheiden, wer ein Cookie lesen und senden darf.',
              'backend/app.mjs:41-42'),
             ('CSRF-Schutz',
              'Ein Schreibzugriff braucht Origin und Token. So kann eine fremde Seite nicht in '
              'deinem Namen senden.',
              'backend/app.mjs:114-118'),
             ('SRP (Secure Remote Password)',
              'Cognito prüft das Passwort, ohne es im Klartext zu bekommen.',
              'backend/cognito.mjs:36-51'),
             ('JWT-Prüfung',
              'Signatur, Aussteller, Typ, Client und Ablaufzeit entscheiden, ob ein Token zählt.',
              'backend/cognito.mjs:24-25, 68-69 (aws-jwt-verify)'),
             ('TOTP-MFA',
              'Der Code der Authenticator-App wechselt alle 30 Sekunden. Die Einrichtung läuft über '
              'MFA_SETUP.',
              'backend/cognito.mjs:86-102'),
             ('Sitzungs-ID erneuern',
              'Eine neue ID nach dem Login verhindert, dass jemand eine vorab bekannte ID '
              'weiterverwendet (Session Fixation).',
              'backend/app.mjs:129 und 160')],
            ['Warum bekommt der Browser nur ein Cookie und nie die Cognito-Tokens?',
             'Ein gesperrtes Konto gibt E-Mail, Passwort und MFA-Code richtig ein. An welchem '
             'Schritt endet der Login, und was bekommt der Browser?',
             'Warum wird die Sitzungs-ID zweimal erneuert, beim Start und bei Erfolg? Welchen '
             'Angriff verhindert das?',
             'Eine fremde Webseite lässt Annas Browser einen POST an /api/projects senden. Warum '
             'scheitert das?',
             'Warum liest das Backend bei jeder Anfrage das Konto neu aus der Datenbank, statt '
             'der Sitzung zu vertrauen?'])
    return p
