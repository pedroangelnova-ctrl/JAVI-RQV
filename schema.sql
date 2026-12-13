create table users (
  id uuid primary key default gen_random_uuid(),
  username text unique not null,
  name text not null,
  key_hash text not null,
  created_at timestamptz default now()
);
create table movements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  description text default '',
  amount numeric(12,2) not null,
  status text not null default 'pending' check (status in ('pending','ok','error')),
  image text,
  created_at timestamptz default now()
);
-- Sin políticas: solo el servidor (service_role) puede leer y escribir
alter table users enable row level security;
alter table movements enable row level security;
