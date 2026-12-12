-- ============================================================================
-- TESTES LOCAIS — Biblioteca de jogos (20261228120000). NUNCA executar no Supabase de produção.
-- Leituras/escritas como o PostgREST faz (papel + JWT simulados). a = autora, b = outro professor,
-- adm = super_admin (contas antigas, liberadas); ne = conta nova sem assinatura; tr = teste ativo.
-- ============================================================================
\set QUIET on
set client_min_messages = warning;
\pset tuples_only on
\pset format unaligned

create function pg_temp.expect(p_ok boolean, p_label text) returns text language sql as $$
  select case when coalesce(p_ok, false) then 'OK    ' else 'FAIL  ' end || p_label $$;
create function pg_temp.u(p text) returns uuid language sql as $$ select md5('bloom-gl-' || p)::uuid $$;
create function pg_temp.q(p_role text, p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then json_build_object('role', p_role)::text
         else json_build_object('sub', p_uid, 'role', p_role)::text end, true);
  perform set_config('role', p_role, true);
  execute p_sql into v;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(v, '<null>');
exception when others then
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return sqlstate || ':' || sqlerrm;
end $$;
-- variante que devolve o DETAIL do erro (códigos de publicação)
create function pg_temp.qd(p_uid uuid, p_sql text) returns text language plpgsql as $$
declare v text; d text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  execute p_sql into v;
  perform set_config('role', 'none', true);
  return coalesce(v, '<null>');
exception when others then
  get stacked diagnostics d = pg_exception_detail;
  perform set_config('role', 'none', true);
  return sqlstate || ':' || sqlerrm || ':' || coalesce(d, '');
