# Verbindliche Berechtigungen

### Verbindliche Rechte-Matrix: Admin, Owner, Member und Outsider

<date start="2026-11-02" /> · Beschlossenes Zielmodell. Diese Tabelle hat Vorrang vor älteren Team-/Workspace-Regeln in den folgenden Implementierungsabschnitten. Nicht jede aufgeführte Funktion ist bereits implementiert.

Plattformrolle und Projektrolle sind getrennt. Admin betreibt die Plattform. Owner besitzt ein bestimmtes Projekt. Member hat Zugriff auf dieses Projekt erhalten. Outsider ist angemeldet, hat aber keinen Zugriff auf dieses Projekt. Ein Nutzer kann bei Projekt A Member und bei Projekt B Owner sein. Ein Admin kann ebenfalls eigene Projekte besitzen.

| Handlung | Plattform-Admin allein | Owner des betroffenen Projekts | Member dieses Projekts | Outsider dieses Projekts |
| --- | --- | --- | --- | --- |
| Eigenes Projekt erstellen | Ja | Ja | Ja | Ja |
| Alle Plattformnutzer sehen | Ja | Nein | Nein | Nein |
| Projektname und Betriebsstatus sehen | Alle Projekte | Eigenes Projekt | Freigegebenes Projekt | Nein |
| App öffnen und benutzen | Nein | Ja | Ja | Nein |
| Projektmitglieder sehen | Nein | Ja | Ja, nur dieses Projekt | Nein |
| Registrierte Nutzer hinzufügen / Zugriff entziehen | Nein | Ja | Nein | Nein |
| Projekt umbenennen / Einstellungen ändern | Nein | Ja | Nein | Nein |
| MCP verbinden / Code veröffentlichen | Nein | Ja | Nein | Nein |
| App-Logs und Geheimnisse verwalten | Nein | Ja | Nein | Nein |
| Projekt starten / stoppen / archivieren | Nein | Ja | Nein | Nein |
| Projekt endgültig löschen | Ja, jedes Projekt | Ja, eigenes Projekt | Nein | Nein |
| Nutzerkonto sperren / entsperren | Ja | Nein | Nein | Nein |
| Missbräuchliches Projekt sperren | Ja | Nein | Nein | Nein |

Die Admin-Spalte beschreibt ausschließlich Rechte aus der Plattformrolle. Ein Admin erhält durch eigenen Projektbesitz oder eine ausdrückliche Projektfreigabe zusätzlich die passenden Owner-/Member-Rechte. Die Plattformrolle allein erlaubt weder das Öffnen fremder Apps noch das Ändern ihrer Freigaben. Alle Ja-Angaben setzen ein aktives Konto und die jeweils zulässigen Projektzustände voraus. App-Öffnung verlangt zusätzlich eine bestätigte MCP-Anbindung und ein erfolgreiches aktives Deployment. Teilen ist vorher erlaubt; die Einrichtungsanleitung bleibt Ownern vorbehalten.

#### Gemeinsame Regeln

- Ein Projekt hat genau einen Owner. Beim Erstellen erhält dieser automatisch Zugriff.
- Gesperrte Konten oder Projekte dürfen keine App öffnen, auch der Owner nicht. Der Owner kann eine Admin-Sperre nicht aufheben.
- **Projekt löschen:** Der Owner löscht seine Projekte, der Platform-Admin jedes Projekt, auch ein gesperrtes. Es gilt für alle Projekte, auch für solche, die vor dieser Funktion angelegt wurden. Der Browser verlangt den Projektnamen als Bestätigung, das Backend prüft ihn erneut. Löschen ist endgültig. Das Projekt wird sofort für alle gesperrt (`access_status = 'deleting'`). Danach löscht der Worker alle AWS-Ressourcen des Projekts (Funktion mit Versionen, ECR-Repository mit Images, Log-Gruppe, Ausführungs- und Build-Rolle, alle S3-Objekte samt Versionen unter `projects/<id>/`), prüft bei AWS, dass nichts mehr da ist, und löscht erst dann die Datenbankzeilen. Scheitert der Abbau, bleibt das Projekt gesperrt und der Fehler im Admin-Bereich sichtbar. Der Platform-Admin kann ihn erneut starten. Das Audit-Protokoll bleibt erhalten, ergänzt um `project.deletion_requested` und `project.deleted`.
- Vor dem Entfernen eines Owners muss der Besitz übertragen oder das Projekt archiviert werden. Physisches Löschen von Konten, Aufbewahrung von Audit-Daten und der Umgang mit archiviertem Besitz benötigen noch einen eigenen Ablauf; Archivieren allein löscht keine Fremdschlüssel.
- MCP handelt mit denselben Rechten wie sein Nutzer und ausschließlich für das verbundene Projekt.
- Member dürfen die App benutzen. Fachliche Rechte innerhalb der App, etwa Rechnungen löschen, bestimmt zusätzlich die jeweilige App.
- Im Team-Tab wird das eigene Konto ausgeblendet. Normale Nutzer sehen ihre Projektkontakte, Admins die anderen registrierten Plattformnutzer.
- Zunächst gibt es Owner = verwalten und Member = benutzen. Zusätzliche Projektrollen wie Editor werden erst bei konkretem Bedarf eingeführt.
- Die Ernennung zum Plattform-Admin bleibt ein geschützter administrativer Vorgang. Eine Registrierung verleiht keine Admin-Rechte.

#### Umgesetzt mit Migration 002

Das aktive Modell verwendet nur Projektbesitz und persönliche Freigaben. Frühere Workspace-/Team-Rollen sind aus den Backend-Prüfungen entfernt. Owner erhalten automatisch eine geschützte Freigabe; Member sehen andere Mitglieder ihrer zugänglichen Projekte. Die alten Workspace-APIs sind entfernt. Historische Workspace-Daten bleiben in schreibgeschützten `legacy_*`-Tabellen ohne Berechtigungswirkung erhalten.

Vorher privat gesichert und danach geprüft: vier Nutzer, ein Projekt, zwei Freigaben und drei Audit-Ereignisse sind unverändert erhalten; am Projekt entfällt lediglich `workspace_id`. Das aktuelle Datenmodell liegt in [data-model/README.md](data-model/README.md).

#### Noch offene Funktionen

Die Admin-Oberfläche zeigt Projekte weiterhin durchgehend als globale Metadatenliste. Eigene/freigegebene Projekte eines Admins sind im Backend bereits regulär berechtigt; ihre passende UI-Trennung steht noch aus. Projektanlage-API, Besitzübertragung-API, MCP, Veröffentlichung, Owner-Einstellungen und Laufzeitsteuerung sind eigene weitere Aufgaben. Die Matrix beschreibt ihre Zielrechte, keine bereits fertigen Funktionen.
