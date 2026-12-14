-- DADOS LOCAIS de tests/sql/games_library.run.sh: um jogo ANTIGO criado antes de 20261228120000
-- (deve continuar igual: versão 1, sem idioma, privado). NUNCA executar no Supabase de produção.
\set QUIET on
insert into auth.users (id, email, created_at)
  select md5('bloom-gl-' || x)::uuid, x || '@games-library.test', now() - interval '90 days'
    from unnest(array['a', 'b', 'adm']) x on conflict do nothing;
insert into public.profiles (id, full_name)
  select md5('bloom-gl-' || x)::uuid, n from (values ('a', 'Ana Autora'), ('b', 'Bruno Leitor'), ('adm', 'Admin')) v(x, n)
  on conflict (id) do update set full_name = excluded.full_name;
insert into public.interactive_games (id, teacher_id, kind, title, content, status)
values ('00000000-0000-0000-0000-00000000a0a0', md5('bloom-gl-a')::uuid, 'wheel', 'Legacy wheel',
        '{"items":[{"id":"i1","text":"one"},{"id":"i2","text":"two"}]}', 'ready')
on conflict do nothing;
