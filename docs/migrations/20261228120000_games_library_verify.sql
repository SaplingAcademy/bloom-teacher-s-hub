-- Bloom — Biblioteca de jogos (20261228120000) — VERIFICAÇÃO (somente leitura, uma consulta).
-- Todas as linhas devem ter ok = true. Não mostra dados de professores.
with chk(ordem, item, ok) as (
  values
  (1, 'colunas de blueprint/biblioteca em interactive_games',
   (select count(*) = 13 from information_schema.columns where table_schema = 'public' and table_name = 'interactive_games'
     and column_name in ('schema_version', 'engine_version', 'language', 'level', 'audience', 'theme', 'tags', 'visibility',
                         'published_at', 'source_game_id', 'source_teacher_id', 'moderation_removed_at', 'search'))),
  (2, 'gatilho de publicação/autoria/moderação ativo',
   exists (select 1 from pg_trigger where tgname = 'interactive_games_library_guard' and not tgisinternal)),
  (3, 'RLS de interactive_games continua só do próprio professor (nenhuma política nova)',
   (select count(*) = 4 from pg_policies where schemaname = 'public' and tablename = 'interactive_games'
     and permissive = 'PERMISSIVE')),
  (4, 'favoritos e denúncias com RLS',
   (select bool_and(c.relrowsecurity) and count(*) = 2 from pg_class c
     where c.oid in (to_regclass('public.game_library_favorites'), to_regclass('public.game_library_reports')))),
  (5, 'favoritos e denúncias protegidos pelo bloqueio de gravação (3 gatilhos cada)',
   (select count(*) = 6 from pg_trigger where not tgisinternal and tgname like 'bloom_write_gate_%'
     and tgrelid in (to_regclass('public.game_library_favorites'), to_regclass('public.game_library_reports')))),
  (6, 'favoritos e denúncias isolados do Bloom Student',
   (select count(*) = 2 from pg_policies where schemaname = 'public' and policyname = 'bloom_student_deny'
     and tablename in ('game_library_favorites', 'game_library_reports'))),
  (7, 'RPCs executáveis só por authenticated (anon não)',
   (select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'))
      from unnest(array['public.game_library_list(text, text, text, text, text, integer, integer)',
                        'public.game_library_get(uuid)', 'public.game_library_copy(uuid, text)',
                        'public.game_library_admin_reports()', 'public.game_library_admin_moderate(uuid, text, text)']::regprocedure[]) f)),
  (8, 'funções internas sem EXECUTE para clientes',
   (select bool_and(not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'))
      from unnest(array['public.game_library_assert_read()', 'public.interactive_games_library_guard()',
                        'public.game_library_publish_error(text, text, timestamptz, jsonb, jsonb)',
                        'public.interactive_game_preview_safe(text, jsonb)']::regprocedure[]) f)),
  (9, 'bloqueio de leitura: tabelas novas bloqueadas (ou 20261223 ainda não instalado)',
   to_regprocedure('public.bloom_read_gate_status()') is null
   or (select count(*) = 2 from pg_policies where schemaname = 'public' and policyname = 'bloom_read_gate'
        and tablename in ('game_library_favorites', 'game_library_reports'))),
  (10, 'bloqueio de leitura: nenhuma RPC não revisada (ou 20261223 ainda não instalado)',
   to_regprocedure('public.bloom_read_gate_rpc_review()') is null
   or not exists (select 1 from public.bloom_read_gate_rpc_review() r where r.signature like '%game\_library%')),
  (11, 'tabelas da biblioteca classificadas no bloqueio de gravação',
   not exists (select 1 from public.bloom_write_gate_unclassified() u where u.table_name like 'game\_library%')),
  (12, 'Bloom Student sem acesso a funções novas',
   to_regprocedure('public.bloom_student_exposure()') is null or not exists (select 1 from public.bloom_student_exposure())),
  (13, 'nenhum jogo publicado inválido (pronto, idioma, sem retirada)',
   not exists (select 1 from public.interactive_games where visibility = 'published'
                and (status <> 'ready' or language is null or moderation_removed_at is not null)))
)
select ordem, item, ok from chk order by ordem;
