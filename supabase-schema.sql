-- Gyansai Maths IIT Center — Free Supabase PostgreSQL + Storage Schema
-- Run this entire script ONCE in Supabase Dashboard -> SQL Editor -> New Query -> Run.
-- Safe to re-run (idempotent).

-- 1. Exam Folders
create table if not exists public.portal_folders (
  id text primary key,
  name text not null,
  description text default '',
  category text default 'JEE Mains',
  target_class text default '11th',
  color text default 'blue',
  exam_count integer default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Exam Papers
create table if not exists public.portal_exams (
  id text primary key,
  code text not null,
  code_lower text not null,
  title text not null,
  folder_id text default '',
  folder_name text default '',
  target_class text not null default '11th',
  exam_category text default 'JEE Mains',
  duration_minutes integer not null default 60,
  total_marks integer not null default 0,
  positive_marks integer not null default 4,
  negative_marks integer not null default -1,
  pass_percentage integer not null default 35,
  status text not null default 'Live',
  is_public boolean not null default true,
  question_ids jsonb not null default '[]'::jsonb,
  instructions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_portal_exams_code_lower on public.portal_exams (code_lower);
create index if not exists idx_portal_exams_public on public.portal_exams (is_public);

-- 3. Exam Questions (supports fast Supabase Storage CDN image URLs + fallback data URLs)
create table if not exists public.portal_exam_questions (
  id text primary key,
  exam_id text not null references public.portal_exams(id) on delete cascade,
  order_index integer not null default 0,
  code text not null,
  subject text not null default 'Mathematics',
  chapter text default 'General',
  topic text default 'General',
  type text not null default 'single_choice',
  question_type text not null default 'text',
  difficulty text default 'Moderate',
  target_class text default '11th',
  folder_id text default '',
  folder_name text default '',
  tag text default 'JEE Mains',
  question_text text default '',
  question_image_url text default '',
  question_image_path text default '',
  formula_note text default '',
  options jsonb not null default '[]'::jsonb,
  correct_answer text not null default 'A',
  marks integer not null default 4,
  negative_marks integer not null default -1,
  explanation text default '',
  is_public boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_portal_exam_questions_exam_order
  on public.portal_exam_questions (exam_id, order_index);

-- 4. Public Student Quick-Join Registrations
create table if not exists public.portal_registrations (
  id text primary key,
  exam_id text not null,
  exam_title text default '',
  name text not null,
  phone text not null,
  target_class text not null default '11th',
  college_name text default 'Open Candidate',
  roll_no text default '',
  submitted_at timestamptz not null default now()
);

create index if not exists idx_portal_registrations_submitted
  on public.portal_registrations (submitted_at desc);

-- 5. Student CBT Exam Attempts & Scores
create table if not exists public.portal_attempts (
  id text primary key,
  exam_id text not null,
  exam_title text not null,
  exam_code text default '',
  student_id text default '',
  student_name text not null,
  student_roll_no text default '',
  student_phone text default '',
  student_college text default '',
  total_score double precision not null default 0,
  max_score double precision not null default 0,
  percentage double precision not null default 0,
  accuracy double precision not null default 0,
  correct_count integer not null default 0,
  incorrect_count integer not null default 0,
  unattempted_count integer not null default 0,
  time_taken_minutes integer not null default 1,
  status text not null default 'Evaluated',
  submitted_at timestamptz not null default now()
);

create index if not exists idx_portal_attempts_submitted
  on public.portal_attempts (submitted_at desc);

-- 5b. Cloud Sync Config & Public Portal Catalog (hashed admin passcode + synced settings/courses/test series)
create table if not exists public.portal_cloud_config (
  id text primary key,
  is_public boolean not null default false,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 5c. Admin Cloud Storage Vault Metadata (1 TB quota tracking for PDFs, Notes, Question Papers, Media & Backups)
create table if not exists public.portal_storage_files (
  id text primary key,
  name text not null,
  folder text not null default 'General',
  category text not null default 'Documents',
  mime_type text not null default 'application/octet-stream',
  size_bytes bigint not null default 0,
  storage_bucket text not null default 'admin-vault',
  object_path text not null,
  public_url text not null default '',
  uploaded_by text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_portal_storage_files_created
  on public.portal_storage_files (created_at desc);

-- 6. Enable Row Level Security (Deny direct anon table access; all access goes securely through /api/cloud-sync)
alter table public.portal_folders enable row level security;
alter table public.portal_exams enable row level security;
alter table public.portal_exam_questions enable row level security;
alter table public.portal_registrations enable row level security;
alter table public.portal_attempts enable row level security;
alter table public.portal_cloud_config enable row level security;
alter table public.portal_storage_files enable row level security;

-- Explicitly grant server-side service_role access (required on newer Supabase Postgres projects for sb_secret_* keys)
grant usage on schema public to service_role;
grant all on table
  public.portal_folders,
  public.portal_exams,
  public.portal_exam_questions,
  public.portal_registrations,
  public.portal_attempts,
  public.portal_cloud_config,
  public.portal_storage_files
to service_role;

-- 7. Create Public Storage Bucket for Exam Question Images
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'exam-images',
  'exam-images',
  true,
  5242880,
  array['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = true,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];

-- Allow public read-only viewing of uploaded question images via CDN URL
drop policy if exists "Public read exam-images" on storage.objects;
create policy "Public read exam-images"
  on storage.objects
  for select
  using (bucket_id = 'exam-images');

-- 8. Create Admin Cloud Storage Vault Bucket (supports 1 TB storage tier on Supabase Pro/Enterprise)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'admin-vault',
  'admin-vault',
  true,
  52428800,
  array[
    'image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif',
    'application/pdf',
    'text/plain', 'text/csv',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip', 'application/x-zip-compressed',
    'video/mp4', 'video/webm',
    'audio/mpeg', 'audio/mp4', 'audio/wav'
  ]
)
on conflict (id) do update
set public = true,
    file_size_limit = 52428800;

drop policy if exists "Public read admin-vault" on storage.objects;
create policy "Public read admin-vault"
  on storage.objects
  for select
  using (bucket_id = 'admin-vault');

