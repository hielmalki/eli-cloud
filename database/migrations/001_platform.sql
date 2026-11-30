-- Initial platform schema; also reconciles the manually created learning tables.
-- Run once using psql with ON_ERROR_STOP. No application data is deleted.
BEGIN;
SELECT pg_advisory_xact_lock(82641001);
CREATE TABLE IF NOT EXISTS public.schema_migrations (
 version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
);
DO $$ BEGIN
 IF EXISTS (SELECT FROM public.schema_migrations WHERE version='001_platform') THEN
  RAISE EXCEPTION 'Migration 001_platform has already been applied';
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.users (
id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cognito_issuer text NOT NULL,
cognito_subject text NOT NULL, email text NOT NULL, display_name text,
platform_role text NOT NULL DEFAULT 'user', status text NOT NULL DEFAULT 'active',
created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.workspaces (
id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, owner_user_id uuid NOT NULL,
status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.workspace_memberships (
workspace_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL DEFAULT 'member',
status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(workspace_id,user_id)
);
CREATE TABLE IF NOT EXISTS public.projects (
id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, owner_user_id uuid NOT NULL,
created_by_user_id uuid NOT NULL, name text NOT NULL, description text, slug text NOT NULL,
access_status text NOT NULL DEFAULT 'enabled', desired_runtime_state text NOT NULL DEFAULT 'stopped',
observed_runtime_state text NOT NULL DEFAULT 'unknown', active_deployment_id uuid,
created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.project_grants (
project_id uuid NOT NULL, user_id uuid NOT NULL, granted_by_user_id uuid NOT NULL,
granted_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz, revoked_by_user_id uuid,
PRIMARY KEY(project_id,user_id)
);
CREATE TABLE IF NOT EXISTS public.audit_events (
id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_type text NOT NULL, actor_user_id uuid,
action text NOT NULL, workspace_id uuid, project_id uuid, target_user_id uuid, request_id text NOT NULL,
changes jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.deployments (
id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, version_number integer NOT NULL,
created_by_user_id uuid NOT NULL, status text NOT NULL DEFAULT 'queued', source_object_key text NOT NULL,
source_object_version text NOT NULL, image_digest text, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.project_operations (
id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL, requested_by_user_id uuid NOT NULL,
operation_type text NOT NULL, status text NOT NULL DEFAULT 'pending', idempotency_key text NOT NULL,
attempt_count integer NOT NULL DEFAULT 0, next_attempt_at timestamptz, last_error_code text,
created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$ BEGIN
 IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='platfrom_role') THEN
  ALTER TABLE public.users RENAME COLUMN platfrom_role TO platform_role;
 END IF;
END $$;
-- Replace incomplete/manual foreign keys with named, validated constraints.
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT conrelid::regclass AS tbl, conname FROM pg_constraint
 WHERE contype='f' AND connamespace='public'::regnamespace
 AND conrelid::regclass::text IN ('users','workspaces','workspace_memberships','projects','project_grants','audit_events','deployments','project_operations')
 LOOP EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',r.tbl,r.conname); END LOOP;
END $$;
ALTER TABLE public.projects ALTER COLUMN active_deployment_id DROP NOT NULL;
ALTER TABLE public.users ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.users ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.workspaces ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.workspaces ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.workspace_memberships ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.workspace_memberships ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.workspace_memberships ALTER COLUMN status SET DEFAULT 'active';
ALTER TABLE public.workspace_memberships ALTER COLUMN role SET DEFAULT 'member';
ALTER TABLE public.projects ALTER COLUMN created_at SET DEFAULT now();
ALTER TABLE public.projects ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.projects ALTER COLUMN access_status SET DEFAULT 'enabled';
ALTER TABLE public.projects ALTER COLUMN desired_runtime_state SET DEFAULT 'stopped';
ALTER TABLE public.projects ALTER COLUMN observed_runtime_state SET DEFAULT 'unknown';
ALTER TABLE public.project_grants ALTER COLUMN granted_at SET DEFAULT now();
-- Correct the manually entered status spelling, if any rows use it.
UPDATE public.workspace_memberships SET status='active' WHERE status='activate';
CREATE UNIQUE INDEX IF NOT EXISTS users_cognito_identity_unique ON public.users(cognito_issuer,cognito_subject);
ALTER TABLE public.projects ADD CONSTRAINT projects_slug_key UNIQUE(slug);
ALTER TABLE public.deployments ADD CONSTRAINT deployments_project_version_key UNIQUE(project_id,version_number);
ALTER TABLE public.deployments ADD CONSTRAINT deployments_project_id_key UNIQUE(project_id,id);
ALTER TABLE public.project_operations ADD CONSTRAINT project_operations_idempotency_key UNIQUE(idempotency_key);
ALTER TABLE public.users ADD CONSTRAINT users_role_check CHECK (platform_role IN ('user','platform_admin'));
ALTER TABLE public.users ADD CONSTRAINT users_status_check CHECK (status IN ('active','suspended'));
ALTER TABLE public.users ADD CONSTRAINT users_identity_check CHECK (btrim(cognito_issuer) <> '' AND btrim(cognito_subject) <> '' AND btrim(email) <> '');
ALTER TABLE public.workspaces ADD CONSTRAINT workspaces_status_check CHECK (status IN ('active','suspended'));
ALTER TABLE public.workspaces ADD CONSTRAINT workspaces_name_check CHECK (btrim(name) <> '');
ALTER TABLE public.workspace_memberships ADD CONSTRAINT workspace_memberships_role_check CHECK (role IN ('admin','member'));
ALTER TABLE public.workspace_memberships ADD CONSTRAINT workspace_memberships_status_check CHECK (status IN ('active','removed'));
ALTER TABLE public.projects ADD CONSTRAINT projects_access_check CHECK (access_status IN ('enabled','blocked','archived'));
ALTER TABLE public.projects ADD CONSTRAINT projects_desired_check CHECK (desired_runtime_state IN ('running','stopped'));
ALTER TABLE public.projects ADD CONSTRAINT projects_observed_check CHECK (observed_runtime_state IN ('unknown','provisioning','running','stopped','failed'));
ALTER TABLE public.projects ADD CONSTRAINT projects_name_check CHECK (btrim(name) <> '');
ALTER TABLE public.projects ADD CONSTRAINT projects_slug_check CHECK (length(slug) BETWEEN 1 AND 63 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE public.project_grants ADD CONSTRAINT project_grants_revocation_check CHECK ((revoked_at IS NULL) = (revoked_by_user_id IS NULL));
ALTER TABLE public.project_grants ADD CONSTRAINT project_grants_time_check CHECK (revoked_at IS NULL OR revoked_at >= granted_at);
ALTER TABLE public.audit_events ADD CONSTRAINT audit_events_actor_check CHECK ((actor_type='user' AND actor_user_id IS NOT NULL) OR (actor_type='system' AND actor_user_id IS NULL));
ALTER TABLE public.audit_events ADD CONSTRAINT audit_events_payload_check CHECK (jsonb_typeof(changes)='object');
ALTER TABLE public.audit_events ADD CONSTRAINT audit_events_action_check CHECK (btrim(action) <> '' AND btrim(request_id) <> '');
ALTER TABLE public.deployments ADD CONSTRAINT deployments_version_check CHECK (version_number > 0);
ALTER TABLE public.deployments ADD CONSTRAINT deployments_status_check CHECK (status IN ('queued','building','deploying','succeeded','failed'));
ALTER TABLE public.deployments ADD CONSTRAINT deployments_source_check CHECK (btrim(source_object_key) <> '' AND btrim(source_object_version) <> '');
ALTER TABLE public.deployments ADD CONSTRAINT deployments_time_check CHECK (finished_at IS NULL OR finished_at >= created_at);
ALTER TABLE public.deployments ADD CONSTRAINT deployments_result_check CHECK (status <> 'succeeded' OR (image_digest IS NOT NULL AND btrim(image_digest) <> '' AND finished_at IS NOT NULL));
ALTER TABLE public.project_operations ADD CONSTRAINT project_operations_type_check CHECK (operation_type='stop');
ALTER TABLE public.project_operations ADD CONSTRAINT project_operations_status_check CHECK (status IN ('pending','processing','succeeded','failed'));
ALTER TABLE public.project_operations ADD CONSTRAINT project_operations_attempts_check CHECK (attempt_count >= 0);
ALTER TABLE public.project_operations ADD CONSTRAINT project_operations_key_check CHECK (btrim(idempotency_key) <> '');
ALTER TABLE public.workspaces ADD CONSTRAINT workspaces_owner_fk FOREIGN KEY (owner_user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.workspace_memberships ADD CONSTRAINT memberships_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.workspace_memberships ADD CONSTRAINT memberships_user_fk FOREIGN KEY (user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.workspaces ADD CONSTRAINT workspaces_owner_membership_fk FOREIGN KEY (id,owner_user_id) REFERENCES public.workspace_memberships (workspace_id,user_id) ON UPDATE NO ACTION ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.projects ADD CONSTRAINT projects_workspace_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.projects ADD CONSTRAINT projects_creator_fk FOREIGN KEY (created_by_user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.projects ADD CONSTRAINT projects_owner_membership_fk FOREIGN KEY (workspace_id,owner_user_id) REFERENCES public.workspace_memberships (workspace_id,user_id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.projects ADD CONSTRAINT projects_active_deployment_fk FOREIGN KEY (id,active_deployment_id) REFERENCES public.deployments (project_id,id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.project_grants ADD CONSTRAINT grants_user_id_fk FOREIGN KEY (user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.project_grants ADD CONSTRAINT grants_granted_by_user_id_fk FOREIGN KEY (granted_by_user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.project_grants ADD CONSTRAINT grants_revoked_by_user_id_fk FOREIGN KEY (revoked_by_user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.project_grants ADD CONSTRAINT grants_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.audit_events ADD CONSTRAINT audit_actor_user_id_fk FOREIGN KEY (actor_user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.audit_events ADD CONSTRAINT audit_target_user_id_fk FOREIGN KEY (target_user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.audit_events ADD CONSTRAINT audit_workspace_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.audit_events ADD CONSTRAINT audit_project_id_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.deployments ADD CONSTRAINT deployments_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.deployments ADD CONSTRAINT deployments_creator_fk FOREIGN KEY (created_by_user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.project_operations ADD CONSTRAINT operations_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON UPDATE NO ACTION ON DELETE RESTRICT;
ALTER TABLE public.project_operations ADD CONSTRAINT operations_requester_fk FOREIGN KEY (requested_by_user_id) REFERENCES public.users (id) ON UPDATE NO ACTION ON DELETE RESTRICT;

CREATE FUNCTION public.platform_touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at=clock_timestamp(); RETURN NEW; END $$;
-- Serialize ownership/membership changes on the parent workspace. The deferred
-- checks below see the final transaction state, permitting atomic owner transfer.
CREATE FUNCTION public.platform_lock_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[]; x uuid;
BEGIN
 IF TG_OP='INSERT' THEN ids=ARRAY[NEW.workspace_id];
 ELSIF TG_OP='DELETE' THEN ids=ARRAY[OLD.workspace_id];
 ELSE ids=ARRAY[OLD.workspace_id,NEW.workspace_id]; END IF;
 FOR x IN SELECT DISTINCT unnest(ids) ORDER BY 1 LOOP
  UPDATE public.workspaces SET updated_at=updated_at WHERE id=x;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE FUNCTION public.platform_check_active_owners() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.workspaces w LEFT JOIN public.workspace_memberships m
 ON m.workspace_id=w.id AND m.user_id=w.owner_user_id WHERE m.status IS DISTINCT FROM 'active')
 OR EXISTS (SELECT 1 FROM public.projects p LEFT JOIN public.workspace_memberships m
 ON m.workspace_id=p.workspace_id AND m.user_id=p.owner_user_id WHERE m.status IS DISTINCT FROM 'active') THEN
  RAISE EXCEPTION 'Workspace and project owners must have an active workspace membership' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION public.platform_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Audit events are append-only' USING ERRCODE='42501'; END $$;
CREATE TRIGGER users_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.platform_touch_updated_at();
CREATE TRIGGER workspaces_updated_at BEFORE UPDATE ON public.workspaces FOR EACH ROW EXECUTE FUNCTION public.platform_touch_updated_at();
CREATE TRIGGER workspace_memberships_updated_at BEFORE UPDATE ON public.workspace_memberships FOR EACH ROW EXECUTE FUNCTION public.platform_touch_updated_at();
CREATE TRIGGER projects_updated_at BEFORE UPDATE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.platform_touch_updated_at();
CREATE TRIGGER project_operations_updated_at BEFORE UPDATE ON public.project_operations FOR EACH ROW EXECUTE FUNCTION public.platform_touch_updated_at();
CREATE TRIGGER workspace_memberships_lock_workspace BEFORE INSERT OR UPDATE OR DELETE ON public.workspace_memberships FOR EACH ROW EXECUTE FUNCTION public.platform_lock_workspace();
CREATE TRIGGER projects_lock_workspace BEFORE INSERT OR UPDATE OR DELETE ON public.projects FOR EACH ROW EXECUTE FUNCTION public.platform_lock_workspace();
CREATE CONSTRAINT TRIGGER workspaces_active_owner AFTER INSERT OR UPDATE OR DELETE ON public.workspaces DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.platform_check_active_owners();
CREATE CONSTRAINT TRIGGER workspace_memberships_active_owner AFTER INSERT OR UPDATE OR DELETE ON public.workspace_memberships DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.platform_check_active_owners();
CREATE CONSTRAINT TRIGGER projects_active_owner AFTER INSERT OR UPDATE OR DELETE ON public.projects DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.platform_check_active_owners();
CREATE TRIGGER audit_events_no_mutation BEFORE UPDATE OR DELETE ON public.audit_events FOR EACH ROW EXECUTE FUNCTION public.platform_audit_append_only();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON public.audit_events FOR EACH STATEMENT EXECUTE FUNCTION public.platform_audit_append_only();
CREATE INDEX workspaces_owner_idx ON public.workspaces (owner_user_id);
CREATE INDEX memberships_user_idx ON public.workspace_memberships (user_id,workspace_id);
CREATE INDEX projects_workspace_idx ON public.projects (workspace_id,created_at DESC,id);
CREATE INDEX projects_owner_idx ON public.projects (workspace_id,owner_user_id);
CREATE INDEX projects_creator_idx ON public.projects (created_by_user_id);
CREATE INDEX projects_deployment_idx ON public.projects (id,active_deployment_id);
CREATE INDEX grants_user_idx ON public.project_grants (user_id,project_id);
CREATE INDEX grants_grantor_idx ON public.project_grants (granted_by_user_id);
CREATE INDEX grants_revoker_idx ON public.project_grants (revoked_by_user_id);
CREATE INDEX audit_workspace_idx ON public.audit_events (workspace_id,created_at DESC,id);
CREATE INDEX audit_project_idx ON public.audit_events (project_id,created_at DESC,id);
CREATE INDEX audit_actor_idx ON public.audit_events (actor_user_id,created_at DESC);
CREATE INDEX audit_target_idx ON public.audit_events (target_user_id,created_at DESC);
CREATE INDEX deployments_creator_idx ON public.deployments (created_by_user_id);
CREATE INDEX operations_project_idx ON public.project_operations (project_id,created_at DESC);
CREATE INDEX operations_requester_idx ON public.project_operations (requested_by_user_id);
CREATE INDEX operations_pending_idx ON public.project_operations (status,next_attempt_at);
INSERT INTO public.schema_migrations(version) VALUES ('001_platform');
COMMIT;
