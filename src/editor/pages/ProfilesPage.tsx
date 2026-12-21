import { useRef } from "react";
import { Gamepad2, Minus, Plus } from "lucide-react";
import { useLive } from "../../shared/live";
import { uid } from "../../shared/presets";
import { useEditor } from "../store";
import { Button, IconButton, Select } from "../ui";

const IGNORE = new Set(["simple-overlay.exe", "simple overlay.exe", "explorer.exe", ""]);

export function ProfilesPage() {
  const config = useEditor((s) => s.config);
  const update = useEditor((s) => s.update);
  const live = useLive();
  // Remember the last app that wasn't us, so clicking here doesn't lose the game.
  const lastApp = useRef("");
  if (!IGNORE.has(live.snap.fg)) lastApp.current = live.snap.fg;
  const detected = lastApp.current;
  const layouts = config.layouts.map((l) => ({ value: l.id, label: l.name }));
  const active = config.layouts.find((l) => l.id === config.activeLayoutId);

  const add = (exe = "") =>
    update((c) => void c.profiles.push({ id: uid(), exe, layoutId: c.activeLayoutId }));

  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <h1>Game profiles</h1>
          <p className="muted">
            Pick a layout per game. When that game has focus, the overlay switches to it. Everything else uses{" "}
            <strong>{active?.name}</strong>, the layout open in the editor.
          </p>
        </div>
      </header>

      {detected && !config.profiles.some((p) => p.exe.toLowerCase() === detected) && (
        <div className="callout">
          <Gamepad2 size={18} />
          <span>Last app in focus: <strong className="mono">{detected}</strong></span>
          <Button small variant="primary" onClick={() => add(detected)}>Add a profile for it</Button>
        </div>
      )}

      <div className="profile-list">
        {config.profiles.length === 0 && (
          <p className="empty">
            No profiles yet. Start a game, come back here, and add it with one click. Or type its exe name, like <span className="mono">cs2.exe</span>.
          </p>
        )}
        {config.profiles.map((p, i) => (
          <div key={p.id} className="profile-row">
            <input
              className="text-input mono" placeholder="game.exe" value={p.exe} aria-label="Game exe name"
              onChange={(e) => update((c) => void (c.profiles[i].exe = e.target.value.trim().toLowerCase()), { history: false })}
            />
            <span className="muted">uses</span>
            <Select value={p.layoutId} options={layouts} width={200} onChange={(v) => update((c) => void (c.profiles[i].layoutId = v))} />
            <IconButton label="Remove profile" onClick={() => update((c) => void c.profiles.splice(i, 1))}><Minus size={15} /></IconButton>
          </div>
        ))}
      </div>
      <div><Button onClick={() => add()}><Plus size={15} /> Add profile</Button></div>
    </div>
  );
}
