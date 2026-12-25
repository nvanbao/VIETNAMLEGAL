-- VIETNAMLEGAL · Migration 0002: Row Level Security (RLS) & RPC kiểm duyệt an toàn
-- Bao phủ kiểm soát truy cập:
--   - T01: Người ngoài (anon) không đọc được dữ liệu nội bộ.
--   - T02: User A không đọc/sửa được bookmark, subscription, notification của User B.
--   - T03: Nhân viên (staff) bị từ chối khi gọi publish hoặc ghi reviews.
--   - T10: Bản nháp / chờ duyệt không hiển thị cho tài khoản staff.

-- Helper kiểm tra tài khoản còn hoạt động (thu hồi status='revoked' có hiệu lực ngay)
create or replace function public.is_active_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where user_id = auth.uid() and status = 'active'
  );
$$;

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles
  where user_id = auth.uid() and status = 'active'
  limit 1;
$$;

-- Bật RLS trên TẤT CẢ bảng trong schema public
alter table public.profiles enable row level security;
alter table public.legal_fields enable row level security;
alter table public.sources enable row level security;
alter table public.source_files enable row level security;
alter table public.documents enable row level security;
alter table public.document_fields enable row level security;
alter table public.document_versions enable row level security;
alter table public.provisions enable row level security;
alter table public.relations enable row level security;
alter table public.effectiveness enable row level security;
alter table public.reviews enable row level security;
alter table public.ingestion_jobs enable row level security;
alter table public.bookmarks enable row level security;
alter table public.subscriptions enable row level security;
alter table public.notifications enable row level security;
alter table public.ai_usage enable row level security;
alter table public.audit_logs enable row level security;
alter table public.backup_records enable row level security;
alter table public.app_settings enable row level security;

-- profiles
create policy "profiles_read_own_or_admin" on public.profiles
  for select using (auth.uid() = user_id or public.current_user_role() = 'admin');
create policy "profiles_admin_manage" on public.profiles
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

-- legal_fields (thành viên active đọc được)
create policy "legal_fields_read_active" on public.legal_fields
  for select using (public.is_active_member());
create policy "legal_fields_admin_write" on public.legal_fields
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

-- sources & source_files
create policy "sources_read_active" on public.sources
  for select using (public.is_active_member());
create policy "sources_admin_write" on public.sources
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "source_files_read_active" on public.source_files
  for select using (public.is_active_member());
create policy "source_files_admin_write" on public.source_files
  for all using (public.current_user_role() in ('reviewer', 'admin'))
  with check (public.current_user_role() in ('reviewer', 'admin'));

-- documents: staff chỉ thấy văn bản có ít nhất 1 phiên bản published (T10)
create policy "documents_read_published_or_reviewer" on public.documents
  for select using (
    public.is_active_member() and (
      public.current_user_role() in ('reviewer', 'admin')
      or exists (
        select 1 from public.document_versions v
        where v.document_id = documents.id and v.review_status = 'published'
      )
    )
  );
create policy "documents_admin_reviewer_write" on public.documents
  for all using (public.current_user_role() in ('reviewer', 'admin'))
  with check (public.current_user_role() in ('reviewer', 'admin'));

create policy "document_fields_read_active" on public.document_fields
  for select using (public.is_active_member());
create policy "document_fields_admin_reviewer_write" on public.document_fields
  for all using (public.current_user_role() in ('reviewer', 'admin'))
  with check (public.current_user_role() in ('reviewer', 'admin'));

-- document_versions: chặn triệt để bản nháp/chờ duyệt đối với staff (T10)
create policy "versions_read_policy" on public.document_versions
  for select using (
    public.is_active_member() and (
      review_status = 'published'
      or public.current_user_role() in ('reviewer', 'admin')
    )
  );
create policy "versions_reviewer_admin_insert" on public.document_versions
  for insert with check (public.current_user_role() in ('reviewer', 'admin'));
-- Chỉ sửa qua RPC publish_document_version (tránh sửa trực tiếp tùy tiện)

-- provisions: chỉ đọc điều khoản thuộc phiên bản published đối với staff
create policy "provisions_read_policy" on public.provisions
  for select using (
    public.is_active_member() and exists (
      select 1 from public.document_versions v
      where v.id = provisions.version_id
        and (v.review_status = 'published' or public.current_user_role() in ('reviewer', 'admin'))
    )
  );
create policy "provisions_reviewer_admin_write" on public.provisions
  for all using (public.current_user_role() in ('reviewer', 'admin'))
  with check (public.current_user_role() in ('reviewer', 'admin'));

-- relations & effectiveness
create policy "relations_read_policy" on public.relations
  for select using (
    public.is_active_member() and (
      review_status = 'published' or public.current_user_role() in ('reviewer', 'admin')
    )
  );
create policy "relations_reviewer_admin_write" on public.relations
  for all using (public.current_user_role() in ('reviewer', 'admin'))
  with check (public.current_user_role() in ('reviewer', 'admin'));

