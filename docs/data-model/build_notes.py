"""Generate concise Notion data-model notes for migration 002."""
from pathlib import Path
B=Path(__file__).parent
s='''## 4. Plattformdaten in PostgreSQL

<date start="2026-11-02" /> · Migrationen `002_project_permissions` und `003_project_readiness` lokal angewendet und getestet.

**Einfaches Modell:** Ein User besitzt Projekte. Ein Projekt hat genau einen Owner. Andere User erhalten eine persönliche Freigabe als Member. Es gibt keine aktive Team-/Workspace-Ebene mehr. Der Tab „Team“ ist nur die Kontaktansicht.

```mermaid
erDiagram
  users ||--o{ projects : owns
  users ||--o{ project_grants : receives
  projects ||--o{ project_grants : grants
  projects ||--o{ deployments : versions
  projects ||--o{ project_operations : operations
  projects o|--o{ audit_events : history
```

Das Übersichtsdiagramm zeigt die wichtigsten Beziehungen. Die draw.io-Datei zeigt alle Spalten, Pflichtfelder, PK und FK; `schema.json` enthält zusätzlich Defaults und CHECK-Regeln.

| Tabelle | Zweck und wichtigste Regeln |
| --- | --- |
| `users` | Plattformkonto. PK `id`; eindeutig `(cognito_issuer, cognito_subject)`. Plattformrolle `user` oder `platform_admin`; Status `active` oder `suspended`. |
| `projects` | Genau ein Owner: `owner_user_id → users.id`, Pflichtfeld. `created_by_user_id` hält den ursprünglichen Ersteller fest. PK `id`; `slug` eindeutig. Keine `workspace_id` mehr. `mcp_connected_at` ist optional (NULL = noch nicht angebunden). |
| `project_grants` | Zugriff pro Projekt und Person. Zusammengesetzter PK `(project_id, user_id)`. Beide Felder sind Pflicht-FKs. Erteilende und widerrufende Person verweisen ebenfalls auf `users`. Widerrufszeit und -person sind gemeinsam NULL oder gesetzt. |
| `deployments` | Versionen eines Projekts. PK `id`; `(project_id, version_number)` eindeutig. Projekt und Ersteller sind Pflicht-FKs. |
| `project_operations` | Betriebsaufträge. PK `id`; Projekt und anfordernde Person sind Pflicht-FKs; `idempotency_key` eindeutig. Ein Auftrag ist noch kein ausgeführter Stopp. |
| `audit_events` | Änderungsverlauf, nur Anhängen erlaubt. PK `id`. Nutzer- oder Systemakteur; Projekt und Zielperson optional. Alte Workspace-Verweise bleiben ausschließlich historische Bezüge. |
| `schema_migrations` | Technischer Stand; PK `version`. `migrate` wendet nur fehlende nummerierte Migrationen an. |

**Besondere Regeln:** Der Datenbank-Trigger erstellt bei Projektanlage bzw. Besitzerwechsel automatisch die aktive Owner-Freigabe. Diese darf nicht entzogen werden. Ein Ownerwechsel muss atomar erfolgen; ein API-Ablauf dafür ist noch nicht implementiert. Der FK `(projects.id, active_deployment_id) → deployments(project_id, id)` verhindert die aktive Version eines fremden Projekts. Referenzierte Nutzer können nicht einfach gelöscht werden.

**Archiv statt Datenverlust:** `legacy_workspaces`, `legacy_workspace_memberships` und `legacy_project_workspaces` bewahren den bisherigen Stand schreibgeschützt. Sie verleihen keinerlei Rechte. Die letzte Tabelle ist ein historischer ID-Snapshot ohne aktive Fremdschlüssel. Audit-Ereignisse wurden nicht umgeschrieben. Vorher gesperrte Workspaces führen bei der Migration zu gesperrten Projekten, damit kein Zugriff versehentlich geöffnet wird.

**Öffnen und Einrichten:** Teilen ist bereits vor der Anbindung erlaubt. Nur der Owner darf die Anleitung öffnen. Member dürfen ein Projekt erst bei bestätigter MCP-Anbindung (`mcp_connected_at` gesetzt) und erfolgreicher aktiver Veröffentlichung (`deployments.status = succeeded`) öffnen. Diese Zustände stammen vom Backend; es gibt keinen Browser-Endpunkt, der die Anbindung setzt. Die echte MCP-Anbindung ist weiterhin noch nicht implementiert.

**Backend:** Nur der Projekt-Owner verwaltet Freigaben. Aktive persönliche Freigabe + aktives Konto + freigegebener Projektzustand erlauben App-Zugriff. Member sehen die anderen Mitglieder ihrer zugänglichen Projekte. Die alten Workspace-APIs und der Teams-Bereich in der Administration sind entfernt. Admins behalten die globale Metadatenansicht, ohne automatische Inhalts- oder Freigaberechte.

**Geprüft:** Leeres Schema, Migration mit vorhandenen Daten, bisherige Team-Admins ohne Sonderrechte, Owner-Schutz, Member-/Outsider-Zugriff, Sperren und Audit-Rollback. Lokal blieben vier Nutzer, ein Projekt, zwei Freigaben und drei Audit-Ereignisse erhalten. Ein privates Backup liegt im ignorierten Verzeichnis `.data/database-backups/`.

DRAWIO_ATTACHMENT
'''
(B/'notion-section.md').write_text(s)
