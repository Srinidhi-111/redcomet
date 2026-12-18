create table payments (
  id bigint generated always as identity primary key,
  time timestamp not null,
  amount numeric not null,
  receiver text not null,
  category text not null
);

create table alerts (
  id bigint generated always as identity primary key,
  time timestamp not null,
  amount numeric not null,
  receiver text not null,
  category text not null,
  score int not null,
  level text not null,
  reasons jsonb not null,
  status text not null default 'held'
);

-- Block public access. Only our backend, using the secret key, can read and write.
alter table payments enable row level security;
alter table alerts enable row level security;
