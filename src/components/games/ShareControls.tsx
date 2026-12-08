import { useState } from "react";
import { Copy, ExternalLink, Link2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { setSharing, shareUrl, GameApiError } from "@/lib/games/api";
import type { GameRecord } from "@/lib/games/types";
import { useGamesText } from "./shared";

/** Link sharing for one saved game: on/off, copy, open and rotate (old link stops working). */
export function ShareControls({
  game,
  onChange,
}: {
  game: GameRecord;
  onChange: (game: GameRecord) => void;
}) {
  const { g } = useGamesText();
  const [busy, setBusy] = useState(false);
  const url = shareUrl(game.share_token);

  const update = async (shared: boolean, rotate = false) => {
    setBusy(true);
    try {
      const saved = await setSharing(game.id, shared, rotate);
      onChange(saved);
      toast.success(g(rotate ? "share.rotated" : shared ? "share.enabled" : "share.disabled"));
    } catch (e) {
      toast.error(
        g(
          e instanceof GameApiError && e.code === "unavailable"
            ? "unavailable"
            : e instanceof GameApiError && e.code === "subscription"
              ? "subscription"
              : "actions.failed",
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(g("share.copied"));
    } catch {
      toast.error(g("share.copyFailed"));
    }
  };

  return (
    <section
      className="space-y-3 rounded-2xl border border-border/70 bg-card p-4"
      aria-labelledby={`share-${game.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id={`share-${game.id}`} className="flex items-center gap-2 font-semibold">
            <Link2 className="h-4 w-4" aria-hidden />
            {g("share.title")}
          </h3>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {game.status === "ready" ? g("share.body") : g("share.onlyReady")}
          </p>
        </div>
        <Switch
          checked={game.shared}
          disabled={busy || game.status !== "ready"}
          onCheckedChange={(v) => void update(v)}
          aria-label={game.shared ? g("share.disable") : g("share.enable")}
        />
      </div>
      {game.shared && game.status === "ready" && (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-muted-foreground">
              {g("share.linkLabel")}
            </span>
            <Input
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              data-testid="share-url"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="rounded-full" onClick={() => void copy()}>
              <Copy className="mr-1.5 h-4 w-4" aria-hidden />
              {g("share.copy")}
            </Button>
            <Button size="sm" variant="outline" className="rounded-full" asChild>
              <a href={url} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-1.5 h-4 w-4" aria-hidden />
                {g("share.open")}
              </a>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="rounded-full"
              disabled={busy}
              onClick={() => void update(true, true)}
              title={g("share.rotateHint")}
            >
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden />
              {g("share.rotate")}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
