-- Project-scoped authorization. Legacy data is retained read-only, never deleted.
BEGIN;
SELECT pg_advisory_xact_lock(82641001);
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM public.schema_migrations WHERE version='001_platform') THEN
  RAISE EXCEPTION 'Apply 001_platform first';
 END IF;
 IF EXISTS(SELECT FROM public.schema_migrations WHERE version='002_project_permissions') THEN
  RAISE EXCEPTION 'Migration 002_project_permissions has already been applied';
 END IF;
END $$;
LOCK TABLE public.projects, public.project_grants, public.workspaces, public.workspace_memberships IN ACCESS EXCLUSIVE MODE;

-- Retain the previous project/team association as an immutable migration snapshot.
CREATE TABLE public.legacy_project_workspaces AS SELECT id AS project_id,workspace_id FROM public.projects;
ALTER TABLE public.legacy_project_workspaces ADD PRIMARY KEY(project_id);
ALTER TABLE public.legacy_project_workspaces ALTER COLUMN workspace_id SET NOT NULL;

DROP TRIGGER projects_lock_workspace ON public.projects;
DROP TRIGGER projects_active_owner ON public.projects;
DROP TRIGGER workspace_memberships_lock_workspace ON public.workspace_memberships;
DROP TRIGGER workspace_memberships_active_owner ON public.workspace_memberships;
DROP TRIGGER workspaces_active_owner ON public.workspaces;
DROP FUNCTION public.platform_check_active_owners();
DROP FUNCTION public.platform_lock_workspace();
ALTER TABLE public.projects DROP CONSTRAINT projects_owner_membership_fk;
ALTER TABLE public.projects DROP CONSTRAINT projects_workspace_fk;
ALTER TABLE public.projects ADD CONSTRAINT projects_owner_fk FOREIGN KEY(owner_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

-- A suspended former team must not become accessible by removing its parent.
INSERT INTO public.audit_events(actor_type,action,workspace_id,project_id,request_id,changes)
 SELECT 'system','migration.project_blocked',p.workspace_id,p.id,'002_project_permissions',
 jsonb_build_object('reason','legacy_workspace_suspended','before',p.access_status,'after','blocked')
 FROM public.projects p JOIN public.workspaces w ON w.id=p.workspace_id
 WHERE w.status='suspended' AND p.access_status='enabled';
UPDATE public.projects p SET access_status='blocked' FROM public.workspaces w
 WHERE p.workspace_id=w.id AND w.status='suspended' AND p.access_status='enabled';

-- Backfill missing/revoked owner grants; retain other grants and audit history.
INSERT INTO public.audit_events(actor_type,action,project_id,target_user_id,request_id,changes)
 SELECT 'system','migration.owner_access_restored',p.id,p.owner_user_id,'002_project_permissions','{"granted":true}'::jsonb
 FROM public.projects p LEFT JOIN public.project_grants g ON g.project_id=p.id AND g.user_id=p.owner_user_id
 WHERE g.user_id IS NULL OR g.revoked_at IS NOT NULL;
INSERT INTO public.project_grants(project_id,user_id,granted_by_user_id)
 SELECT id,owner_user_id,owner_user_id FROM public.projects
 ON CONFLICT(project_id,user_id) DO UPDATE SET revoked_at=NULL,revoked_by_user_id=NULL,
 granted_by_user_id=EXCLUDED.granted_by_user_id,granted_at=clock_timestamp()
 WHERE project_grants.revoked_at IS NOT NULL;
ALTER TABLE public.projects DROP COLUMN workspace_id;
CREATE INDEX projects_owner_created_idx ON public.projects(owner_user_id,created_at DESC,id);

-- Renames preserve existing audit FK targets and all historical team records.
ALTER TABLE public.workspaces RENAME TO legacy_workspaces;
ALTER TABLE public.workspace_memberships RENAME TO legacy_workspace_memberships;
CREATE FUNCTION public.platform_legacy_read_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Legacy workspace records are read-only' USING ERRCODE='42501'; END $$;
CREATE TRIGGER legacy_workspaces_read_only BEFORE INSERT OR UPDATE OR DELETE ON public.legacy_workspaces FOR EACH ROW EXECUTE FUNCTION public.platform_legacy_read_only();
CREATE TRIGGER legacy_memberships_read_only BEFORE INSERT OR UPDATE OR DELETE ON public.legacy_workspace_memberships FOR EACH ROW EXECUTE FUNCTION public.platform_legacy_read_only();
CREATE TRIGGER legacy_projects_read_only BEFORE INSERT OR UPDATE OR DELETE ON public.legacy_project_workspaces FOR EACH ROW EXECUTE FUNCTION public.platform_legacy_read_only();
CREATE TRIGGER legacy_workspaces_no_truncate BEFORE TRUNCATE ON public.legacy_workspaces FOR EACH STATEMENT EXECUTE FUNCTION public.platform_legacy_read_only();
CREATE TRIGGER legacy_memberships_no_truncate BEFORE TRUNCATE ON public.legacy_workspace_memberships FOR EACH STATEMENT EXECUTE FUNCTION public.platform_legacy_read_only();
CREATE TRIGGER legacy_projects_no_truncate BEFORE TRUNCATE ON public.legacy_project_workspaces FOR EACH STATEMENT EXECUTE FUNCTION public.platform_legacy_read_only();
COMMENT ON TABLE public.legacy_workspaces IS 'Historical snapshot only. Never used for authorization.';
COMMENT ON TABLE public.legacy_workspace_memberships IS 'Historical snapshot only. No team/admin permission authority.';
COMMENT ON TABLE public.legacy_project_workspaces IS 'Project/workspace association at migration 002; immutable history.';
COMMENT ON COLUMN public.audit_events.workspace_id IS 'Historical legacy workspace ID only; new project events leave NULL.';

CREATE FUNCTION public.platform_grant_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO public.project_grants(project_id,user_id,granted_by_user_id)
 VALUES(NEW.id,NEW.owner_user_id,NEW.owner_user_id)
 ON CONFLICT(project_id,user_id) DO UPDATE SET revoked_at=NULL,revoked_by_user_id=NULL,
 granted_by_user_id=EXCLUDED.granted_by_user_id,granted_at=clock_timestamp()
 WHERE project_grants.revoked_at IS NOT NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER projects_grant_owner AFTER INSERT OR UPDATE OF owner_user_id ON public.projects FOR EACH ROW EXECUTE FUNCTION public.platform_grant_owner();
-- Serializes concurrent owner transfers and grant changes on the parent project.
CREATE FUNCTION public.platform_lock_project() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[]; x uuid;
BEGIN
 IF TG_OP='INSERT' THEN ids=ARRAY[NEW.project_id];
 ELSIF TG_OP='DELETE' THEN ids=ARRAY[OLD.project_id];
 ELSE ids=ARRAY[OLD.project_id,NEW.project_id]; END IF;
 FOR x IN SELECT DISTINCT unnest(ids) ORDER BY 1 LOOP
  UPDATE public.projects SET updated_at=updated_at WHERE id=x;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER grants_lock_project BEFORE INSERT OR UPDATE OR DELETE ON public.project_grants FOR EACH ROW EXECUTE FUNCTION public.platform_lock_project();
CREATE FUNCTION public.platform_check_owner_grants() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT FROM public.projects p WHERE NOT EXISTS(
  SELECT FROM public.project_grants g WHERE g.project_id=p.id AND g.user_id=p.owner_user_id AND g.revoked_at IS NULL)) THEN
  RAISE EXCEPTION 'Project owner must retain an active grant' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER grants_owner_access AFTER INSERT OR UPDATE OR DELETE ON public.project_grants DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.platform_check_owner_grants();
CREATE CONSTRAINT TRIGGER projects_owner_access AFTER INSERT OR UPDATE ON public.projects DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.platform_check_owner_grants();
INSERT INTO public.schema_migrations(version) VALUES('002_project_permissions');
COMMIT;