end $$;
create function pg_temp.a(p text, p_sql text) returns text language sql as $$ select pg_temp.q('authenticated', pg_temp.u(p), p_sql) $$;
create function pg_temp.ev(p_id text, p_type text, p_checkout text, p_subs text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('event_id', p_id, 'event_type', p_type, 'dev_mode', false, 'occurred_at', now(),
    'checkout_id', p_checkout, 'subscription_id', p_subs, 'payload', '{}'::jsonb) || p_extra $$;

\o /dev/null
insert into auth.users (id, email, created_at)
  select pg_temp.u(x), x || '@games-library.test', now() from unnest(array['ne', 'tr']) x on conflict do nothing;
insert into public.profiles (id) select pg_temp.u(x) from unnest(array['ne', 'tr']) x on conflict do nothing;
update public.teacher_subscriptions set created_at = now() - interval '90 days'
 where teacher_id in (pg_temp.u('a'), pg_temp.u('b'), pg_temp.u('adm'));
insert into public.user_roles (user_id, role) values (pg_temp.u('adm'), 'super_admin') on conflict do nothing;
update public.billing_settings set require_subscription_since = now() - interval '1 hour',
       require_subscription_for_new_accounts = true, enforce_write_block = false, enforce_read_block = true;
select public.billing_register_checkout(pg_temp.u('tr'), 'bill_gltr', null, 'CARD', 8900, false, true);
select public.billing_apply_event(pg_temp.ev('gl_tr_trial', 'subscription.trial_started', 'bill_gltr', 'subs_gltr',
  jsonb_build_object('method', 'CARD', 'trial_ends_at', now() + interval '4 days', 'payment_amount_cents', 0)));
\o

\echo '--- 1. Jogos antigos e blueprint'
select pg_temp.expect((select schema_version = 1 and engine_version = 1 and language is null and visibility = 'private'
    and published_at is null and title = 'Legacy wheel' from public.interactive_games where id = '00000000-0000-0000-0000-00000000a0a0'),
  'Jogo antigo intacto: versão 1, sem idioma, privado');
select pg_temp.expect(pg_temp.a('a', $s$
  insert into public.interactive_games (id, kind, title, content, status, language, theme, tags, level, audience)
  values ('00000000-0000-0000-0000-000000000001', 'flashcards', 'Animals', '{"cards":[{"id":"c1","front":"Dog","back":"Cachorro"},{"id":"c2","front":"Cat","back":"Gato"}]}',
          'ready', 'en', 'animals', '{farm}', 'A1', 'kids') returning visibility $s$) = 'private', 'Autora cria jogo privado com idioma, tema, nível e tags');
select pg_temp.expect(pg_temp.a('a', $s$
  insert into public.interactive_games (id, kind, title, content, status, language) values
  ('00000000-0000-0000-0000-000000000002', 'wheel', 'Draft wheel', '{"items":[]}', 'draft', 'es'),
  ('00000000-0000-0000-0000-000000000003', 'wheel', 'No language', '{"items":[{"id":"x","text":"a"},{"id":"y","text":"b"}]}', 'ready', null),
  ('00000000-0000-0000-0000-000000000004', 'matching', 'Private image',
   '{"pairs":[{"id":"p1","term":"dog","match":"","image_url":"https://x.supabase.co/storage/v1/object/sign/contracts/a.png?token=abc"},{"id":"p2","term":"cat","match":"gato"}]}', 'ready', 'en')
  returning 1 $s$) = '1', 'Rascunho, jogo sem idioma e jogo com imagem assinada criados');
select pg_temp.expect(pg_temp.a('a', $s$ insert into public.interactive_games (kind, title, content, language) values ('wheel', 'x', '{}', 'english') returning 1 $s$) like '23514:%',
  'Código de idioma fora do padrão ISO recusado');

\echo '--- 2. Privado: outro professor não vê nada'
select pg_temp.expect(pg_temp.a('b', 'select count(*)::text from public.interactive_games where teacher_id <> auth.uid()') = '0', 'b não lê linhas da autora pela tabela');
select pg_temp.expect(pg_temp.a('b', $s$ select count(*)::text from public.game_library_list('community') $s$) = '0', 'Comunidade vazia enquanto nada é publicado');
select pg_temp.expect(pg_temp.a('b', $s$ select coalesce(public.game_library_get('00000000-0000-0000-0000-000000000001')::text, 'null') $s$) = 'null', 'get de jogo privado alheio: nada');
select pg_temp.expect(pg_temp.a('b', $s$ select public.game_library_copy('00000000-0000-0000-0000-000000000001')::text $s$) like 'P0002:GAME_NOT_FOUND%', 'Usar como modelo de jogo privado alheio: recusado');
select pg_temp.expect(pg_temp.a('b', $s$ insert into public.game_library_favorites (game_id) values ('00000000-0000-0000-0000-000000000001') returning 1 $s$) like '42501:%', 'Favoritar jogo privado alheio: recusado (RLS)');
select pg_temp.expect(pg_temp.a('b', $s$ insert into public.game_library_reports (game_id, reason) values ('00000000-0000-0000-0000-000000000001', 'spam') returning 1 $s$) like '42501:%', 'Denunciar jogo privado alheio: recusado');

\echo '--- 3. Publicação validada no servidor'
select pg_temp.expect(pg_temp.a('a', $s$ update public.interactive_games set visibility = 'published' where id = '00000000-0000-0000-0000-000000000001' returning (published_at is not null)::text $s$) = 'true', 'Publicar jogo pronto com idioma: ok, published_at definido');
select pg_temp.expect(pg_temp.a('a', $s$ update public.interactive_games set visibility = 'published' where id = '00000000-0000-0000-0000-000000000002' returning visibility $s$) = 'private', 'Rascunho nunca fica publicado');
select pg_temp.expect(pg_temp.qd(pg_temp.u('a'), $s$ update public.interactive_games set visibility = 'published' where id = '00000000-0000-0000-0000-000000000003' returning 1 $s$) like '23514:GAME_PUBLISH_INVALID:languageRequired', 'Sem idioma: publicação recusada (languageRequired)');
select pg_temp.expect(pg_temp.qd(pg_temp.u('a'), $s$ update public.interactive_games set visibility = 'published' where id = '00000000-0000-0000-0000-000000000004' returning 1 $s$) like '23514:GAME_PUBLISH_INVALID:privateFile', 'Arquivo assinado/privado: publicação recusada (privateFile)');
select pg_temp.expect(pg_temp.a('a', $s$ update public.interactive_games set published_at = now() - interval '9 days' where id = '00000000-0000-0000-0000-000000000003' returning coalesce(published_at::text, 'null') $s$) = 'null', 'published_at não é forjável em jogo privado');
select pg_temp.expect(pg_temp.a('a', $s$ update public.interactive_games set status = 'draft', content = '{"cards":[]}' where id = '00000000-0000-0000-0000-000000000001' returning visibility $s$) = 'private', 'Voltar a rascunho despublica');
select pg_temp.expect(pg_temp.a('a', $s$ update public.interactive_games set status = 'ready', content = '{"cards":[{"id":"c1","front":"Dog","back":"Cachorro"},{"id":"c2","front":"Cat","back":"Gato"}]}', visibility = 'published' where id = '00000000-0000-0000-0000-000000000001' returning visibility $s$) = 'published', 'Republicar');

\echo '--- 4. Comunidade: leitura controlada'
select pg_temp.expect(pg_temp.a('b', $s$ select string_agg(title || '|' || author_name || '|' || item_count || '|' || array_to_string(preview, ',') || '|' || is_owner, ';') from public.game_library_list('community') $s$)
  = 'Animals|Ana Autora|2|Dog,Cat|false', 'b vê só o publicado: título, autora, 2 itens, prévia sem respostas');
select pg_temp.expect(pg_temp.a('b', $s$ select (r ? 'teacher_id' or r ? 'share_token' or r ? 'shared')::text from public.game_library_get('00000000-0000-0000-0000-000000000001') r $s$) = 'false', 'get não expõe teacher_id, share_token nem estado do link');
select pg_temp.expect(pg_temp.a('b', $s$ select (r -> 'content' -> 'cards' -> 0 ->> 'back') || '|' || (r ->> 'is_owner') from public.game_library_get('00000000-0000-0000-0000-000000000001') r $s$) = 'Cachorro|false', 'get devolve o blueprint completo para jogar/usar como modelo');
select pg_temp.expect(pg_temp.a('b', $s$ select count(*)::text from public.game_library_list('community', null, null, null, 'anim') $s$) = '1', 'Busca por prefixo do tema');
select pg_temp.expect(pg_temp.a('b', $s$ select count(*)::text from public.game_library_list('community', null, null, null, 'farm') $s$) = '1', 'Busca por tag');
select pg_temp.expect(pg_temp.a('b', $s$ select count(*)::text from public.game_library_list('community', null, null, null, 'zebra') $s$) = '0', 'Busca sem resultado');
select pg_temp.expect(pg_temp.a('b', $s$ select count(*)::text from public.game_library_list('community', 'es') $s$) = '0'
  and pg_temp.a('b', $s$ select count(*)::text from public.game_library_list('community', 'en', 'flashcards', 'A1') $s$) = '1', 'Filtros de idioma, tipo e nível');
select pg_temp.expect(pg_temp.a('a', $s$ select string_agg(title, ',' order by title) from public.game_library_list('mine', 'other') $s$) = 'Legacy wheel,No language', 'Meus jogos + "Outros idiomas" inclui os antigos sem idioma');
select pg_temp.expect(pg_temp.a('a', $s$ select count(*)::text from public.game_library_list('mine') $s$) = '5', 'Meus jogos: todos os 5 da autora (privados, rascunho, publicado)');
select pg_temp.expect(pg_temp.a('b', $s$ select count(*)::text from public.game_library_list('explore') $s$) = '1', 'Explorar de b: os próprios + publicados (só 1)');
select pg_temp.expect(pg_temp.a('a', $s$ select count(*)::text || '|' || max(total)::text from public.game_library_list('mine', null, null, null, null, 2, 0) $s$) = '2|5', 'Paginação: limite 2, total 5');
select pg_temp.expect(pg_temp.a('b', $s$ select public.game_library_list('bogus')::text $s$) like '22023:%', 'Escopo inválido recusado');

\echo '--- 5. Favoritos (referência) e Usar como modelo (cópia independente)'
select pg_temp.expect(pg_temp.a('b', $s$ insert into public.game_library_favorites (game_id) values ('00000000-0000-0000-0000-000000000001') returning 1 $s$) = '1', 'b favorita o publicado');
select pg_temp.expect(pg_temp.a('b', $s$ select string_agg(title || '|' || is_favorite, ',') from public.game_library_list('favorites') $s$) = 'Animals|true', 'Favoritos lista a referência');
select pg_temp.expect((select count(*) from public.interactive_games where title = 'Animals') = 1, 'Favoritar não duplica o blueprint');
select pg_temp.expect(pg_temp.a('b', $s$ select public.game_library_copy('00000000-0000-0000-0000-000000000001')::text $s$) ~ '^[0-9a-f-]{36}$', 'b usa como modelo');
select pg_temp.expect((select teacher_id = pg_temp.u('b') and visibility = 'private' and source_game_id = '00000000-0000-0000-0000-000000000001'
    and source_teacher_id = pg_temp.u('a') and language = 'en' and status = 'ready'
    from public.interactive_games where teacher_id = pg_temp.u('b') and title = 'Animals'), 'Cópia: do b, privada, com autoria e metadados');
select pg_temp.expect(pg_temp.a('b', $s$ select (r ->> 'source_title') from public.game_library_get((select id from public.interactive_games where title = 'Animals' and teacher_id = auth.uid())) r $s$) = 'Animals', 'Cópia mostra o título do original');
select pg_temp.expect(pg_temp.a('a', $s$ update public.interactive_games set title = 'Animals 2' where id = '00000000-0000-0000-0000-000000000001' returning 1 $s$) = '1', 'Autora edita o original');
select pg_temp.expect((select title from public.interactive_games where teacher_id = pg_temp.u('b') and source_game_id is not null) = 'Animals', 'Alterar o original não muda a cópia');
select pg_temp.expect(pg_temp.a('b', $s$ insert into public.interactive_games (kind, title, content, source_game_id, source_teacher_id, moderation_removed_at)
  values ('wheel', 'Fake', '{}', '00000000-0000-0000-0000-000000000001', '$s$ || pg_temp.u('a') || $s$', now()) returning (source_game_id is null and source_teacher_id is null and moderation_removed_at is null)::text $s$) = 'true',
  'Autoria e moderação não são forjáveis pelo cliente');
select pg_temp.expect(pg_temp.a('b', $s$ update public.interactive_games set title = 'hack' where id = '00000000-0000-0000-0000-000000000001' returning 1 $s$) = '<null>', 'b não edita o jogo da autora');

\echo '--- 6. Denúncia e moderação mínima'
select pg_temp.expect(pg_temp.a('b', $s$ insert into public.game_library_reports (game_id, reason, details) values ('00000000-0000-0000-0000-000000000001', 'inappropriate', 'conteúdo') returning 1 $s$) = '1', 'b denuncia o jogo publicado');
select pg_temp.expect(pg_temp.a('b', $s$ insert into public.game_library_reports (game_id, reason) values ('00000000-0000-0000-0000-000000000001', 'spam') returning 1 $s$) like '23505:%', 'Uma denúncia por professor e jogo');
select pg_temp.expect(pg_temp.a('a', $s$ insert into public.game_library_reports (game_id, reason) values ('00000000-0000-0000-0000-000000000001', 'spam') returning 1 $s$) like '42501:%', 'Autora não denuncia o próprio jogo');
select pg_temp.expect(pg_temp.a('a', $s$ select count(*)::text from public.game_library_reports $s$) = '0', 'Autora não lê denúncias de outros');
select pg_temp.expect(pg_temp.a('b', $s$ select count(*)::text from public.game_library_admin_reports() $s$) like '42501:GAME_LIBRARY_ADMIN_ONLY%', 'Professor comum não modera');
select pg_temp.expect(pg_temp.a('adm', $s$ select title || '|' || reports from public.game_library_admin_reports() $s$) = 'Animals 2|1', 'super_admin vê a denúncia');
select pg_temp.expect(pg_temp.a('adm', $s$ select 'done' from public.game_library_admin_moderate('00000000-0000-0000-0000-000000000001', 'remove', 'teste') $s$) = 'done', 'super_admin retira da comunidade');
select pg_temp.expect((select visibility = 'private' and moderation_removed_at is not null and moderation_reason = 'teste' from public.interactive_games where id = '00000000-0000-0000-0000-000000000001'), 'Retirada registrada (privado, data e motivo)');
select pg_temp.expect(pg_temp.a('b', $s$ select count(*)::text from public.game_library_list('community') $s$) = '0'
  and pg_temp.a('b', $s$ select count(*)::text from public.game_library_list('favorites') $s$) = '0', 'Retirado some da comunidade e dos favoritos de b');
select pg_temp.expect(pg_temp.qd(pg_temp.u('a'), $s$ update public.interactive_games set visibility = 'published' where id = '00000000-0000-0000-0000-000000000001' returning 1 $s$) like '23514:GAME_PUBLISH_INVALID:removedByModeration', 'Autora não republica o retirado');
select pg_temp.expect(pg_temp.a('a', $s$ select removed::text from public.game_library_list('mine') where id = '00000000-0000-0000-0000-000000000001' $s$) = 'true', 'Autora vê que foi retirado');
select pg_temp.expect(pg_temp.a('a', $s$ update public.interactive_games set moderation_removed_at = null where id = '00000000-0000-0000-0000-000000000001' returning (moderation_removed_at is not null)::text $s$) = 'true', 'Autora não limpa a retirada');
select pg_temp.expect((select count(*) = 0 from public.game_library_reports where resolved_at is null), 'Denúncias resolvidas');

\echo '--- 7. Assinatura, anon e Bloom Student'
select pg_temp.expect(pg_temp.a('ne', $s$ select count(*)::text from public.game_library_list('community') $s$) like '42501:ACCESS_SUBSCRIPTION_REQUIRED%', 'Conta sem assinatura: comunidade bloqueada (leitura)');
select pg_temp.expect(pg_temp.a('ne', $s$ select public.game_library_get('00000000-0000-0000-0000-000000000003')::text $s$) like '42501:ACCESS_SUBSCRIPTION_REQUIRED%', 'Conta sem assinatura: get bloqueado');
select pg_temp.expect(pg_temp.a('ne', $s$ select public.game_library_copy('00000000-0000-0000-0000-000000000003')::text $s$) like '42501:%', 'Conta sem assinatura: usar como modelo bloqueado');
select pg_temp.expect(pg_temp.a('ne', $s$ insert into public.game_library_favorites (game_id) values ('00000000-0000-0000-0000-000000000003') returning 1 $s$) like '42501:%', 'Conta sem assinatura: favoritar bloqueado');
select pg_temp.expect(pg_temp.a('tr', $s$ select count(*)::text from public.game_library_list('community') $s$) = '0', 'Teste grátis ativo: comunidade liberada');
select pg_temp.expect(pg_temp.q('anon', null, $s$ select count(*)::text from public.game_library_list('community') $s$) like '42501:%', 'anon sem acesso');
select pg_temp.expect(pg_temp.q('bloom_student', pg_temp.u('b'), $s$ select count(*)::text from public.game_library_list('community') $s$) like '42501:%'
  and pg_temp.q('bloom_student', pg_temp.u('b'), $s$ select count(*)::text from public.game_library_favorites $s$) like '42501:%', 'Bloom Student sem acesso a RPCs e tabelas');
select pg_temp.expect(not exists (select 1 from public.bloom_read_gate_rpc_review() r where r.signature like '%game\_library%' or r.signature like '%interactive\_game%'), 'bloom_read_gate_rpc_review() sem funções da biblioteca');
select pg_temp.expect(not exists (select 1 from public.bloom_student_exposure()), 'bloom_student_exposure() vazia');
select pg_temp.expect(not exists (select 1 from public.bloom_read_gate_status() s where s.table_name like 'game\_library%' and s.status <> 'bloqueada'), 'Tabelas novas bloqueadas para leitura sem assinatura');
