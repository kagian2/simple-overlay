import { useState } from "react";
import { DEFAULT_HOTKEYS } from "../../shared/presets";
import type { Hotkeys } from "../../shared/types";
import { useEditor } from "../store";
import { Button } from "../ui";

const ACTIONS: { key: keyof Hotkeys; name: string; hint: string }[] = [
  { key: "toggleOverlay", name: "Show or hide the overlay", hint: "Works in any game, even when this window is closed." },
  { key: "nextLayout", name: "Switch to the next layout", hint: "Cycles through your layouts in order." },
  { key: "toggleRecording", name: "Start or stop recording", hint: "Saves every sensor to a file and sums up the session." },
  { key: "toggleCrosshair", name: "Show or hide the crosshair", hint: "Toggles every crosshair widget, for games that already have one." },
  { key: "nextCrosshair", name: "Next saved crosshair", hint: "Cycles through your saved crosshairs." },
];

const MODS = ["Control", "Shift", "Alt", "Meta"];

function comboFrom(e: React.KeyboardEvent): string | null {
  if (MODS.includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Super");
  let key = e.code;
  if (key.startsWith("Key")) key = key.slice(3);
  else if (key.startsWith("Digit")) key = key.slice(5);
  else if (key.startsWith("Numpad")) key = `Num${key.slice(6)}`;
  // Function keys work alone; anything else needs a modifier so typing doesn't trigger it.
  if (!parts.length && !/^F\d+$/.test(key)) return null;
  return [...parts, key].join("+");
}

function HotkeyInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [listening, setListening] = useState(false);
  return (
    <button
      type="button"
      className={`hotkey${listening ? " listening" : ""}`}
      onClick={() => setListening(true)}
      onBlur={() => setListening(false)}
      onKeyDown={(e) => {
        if (!listening) return;
        e.preventDefault();
        if (e.key === "Escape") return setListening(false);
        if (e.key === "Backspace" || e.key === "Delete") {
          onChange("");
          return setListening(false);
        }
        const c = comboFrom(e);
        if (c) {
          onChange(c);
          setListening(false);
        }
      }}
    >
      {listening ? "Press keys" : value ? value.split("+").map((k) => <kbd key={k}>{k}</kbd>) : <span className="muted">Not set</span>}
    </button>
  );
}

export function HotkeysPage() {
  const hotkeys = useEditor((s) => s.config.hotkeys);
  const errors = useEditor((s) => s.saveErrors);
  const update = useEditor((s) => s.update);
  return (
    <div className="page narrow">
      <header className="page-head">
        <div>
          <h1>Hotkeys</h1>
          <p className="muted">Click a shortcut, then press the new keys. Backspace clears it, Escape cancels.</p>
        </div>
      </header>
      <div className="card-list">
        {ACTIONS.map((a) => (
          <div key={a.key} className="setting-row">
            <div>
              <h3>{a.name}</h3>
              <p className="muted">{a.hint}</p>
            </div>
            <HotkeyInput value={hotkeys[a.key]} onChange={(v) => update((c) => void (c.hotkeys[a.key] = v))} />
          </div>
        ))}
      </div>
      {errors.length > 0 && (
        <div className="callout warn">
          <span>
            Some shortcuts couldn't be registered, usually because another app already uses them: {errors.join("; ")}
          </span>
        </div>
      )}
      <div>
        <Button variant="ghost" onClick={() => update((c) => void (c.hotkeys = { ...DEFAULT_HOTKEYS }))}>
          Restore default shortcuts
        </Button>
      </div>
    </div>
  );
}
