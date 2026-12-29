-- FoodBridge PostgreSQL Schema for Supabase
-- Run this script once in: Supabase Dashboard -> SQL Editor -> New Query -> Run

create table if not exists public.users (
  id text primary key,
  name text not null,
  email text not null unique,
  password text not null,
  role text not null check (role in ('donor', 'recipient', 'volunteer', 'recycler', 'admin')),
  district text not null default 'Colombo',
  contact_number text not null default '',
  verification_status text not null default 'pending' check (verification_status in ('pending', 'verified', 'rejected')),
  status text not null default 'active' check (status in ('active', 'suspended')),
  organization_id text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.organizations (
  id text primary key,
  name text not null,
  type text not null check (type in ('ngo', 'charity', 'shelter', 'recycler', 'composting_facility', 'waste_management')),
  registration_info text not null default '',
  district text not null default 'Colombo',
  city text,
  area text,
  address text,
  capacity_kg numeric not null default 0,
  reserved_kg numeric not null default 0,
  service_districts jsonb not null default '[]'::jsonb,
  storage_conditions jsonb not null default '[]'::jsonb,
  food_types jsonb not null default '[]'::jsonb,
  material_types_handled jsonb not null default '[]'::jsonb,
  location jsonb,
  accepting boolean not null default true,
  verification_status text not null default 'pending' check (verification_status in ('pending', 'verified', 'rejected')),
  verification_remarks text not null default '',
  verified_at timestamptz,
  verified_by text,
  linked_user text not null references public.users(id) on delete cascade,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.donations (
  id text primary key,
  donor text not null references public.users(id) on delete cascade,
  food_type text not null,
  quantity text not null,
  quantity_value numeric,
  quantity_unit text,
  prepared_time text not null,
  available_time text not null,
  storage_condition text not null check (storage_condition in ('refrigerated', 'room_temperature', 'frozen')),
  pickup_deadline text not null,
  district text not null,
  city text,
  area text,
  address text,
  location jsonb,
  special_instructions text,
  photo text,
  status text not null default 'posted',
  matched_recipient text,
  completed_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.waste_requests (
  id text primary key,
  donor text not null references public.users(id) on delete cascade,
  waste_category text not null check (waste_category in ('plastic', 'glass', 'paper', 'metal', 'organic', 'non_recyclable')),
  quantity text not null,
  quantity_value numeric,
  quantity_unit text,
  district text not null,
  city text,
  area text,
  address text,
  location jsonb,
  available_time text not null,
  pickup_deadline text not null,
  special_instructions text,
  photo text,
  status text not null default 'posted',
  matched_collector text,
  processing_outcome text check (processing_outcome in ('recycled', 'composted', 'disposed', 'rejected') or processing_outcome is null),
  processing_notes text not null default '',
  completed_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pickups (
  id text primary key,
  donation_id text,
  waste_request_id text,
  volunteer text,
  receiving_organization text not null,
  active boolean not null default true,
  reserved_kg numeric not null default 0,
  status_pipeline text not null default 'matched',
  status_history jsonb not null default '[]'::jsonb,
  route_location jsonb,
  location_updated_at timestamptz,
  processing_outcome text check (processing_outcome in ('recycled', 'composted', 'disposed', 'rejected') or processing_outcome is null),
  processing_notes text not null default '',
  receipt_notes text not null default '',
  completion_confirmed_at timestamptz,
  source_snapshot jsonb,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id text primary key,
  recipient_user text not null references public.users(id) on delete cascade,
  message text not null,
  related_type text not null check (related_type in ('organization', 'donation', 'waste', 'pickup', 'system')),
  related_id text,
  read_status boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.impact_records (
  id text primary key,
  meals_rescued numeric not null default 0,
  kg_recycled jsonb not null default '{"plastic":0,"glass":0,"paper":0,"metal":0}'::jsonb,
  kg_organic_diverted numeric not null default 0,
  districts_covered jsonb not null default '[]'::jsonb,
  period text not null unique,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.complaints (
  id text primary key,
  reporter text not null references public.users(id) on delete cascade,
  subject text not null,
  description text not null,
  related_type text not null default 'general',
  related_id text,
  status text not null default 'open' check (status in ('open', 'investigating', 'resolved', 'dismissed')),
  history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Helpful indexes
create index if not exists idx_users_role on public.users(role);
create index if not exists idx_organizations_district on public.organizations(district);
create index if not exists idx_donations_status_district on public.donations(status, district);
create index if not exists idx_waste_requests_status_district on public.waste_requests(status, district);
create index if not exists idx_pickups_pipeline on public.pickups(status_pipeline);
create index if not exists idx_notifications_recipient on public.notifications(recipient_user, read_status);

-- Lock down all tables with Row Level Security.
-- The Express backend connects via SUPABASE_SERVICE_ROLE_KEY (server-side only),
-- preventing direct public browser access to user credentials or personal data.
alter table public.users enable row level security;
alter table public.organizations enable row level security;
alter table public.donations enable row level security;
alter table public.waste_requests enable row level security;
alter table public.pickups enable row level security;
alter table public.notifications enable row level security;
alter table public.impact_records enable row level security;
alter table public.complaints enable row level security;
