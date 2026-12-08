-- Company admin (S2.4b): adding a member by email.
--
-- app_user is global, and rcms_app can only see users who already belong to
-- the current tenant. Inviting someone who belongs to another company would
-- otherwise hit the unique email index blindly. This function finds or creates
-- the user and returns only the id; it reveals no name or other company.
-- It runs with the owner's rights, only inside withTenant() (app.tenant_id set).
CREATE FUNCTION rcms.ensure_app_user(p_id uuid, p_email text, p_full_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_archived timestamptz;
  v_email text := lower(trim(p_email));
BEGIN
  IF nullif(current_setting('app.tenant_id', true), '') IS NULL THEN
    RAISE EXCEPTION 'ensure_app_user requires a tenant context';
  END IF;
  IF v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_email) > 320 THEN
    RAISE EXCEPTION 'invalid email' USING ERRCODE = '22023';
  END IF;
  SELECT id, archived_at INTO v_id, v_archived
    FROM rcms.app_user WHERE lower(email) = v_email;
  IF v_id IS NOT NULL THEN
    IF v_archived IS NOT NULL THEN
      RAISE EXCEPTION 'user archived' USING ERRCODE = 'P0001', HINT = 'user_archived';
    END IF;
    RETURN v_id;
  END IF;
  INSERT INTO rcms.app_user (id, email, full_name)
    VALUES (p_id, v_email, left(trim(p_full_name), 200))
    RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION rcms.ensure_app_user(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION rcms.ensure_app_user(uuid, text, text) TO rcms_app;