create policy "effectiveness_read_active" on public.effectiveness
  for select using (public.is_active_member());
create policy "effectiveness_reviewer_admin_write" on public.effectiveness
  for all using (public.current_user_role() in ('reviewer', 'admin'))
  with check (public.current_user_role() in ('reviewer', 'admin'));

-- reviews (T03: chỉ reviewer/admin)
create policy "reviews_read_reviewer_admin" on public.reviews
  for select using (public.current_user_role() in ('reviewer', 'admin'));
create policy "reviews_insert_reviewer_admin" on public.reviews
  for insert with check (
    public.current_user_role() in ('reviewer', 'admin') and reviewer_id = auth.uid()
  );

-- ingestion_jobs, audit_logs, backup_records, app_settings
create policy "jobs_admin_only" on public.ingestion_jobs
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "audit_logs_admin_read" on public.audit_logs
  for select using (public.current_user_role() = 'admin');

create policy "backup_records_admin_only" on public.backup_records
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

create policy "app_settings_admin_only" on public.app_settings
  for all using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

-- Dữ liệu cá nhân hóa: cô lập theo auth.uid() = user_id (chặn IDOR T02)
create policy "bookmarks_owner_only" on public.bookmarks
  for all using (public.is_active_member() and auth.uid() = user_id)
  with check (public.is_active_member() and auth.uid() = user_id);

create policy "subscriptions_owner_only" on public.subscriptions
  for all using (public.is_active_member() and auth.uid() = user_id)
  with check (public.is_active_member() and auth.uid() = user_id);

create policy "notifications_owner_read_update" on public.notifications
  for select using (public.is_active_member() and auth.uid() = user_id);
create policy "notifications_owner_mark_read" on public.notifications
  for update using (public.is_active_member() and auth.uid() = user_id)
  with check (public.is_active_member() and auth.uid() = user_id);

create policy "ai_usage_owner_or_admin" on public.ai_usage
  for select using (auth.uid() = user_id or public.current_user_role() = 'admin');

-- RPC nguyên tử để kiểm duyệt & công bố phiên bản văn bản (T03)
create or replace function public.publish_document_version(
  p_version_id uuid,
  p_decision text,
  p_effective_status text default 'CHƯA XÁC MINH HIỆU LỰC',
  p_legal_basis text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_row public.document_versions%rowtype;
begin
  v_role := public.current_user_role();
  if v_role is null or v_role not in ('reviewer', 'admin') then
    raise exception 'FORBIDDEN: Chỉ kiểm duyệt viên hoặc quản trị viên mới có quyền duyệt/công bố.';
  end if;

  if p_decision not in ('published', 'rejected') then
    raise exception 'INVALID_DECISION: Quyết định phải là published hoặc rejected.';
  end if;

  select * into v_row from public.document_versions where id = p_version_id for update;
  if not found then
    raise exception 'NOT_FOUND: Không tìm thấy phiên bản văn bản.';
  end if;

  if p_decision = 'published' and coalesce(trim(v_row.source_url), '') = '' then
    raise exception 'MISSING_SOURCE: Không thể công bố bản ghi thiếu đường dẫn nguồn chính thức.';
  end if;

  if p_decision = 'published'
     and p_effective_status <> 'CHƯA XÁC MINH HIỆU LỰC'
     and coalesce(trim(p_legal_basis), '') = '' then
    raise exception 'MISSING_BASIS: Khi kết luận hiệu lực phải ghi rõ căn cứ điều khoản.';
  end if;

  update public.document_versions
  set
    review_status = p_decision,
    effective_status = case when p_decision = 'published' then p_effective_status else effective_status end,
    published_at = case when p_decision = 'published' then now() else published_at end
  where id = p_version_id;

  insert into public.reviews (version_id, reviewer_id, decision, effective_status, evidence)
  values (p_version_id, auth.uid(), p_decision, p_effective_status, coalesce(p_legal_basis, ''));

  insert into public.audit_logs (actor_id, action, entity_type, entity_id, metadata)
  values (
    auth.uid(),
    case when p_decision = 'published' then 'REVIEW_PUBLISHED' else 'REVIEW_REJECTED' end,
    'document_version',
    p_version_id::text,
    jsonb_build_object('effective_status', p_effective_status)
  );

  return jsonb_build_object('version_id', p_version_id, 'review_status', p_decision);
end;
$$;

revoke all on function public.publish_document_version(uuid, text, text, text) from public;
grant execute on function public.publish_document_version(uuid, text, text, text) to authenticated;

-- Cấp quyền tầng SQL tường minh (tương thích cả khi tắt "Grant API access to new tables automatically")
-- Lưu ý: mọi bảng đều đã bật RLS ở trên nên quyền thực tế vẫn do chính sách RLS quyết định.
grant usage on schema public to authenticated, service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all privileges on all tables in schema public from anon;
