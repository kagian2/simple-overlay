import { useMemo, useState } from "react";
import { Check, Plus, Search } from "lucide-react";
import { useAllSensors } from "../../shared/catalog";
import { useLive } from "../../shared/live";
import { formatValue } from "../../shared/sensors";
import { Dialog } from "../ui";

export function SensorPicker({ onPick, onClose, used }: { onPick: (id: string) => void; onClose: () => void; used: Set<string> }) {
  const groups = useAllSensors();
  const live = useLive();
  const [q, setQ] = useState("");
  const [onlyLive, setOnlyLive] = useState(true);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return groups
      .map((g) => ({
        group: g.group,
        sensors: g.sensors.filter(
          (s) =>
            (!onlyLive || s.available) &&
            (!needle || `${s.name} ${s.group} ${s.id}`.toLowerCase().includes(needle)),
        ),
      }))
      .filter((g) => g.sensors.length);
  }, [groups, q, onlyLive]);

  return (
    <Dialog title="Add sensors" onClose={onClose} width={640}>
      <div className="picker-bar">
        <span className="search">
          <Search size={15} />
          <input autoFocus placeholder="Search sensors, like temperature or fan" value={q} onChange={(e) => setQ(e.target.value)} />
        </span>
        <label className="check">
          <input type="checkbox" checked={onlyLive} onChange={(e) => setOnlyLive(e.target.checked)} />
          Only sensors with data
        </label>
      </div>
      <div className="picker-list">
        {shown.length === 0 && (
          <p className="muted pad">
            No sensors match. {onlyLive && "Turn off the filter to see sensors that are waiting for data, like FPS before a game starts."}
          </p>
        )}
        {shown.map((g) => (
          <div key={g.group} className="picker-group">
            <h3>{g.group}</h3>
            {g.sensors.map((s) => {
              const isUsed = used.has(s.id);
              return (
                <button key={s.id} type="button" className="picker-row" onClick={() => onPick(s.id)}>
                  <span className={`dot${s.available ? " live" : ""}`} aria-hidden />
                  <span className="picker-name">{s.name}</span>
                  <span className="picker-value num">
                    {s.available ? `${formatValue(s.id, live.snap.v[s.id], s.unit)} ${s.unit}` : "Waiting"}
                  </span>
                  {isUsed ? <Check size={15} className="picker-icon used" /> : <Plus size={15} className="picker-icon" />}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </Dialog>
  );
}
