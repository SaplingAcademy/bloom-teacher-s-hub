import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Maximize2, Minimize2, RotateCw } from "lucide-react";
import { BloomMark } from "@/components/bloom/Logo";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { GameApiError } from "@/lib/games/api";
import { blueprintSupport } from "@/lib/games/blueprint";
import { loadGameBlueprint } from "@/lib/games/library-api";
import { localChecker, toPlayable } from "@/lib/games/play";
import { GameRunner } from "./GameRunner";
import { GAME_QUERY_KEY } from "./GameEditorPage";
import { useGamesText } from "./shared";

/** Native fullscreen of one element, kept in sync with Esc/browser exits. */
function useFullscreen() {
  const ref = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    setSupported(Boolean(document.fullscreenEnabled && ref.current?.requestFullscreen));
    const sync = () => setActive(document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggle = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    else void ref.current?.requestFullscreen?.().catch(() => undefined);
  }, []);
  return { ref, active, supported, toggle };
}

/**
 * Play tab (opened in a new browser tab from the library): only the game, rebuilt by the existing
 * engine from its blueprint (`game_library_get`, or the table without the library migration). No
 * platform menus, editing, publishing or printing; read-only (nothing is written).
 */
export function GamePlayPage({ gameId }: { gameId: string }) {
  const { g } = useGamesText();
  const { user } = useAuth();
  const fullscreen = useFullscreen();
  const loaded = useQuery({
    queryKey: [...GAME_QUERY_KEY(user?.id, gameId), "play"],
    queryFn: () => loadGameBlueprint(gameId),
    enabled: Boolean(user?.id),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const data = loaded.data ?? null;
  const support =
    data?.source === "library"
      ? blueprintSupport({
          engine: data.game.kind,
          schemaVersion: data.game.schemaVersion,
          engineVersion: data.game.engineVersion,
        })
      : "ok";
  const draft = data?.game ?? null;
  const playable = useMemo(() => (draft ? toPlayable(draft, draft.id) : null), [draft]);
  const check = useMemo(() => (draft ? localChecker(draft, draft.id) : null), [draft]);
  useEffect(() => {
    if (draft?.title) document.title = `${draft.title} · Bloom`;
  }, [draft?.title]);

  const code = loaded.error instanceof GameApiError ? loaded.error.code : null;
  const message = loaded.isPending
    ? null
    : loaded.isError
      ? code === "subscription"
        ? "denied"
        : code === "not_found"
          ? "unavailable"
          : "connection"
      : !data || data.game.status !== "ready"
        ? "unavailable"
        : support !== "ok"
          ? "newerVersion"
          : null;

  return (
    <div
      ref={fullscreen.ref}
      className="relative flex min-h-dvh w-full flex-col overflow-x-hidden bg-gradient-to-b from-[#FAF8F3] via-[#F7F4EC] to-[#EEF3E8] text-foreground"
      data-testid="immersive-play"
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between px-3 py-2.5 sm:px-5 sm:py-3">
        <span className="flex items-center gap-1.5 text-[#2F4114]/70" data-testid="immersive-brand">
          <BloomMark className="h-5 w-5 text-[#2F4114]/70" />
          <span className="font-outfit text-sm font-bold tracking-tight">Bloom</span>
        </span>
        {fullscreen.supported && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="pointer-events-auto h-9 w-9 rounded-full text-[#2F4114]/70 hover:bg-[#2F4114]/10 hover:text-[#2F4114]"
            onClick={fullscreen.toggle}
            aria-pressed={fullscreen.active}
            aria-label={g(fullscreen.active ? "immersive.exitFullscreen" : "immersive.fullscreen")}
            title={g(fullscreen.active ? "immersive.exitFullscreen" : "immersive.fullscreen")}
            data-testid="fullscreen-toggle"
          >
            {fullscreen.active ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
          </Button>
        )}
      </div>
      <main className="flex flex-1 items-start justify-center px-3 pb-8 pt-14 sm:px-6 sm:pt-16 lg:items-center lg:px-10">
        {loaded.isPending ? (
          <p className="mt-24 animate-pulse text-sm font-semibold text-[#2F4114]/70" role="status">
            {g("immersive.loading")}
          </p>
        ) : message ? (
          <div className="mt-24 max-w-md space-y-4 text-center" role="alert">
            <p className="text-base text-[#2F4114]">{g(`immersive.${message}`)}</p>
            {message === "connection" && (
              <Button variant="outline" className="rounded-full" onClick={() => void loaded.refetch()}>
                <RotateCw className="mr-1.5 h-4 w-4" aria-hidden />
                {g("immersive.retry")}
              </Button>
            )}
          </div>
        ) : playable && check ? (
          <GameRunner game={playable} check={check} className="w-full max-w-6xl" />
        ) : null}
      </main>
    </div>
  );
}
