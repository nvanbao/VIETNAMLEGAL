-- VIETNAMLEGAL · Migration 0001: Lược đồ cơ sở dữ liệu công khai & nội bộ (KHÔNG chứa hồ sơ mật)
-- Thiết kế tối ưu hạn mức Supabase Free (500 MB DB):
--   - KHÔNG lưu tệp PDF/DOC trực tiếp trong PostgreSQL (chỉ lưu URL gốc + drive_file_id + SHA-256).
--   - CHƯA bật pgvector trước khi đo thực tế dung lượng text/index ở gate G04.
--   - Không dùng ON DELETE CASCADE lên lịch sử phiên bản đã công bố.

create extension if not exists pgcrypto;

-- Chuẩn hóa tiếng Việt không dấu thuần PostgreSQL (immutable -> dùng được trong generated column & GIN FTS)
create or replace function public.vn_unaccent_normalize(input text)
returns text
language sql
immutable
strict
as $$
  select trim(regexp_replace(
    translate(
      lower(input),
      'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ',
      'aaaaaaaaaaaaaaaaaeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyyd'
    ),
    '[^a-z0-9]+',
    ' ',
    'g'
  ));
$$;

-- 1. Người dùng nội bộ & vai trò (chỉ tài khoản do admin mời; không lưu hồ sơ mật)
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null default 'staff' check (role in ('staff', 'reviewer', 'admin')),
  organization_id text not null default 'default',
  status text not null default 'active' check (status in ('active', 'invited', 'revoked')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Lĩnh vực pháp luật
create table if not exists public.legal_fields (
  id text primary key,
  name text not null unique,
  parent_id text references public.legal_fields(id) on delete restrict,
  sort_order integer not null default 0
);

-- 3. Nguồn thu thập chính thức
create table if not exists public.sources (
  id text primary key,
  name text not null,
  url text not null unique,
  access_policy text not null default '',
  robots_summary text not null default '',
  enabled boolean not null default true,
  last_checked_at timestamptz,
  created_at timestamptz not null default now()
);

-- 4. Tệp gốc công khai (PDF ký số lưu trên Google Drive khách hàng hoặc giữ liên kết nguồn)
create table if not exists public.source_files (
  id uuid primary key default gen_random_uuid(),
  source_id text not null references public.sources(id) on delete restrict,
  original_url text not null,
  drive_file_id text,
  sha256 text not null,
  mime text not null default 'application/pdf',
  size_bytes bigint,
  needs_ocr boolean not null default false,
  fetched_at timestamptz not null default now(),
  unique (source_id, sha256)
);

-- 5. Định danh văn bản pháp luật
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  title text not null,
  type text not null,
  issuer text not null,
  signer text not null default '',
  issued_at date,
  effective_at date,
  search_normalized text generated always as (
    public.vn_unaccent_normalize(number || ' ' || title || ' ' || issuer || ' ' || type)
  ) stored,
  search_tsv tsvector generated always as (
    to_tsvector('simple', public.vn_unaccent_normalize(number || ' ' || title || ' ' || issuer || ' ' || type))
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_documents_search_tsv on public.documents using gin (search_tsv);
create index if not exists idx_documents_issued_at on public.documents (issued_at desc);
create index if not exists idx_documents_type on public.documents (type);
create index if not exists idx_documents_issuer on public.documents (issuer);

-- 6. Quan hệ N:N văn bản <-> lĩnh vực
create table if not exists public.document_fields (
  document_id uuid not null references public.documents(id) on delete restrict,
  field_id text not null references public.legal_fields(id) on delete restrict,
  primary key (document_id, field_id)
);

-- 7. Phiên bản bất biến của văn bản
create table if not exists public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete restrict,
  version_no integer not null check (version_no >= 1),
  source_file_id uuid references public.source_files(id) on delete restrict,
  source_url text not null default '',
  content_hash text not null,
  review_status text not null default 'pending_review'
    check (review_status in ('draft', 'pending_review', 'pending_verification', 'published', 'rejected')),
  effective_status text not null default 'CHƯA XÁC MINH HIỆU LỰC',
  missing_reasons jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  unique (document_id, version_no),
  unique (document_id, content_hash)
);

create index if not exists idx_doc_versions_status on public.document_versions (review_status, created_at desc);

-- Chặn xóa phiên bản đã công bố (bảo toàn lịch sử pháp luật bất biến)
create or replace function public.prevent_delete_published_version()
returns trigger
language plpgsql
as $$
begin
  if old.review_status = 'published' then
    raise exception 'Không được phép xóa phiên bản văn bản đã công bố (immutable history).';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_prevent_delete_published_version on public.document_versions;
create trigger trg_prevent_delete_published_version
  before delete on public.document_versions
  for each row execute function public.prevent_delete_published_version();

-- 8. Cây điều khoản (Phần, Chương, Mục, Điều, Khoản, Điểm)
create table if not exists public.provisions (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.document_versions(id) on delete restrict,
  parent_id uuid references public.provisions(id) on delete restrict,
  provision_key text not null,
  kind text not null check (kind in ('part', 'chapter', 'section', 'article', 'clause', 'point')),
  label text not null,
  text_content text not null,
  ordinal integer not null default 0,
  search_tsv tsvector generated always as (
    to_tsvector('simple', public.vn_unaccent_normalize(label || ' ' || text_content))
  ) stored,
  unique (version_id, provision_key)
);

create index if not exists idx_provisions_version on public.provisions (version_id, ordinal);
create index if not exists idx_provisions_tsv on public.provisions using gin (search_tsv);

-- 9. Quan hệ pháp lý (8 loại chuẩn nghiệp vụ Việt Nam)
create table if not exists public.relations (
  id uuid primary key default gen_random_uuid(),
  from_document_id uuid not null references public.documents(id) on delete restrict,
  to_document_id uuid not null references public.documents(id) on delete restrict,
  type text not null check (type in ('replaces', 'amends', 'supplements', 'repeals', 'guides', 'references', 'consolidates', 'transition')),
  evidence_provision_id uuid references public.provisions(id) on delete restrict,
  scope text not null default 'partial' check (scope in ('whole', 'partial')),
  affected_target text not null default '',
  legal_basis text not null default '',
  effective_at date,
  review_status text not null default 'pending_review'
    check (review_status in ('draft', 'pending_review', 'published', 'rejected')),
  created_at timestamptz not null default now()
);

-- 10. Trạng thái hiệu lực (tách khỏi diff câu chữ)
create table if not exists public.effectiveness (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete restrict,
  provision_id uuid references public.provisions(id) on delete restrict,
  status text not null default 'CHƯA XÁC MINH HIỆU LỰC',
  valid_from date,
  valid_to date,
  evidence text not null default '',
  reviewed_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 11. Nhật ký kiểm duyệt
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.document_versions(id) on delete restrict,
  reviewer_id uuid not null references auth.users(id) on delete restrict,
  decision text not null check (decision in ('published', 'rejected')),
  effective_status text not null default 'CHƯA XÁC MINH HIỆU LỰC',
  evidence text not null default '',
  created_at timestamptz not null default now()
);

-- 12. Tác vụ thu thập tự động hằng ngày
create table if not exists public.ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  source_id text not null references public.sources(id) on delete restrict,
  cursor text,
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  attempt integer not null default 0,
  error_code text,
  error_message text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

-- 13. Dữ liệu cá nhân hóa công khai (không chứa hồ sơ mật)
create table if not exists public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  public_note text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, document_id)
);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  field_id text references public.legal_fields(id) on delete cascade,
  document_id uuid references public.documents(id) on delete cascade,
  in_app_enabled boolean not null default true,
  email_opt_in boolean not null default false,
  created_at timestamptz not null default now()
);

