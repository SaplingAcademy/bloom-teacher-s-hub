-- ============================================================================
-- DADOS LOCAIS para tests/sql/account_deletion.test.sql (antes da migration)
-- NUNCA executar no Supabase de produção. Use tests/sql/account_deletion.run.sh.
--   d1 professora que vai excluir a conta: alunos, aula, plano, post, avaliação publicada,
--      arquivos, acesso de aluno (conta s9), assinatura ativa (subs_d1) e sandbox antiga
--   b1 outra professora (da cadeia do portal): dados que precisam continuar intactos
--   f1 professora com dado que a cascata não consegue apagar (simula falha parcial)
--   a9 professora com checkout pendente ANTIGO (30 dias): a idade nunca libera a exclusão
-- ============================================================================
\set QUIET on
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'dora@prof.test'),
  ('00000000-0000-0000-0000-0000000000f1', 'fabi@prof.test'),
  ('00000000-0000-0000-0000-0000000000a9', 'pia@prof.test');
insert into public.students (id, teacher_id, full_name) values
  ('00000000-0000-0000-0000-0000000005d1', '00000000-0000-0000-0000-0000000000d1', 'Aluno da Dora'),
  ('00000000-0000-0000-0000-0000000005d2', '00000000-0000-0000-0000-0000000000d1', 'Outro aluno da Dora');
insert into public.calendar_events (id, teacher_id, student_id, date, start_time, end_time) values
  ('00000000-0000-0000-0000-000000000ed1', '00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000005d1', current_date, '10:00', '11:00');
insert into public.lesson_plans (teacher_id, event_id, content) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-000000000ed1', 'Plano da Dora');
insert into public.community_posts (teacher_id, body) values ('00000000-0000-0000-0000-0000000000d1', 'Post da Dora');
insert into public.invoices (teacher_id, student_id, amount_cents) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000005d1', 9900);
insert into public.placement_templates (id, teacher_id, title) values
  ('00000000-0000-0000-0000-0000000007d1', '00000000-0000-0000-0000-0000000000d1', 'Teste da Dora');
update public.placement_templates set status = 'published' where id = '00000000-0000-0000-0000-0000000007d1';
insert into storage.objects (bucket_id, name, owner) values
  ('contracts', '00000000-0000-0000-0000-0000000000d1/c1/contrato.pdf', '00000000-0000-0000-0000-0000000000d1'),
  ('resources', 'd1/material.pdf', '00000000-0000-0000-0000-0000000000d1'),
  ('resources', 'b1/material-da-bia.pdf', '00000000-0000-0000-0000-0000000000b1');

-- acesso de aluno criado pela Dora (conta de aluno, como o servidor cria)
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e9', 'aluno.dora@aluno.test');
update auth.users set raw_app_meta_data = raw_app_meta_data || '{"bloom_account": "student"}'::jsonb, role = 'bloom_student'
 where id = '00000000-0000-0000-0000-0000000000e9';
insert into public.student_portal_accounts (teacher_id, student_id, email, user_id, status) values
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000005d1', 'aluno.dora@aluno.test',
   '00000000-0000-0000-0000-0000000000e9', 'active');
insert into storage.objects (bucket_id, name, owner) values
  ('resources', 'aluno/entrega.pdf', '00000000-0000-0000-0000-0000000000e9');

-- cobrança: assinatura ativa de produção + uma de Modo Teste já cancelada; Bia com histórico
insert into public.billing_subscriptions (id, teacher_id, dev_mode, provider_checkout_id, provider_subscription_id, method, amount_cents, status, current_period_end) values
  ('00000000-0000-0000-0000-00000000b0d1', '00000000-0000-0000-0000-0000000000d1', false, 'bill_d1', 'subs_d1', 'CARD', 8900, 'active', now() + interval '20 days'),
  ('00000000-0000-0000-0000-00000000b0d2', '00000000-0000-0000-0000-0000000000d1', true, 'bill_d1_dev', 'subs_d1_dev', 'CARD', 8900, 'cancelled', now() - interval '20 days'),
  ('00000000-0000-0000-0000-00000000b0b1', '00000000-0000-0000-0000-0000000000b1', false, 'bill_b1', 'subs_b1', 'CARD', 8900, 'active', now() + interval '20 days');
insert into public.billing_subscriptions (teacher_id, dev_mode, provider_checkout_id, method, amount_cents, status, created_at) values
  ('00000000-0000-0000-0000-0000000000a9', false, 'bill_p1', 'CARD', 8900, 'pending', now() - interval '30 days');
insert into storage.objects (bucket_id, name, owner) values
  ('resources', 'f1/arquivo-da-fabi.pdf', '00000000-0000-0000-0000-0000000000f1');

-- dado que bloqueia a cascata (FK RESTRICT em tabela de produção desconhecida)
create table public.zz_restrict_child (id serial primary key,
  teacher_id uuid not null references public.profiles(id) on delete restrict);
insert into public.bloom_write_gate_exemptions (table_name, reason) values ('zz_restrict_child', 'teste local');
insert into public.zz_restrict_child (teacher_id) values ('00000000-0000-0000-0000-0000000000f1');

-- reservas de checkout (20261214120000 fora desta cadeia): mesma forma mínima, só para o teste
create table if not exists public.billing_checkout_leases (
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  dev_mode boolean not null, lease_token uuid not null, expires_at timestamptz not null,
  created_at timestamptz not null default now(), primary key (teacher_id, dev_mode));
insert into public.bloom_write_gate_exemptions (table_name, reason) values ('billing_checkout_leases', 'teste local')
on conflict (table_name) do nothing;
