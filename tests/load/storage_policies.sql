-- SIMULADO: as políticas dos buckets privados de produção não estão no repositório (criadas pelo painel).
-- Regra documentada no AGENTS.md: cada professor só acessa a própria pasta <teacher_id>/... .
do $$
declare b text;
begin
  foreach b in array array['resources', 'contracts', 'workspace-media'] loop
    execute format('drop policy if exists load_own_folder_%s on storage.objects', replace(b, '-', '_'));
    execute format($p$create policy load_own_folder_%s on storage.objects for all to authenticated
      using (bucket_id = %L and (storage.foldername(name))[1] = auth.uid()::text)
      with check (bucket_id = %L and (storage.foldername(name))[1] = auth.uid()::text)$p$, replace(b, '-', '_'), b, b);
  end loop;
end $$;