-- 14. Thông báo web & email (chống gửi trùng bằng unique (user_id, event_key))
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_key text not null,
  channel text not null check (channel in ('in_app', 'email')),
  title text not null,
  body text not null,
  delivery_status text not null default 'pending' check (delivery_status in ('pending', 'sent', 'failed', 'skipped_opt_out')),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, event_key)
);

-- 15. Theo dõi hạn mức AI công khai (TUYỆT ĐỐI không lưu nội dung prompt mật)
create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  model text not null,
  prompt_tokens integer not null default 0,
  output_tokens integer not null default 0,
  outcome text not null check (outcome in ('ok', 'quota_exceeded', 'unverified_citation', 'error')),
  created_at timestamptz not null default now()
);

-- 16. Nhật ký kiểm toán, sao lưu & cấu hình hệ thống (không lưu secret thô)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.backup_records (
  id uuid primary key default gen_random_uuid(),
  drive_file_id text,
  sha256 text not null,
  size_bytes bigint,
  status text not null check (status in ('completed', 'failed', 'verified_restore')),
  created_at timestamptz not null default now()
);

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Dữ liệu danh mục lĩnh vực & nguồn khởi tạo (idempotent)
insert into public.legal_fields (id, name, sort_order) values
  ('dan-su', 'Dân sự', 1),
  ('xay-dung', 'Xây dựng', 2),
  ('moi-truong', 'Môi trường', 3),
  ('dau-tu-dat-dai', 'Đầu tư - Đất đai - Tài chính', 4),
  ('xa-hoi-khcn', 'Xã hội - Khoa học - Công nghệ', 5),
  ('khac', 'Hành chính - Khác', 99)
on conflict (id) do nothing;

insert into public.sources (id, name, url, access_policy, robots_summary) values
  ('vanban-chinhphu', 'Cổng TTĐT Chính phủ', 'https://vanban.chinhphu.vn/', 'Khoản 2 Điều 15 Luật SHTT (VBQPPL công khai)', 'Allow: /'),
  ('congbao-chinhphu', 'Công báo Chính phủ', 'https://congbao.chinhphu.vn/', 'Khoản 2 Điều 15 Luật SHTT', 'Allow: /'),
  ('vbpl-moj', 'CSDLQG về VBPL (Bộ Tư pháp)', 'https://vbpl.vn/', 'Cần tuân thủ robots.txt', 'Allow: /; Disallow: /api/, /Pages/')
on conflict (id) do nothing;
