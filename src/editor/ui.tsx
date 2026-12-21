import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { Anchor } from "../shared/types";

export function Button({
  children, onClick, variant = "plain", disabled, title, type = "button", small,
}: {
  children: ReactNode; onClick?: () => void; variant?: "plain" | "primary" | "ghost" | "danger";
  disabled?: boolean; title?: string; type?: "button" | "submit"; small?: boolean;
}) {
  return (
    <button type={type} className={`btn btn-${variant}${small ? " btn-sm" : ""}`} onClick={onClick} disabled={disabled} title={title}>
      {children}
    </button>
  );
}

export function IconButton({ children, onClick, label, active, disabled }: { children: ReactNode; onClick?: () => void; label: string; active?: boolean; disabled?: boolean }) {
  return (
    <button type="button" className={`icon-btn${active ? " is-active" : ""}`} onClick={onClick} aria-label={label} title={label} disabled={disabled}>
      {children}
    </button>
  );
}

export function Field({ label, children, hint, stack }: { label: string; children: ReactNode; hint?: string; stack?: boolean }) {
  return (
    <label className={`field${stack ? " field-stack" : ""}`}>
      <span className="field-label">
        {label}
        {hint && <span className="field-hint">{hint}</span>}
      </span>
      <span className="field-control">{children}</span>
    </label>
  );
}

export function Slider({
  value, min, max, step = 1, onChange, onCommit, unit, format,
}: {
  value: number; min: number; max: number; step?: number; unit?: string;
  onChange: (v: number) => void; onCommit?: () => void; format?: (v: number) => string;
}) {
  return (
    <span className="slider">
      <input
        type="range" min={min} max={max} step={step} value={value}
        onPointerDown={onCommit}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ ["--p" as string]: `${((value - min) / (max - min)) * 100}%` }}
      />
      <span className="slider-value">{format ? format(value) : value}{unit}</span>
    </span>
  );
}

export function NumberInput({ value, onChange, min, max, step = 1, width = 64, suffix }: { value: number | undefined; onChange: (v: number | undefined) => void; min?: number; max?: number; step?: number; width?: number; suffix?: string }) {
  return (
    <span className="num-input" style={{ width }}>
      <input
        type="number" value={value ?? ""} min={min} max={max} step={step} placeholder="Auto"
        onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
      />
      {suffix && <span>{suffix}</span>}
    </span>
  );
}

export function ColorField({ value, onChange, onCommit, label }: { value: string; onChange: (v: string) => void; onCommit?: () => void; label?: string }) {
  return (
    <span className="color-field" title={label}>
      <input type="color" value={value} onPointerDown={onCommit} onChange={(e) => onChange(e.target.value.toUpperCase())} aria-label={label} />
      <span className="color-hex">{value.toUpperCase()}</span>
    </span>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`toggle${checked ? " on" : ""}`} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <span className="segmented" role="radiogroup">
      {options.map((o) => (
        <button key={String(o.value)} type="button" role="radio" aria-checked={o.value === value} title={o.title} className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

export function Select<T extends string | number>({ value, options, onChange, width }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; width?: number }) {
  return (
    <span className="select" style={{ width }}>
      <select value={String(value)} onChange={(e) => {
        const o = options.find((x) => String(x.value) === e.target.value);
        if (o) onChange(o.value);
      }}>
        {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
      </select>
      <ChevronDown size={14} />
    </span>
  );
}

const ANCHORS: Anchor[] = ["tl", "tc", "tr", "ml", "mc", "mr", "bl", "bc", "br"];
const ANCHOR_NAMES: Record<Anchor, string> = {
  tl: "Top left", tc: "Top center", tr: "Top right", ml: "Middle left", mc: "Center", mr: "Middle right",
  bl: "Bottom left", bc: "Bottom center", br: "Bottom right",
};

export function AnchorPicker({ value, onChange }: { value: Anchor; onChange: (a: Anchor) => void }) {
  return (
    <span className="anchor-picker" role="radiogroup" aria-label="Anchor">
      {ANCHORS.map((a) => (
        <button key={a} type="button" role="radio" aria-checked={a === value} title={ANCHOR_NAMES[a]} className={a === value ? "on" : ""} onClick={() => onChange(a)}>
          <span />
        </button>
      ))}
    </span>
  );
}

export function Section({ title, children, defaultOpen = true, actions }: { title: string; children: ReactNode; defaultOpen?: boolean; actions?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`section${open ? " open" : ""}`}>
      <header>
        <button type="button" className="section-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <ChevronDown size={14} />
          {title}
        </button>
        {actions}
      </header>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}

export function Dialog({ title, onClose, children, width = 760, footer }: { title: string; onClose: () => void; children: ReactNode; width?: number; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label={title} style={{ width }} tabIndex={-1} ref={ref}>
        <header className="dialog-head">
          <h2>{title}</h2>
          <Button variant="ghost" small onClick={onClose}>Close</Button>
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer className="dialog-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Menu({ trigger, children }: { trigger: (open: () => void) => ReactNode; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const on = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", on);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", on);
      window.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <span className="menu-wrap" ref={ref}>
      {trigger(() => setOpen((o) => !o))}
      {open && <div className="menu" role="menu">{children(() => setOpen(false))}</div>}
    </span>
  );
}
