import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAuth } from "./use-auth";
import { useLanguage } from "./use-language";
import {
  BOARD_ELEMENTS_UNAVAILABLE, boardElementsKey, fetchBoardElements, readLocalElements, saveBoardChanges, writeLocalElements,
} from "@/lib/whiteboard/data";
import { applyChanges } from "@/lib/whiteboard/geometry";
import type { BoardElement, ElementChange } from "@/lib/whiteboard/types";

export type BoardSaveState = "saved" | "saving" | "error" | "local";

/**
 * Free elements of one board (personal when projectId is null, otherwise that project's board).
 * Changes are applied to the cache at once and saved in order through one queue; a failed batch is
 * rolled back (only its own changes) with a message. Without the manual migration the board keeps
 * working in "local" mode (this browser only, per-account storage) and says so.
 */
export function useBoardElements(projectId: string | null = null, { readOnly = false }: { readOnly?: boolean } = {}) {
  const { user, session, loading } = useAuth();
  const { t } = useLanguage();
  const client = useQueryClient();
  const owner = user?.id;
  const key = boardElementsKey(owner, projectId);
  const authenticated = !loading && Boolean(owner && session?.user.id === owner);
  const query = useQuery({
    queryKey: key, enabled: authenticated, staleTime: 30_000, refetchOnWindowFocus: Boolean(projectId), retry: false,
    queryFn: async ({ signal }) => {
      if (!owner) throw new Error("authentication_changed");
      try { return { mode: "remote" as const, elements: await fetchBoardElements(owner, projectId, signal) }; }
      catch (error) {
        if ((error as Error).message === BOARD_ELEMENTS_UNAVAILABLE) return { mode: "local" as const, elements: readLocalElements(owner, projectId) };
        throw error;
      }
    },
  });
  const mode = query.data?.mode;
  const [saveState, setSaveState] = useState<BoardSaveState>("saved");
  const queue = useRef<Promise<void>>(Promise.resolve());
  const inFlight = useRef(0);
  const live = useRef({ owner, mode, key, readOnly });
  live.current = { owner, mode, key, readOnly };
  useEffect(() => { if (mode === "local") setSaveState("local"); }, [mode]);

  const apply = useCallback((changes: readonly ElementChange[], { persist = true }: { persist?: boolean } = {}) => {
    const { owner: me, mode: m, key: k, readOnly: ro } = live.current;
    if (!me || !m || ro || changes.length === 0) return;
    client.setQueryData<{ mode: typeof m; elements: BoardElement[] }>(k, (current) =>
      current ? { ...current, elements: applyChanges(current.elements, changes) } : current);
    if (!persist) return;
    if (m === "local") {
      const elements = client.getQueryData<{ elements: BoardElement[] }>(k)?.elements ?? [];
      if (!writeLocalElements(me, projectId, elements)) toast.error(t("whiteboard.localFull"), { id: "whiteboard-feedback" });
      return;
    }
    inFlight.current += 1;
    setSaveState("saving");
    queue.current = queue.current.then(async () => {
      try { await saveBoardChanges(me, projectId, changes); }
      catch {
        // Undo only this batch; later changes stay.
        client.setQueryData<{ mode: typeof m; elements: BoardElement[] }>(k, (current) =>
          current ? { ...current, elements: applyChanges(current.elements, [...changes].reverse(), "before") } : current);
        toast.error(t("whiteboard.saveError"), { id: "whiteboard-feedback" });
        setSaveState("error");
        inFlight.current -= 1;
        return;
      }
      inFlight.current -= 1;
      if (inFlight.current === 0) setSaveState("saved");
    });
  }, [client, projectId, t]);

  return {
    elements: query.data?.elements ?? [],
    mode,
    isLoading: loading || (authenticated && query.isPending),
    error: query.error,
    saveState,
    apply,
    refetch: query.refetch,
  };
}
