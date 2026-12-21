// CS2 and Valorant crosshair share codes, to and from our crosshair model.
// Sizes in both games are close to screen pixels at 1080p, so the result is a close match,
// not a pixel-perfect one.

import { BASE_CROSSHAIR } from "./presets";
import type { Crosshair } from "./types";

// ---------------- CS2 ("CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx") ----------------

const DICT = "ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789";
const CS_COLORS = ["#FA3232", "#32FA32", "#FAFA32", "#3232FA", "#32FAFA"];
const B57 = BigInt(57);
const B256 = BigInt(256);

const toInt8 = (b: number) => (b > 127 ? b - 256 : b);
const toUint8 = (n: number) => (Math.round(n) + 256) & 0xff;
const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
const rgb = (hex: string) => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) || 0);
};

export function isCs2Code(s: string) {
  return /^CSGO(-[A-Za-z0-9]{5}){5}$/.test(s.trim());
}

function cs2Bytes(code: string): number[] {
  const chars = Array.from(code.trim().replace(/^CSGO|-/g, "")).reverse();
  let big = BigInt(0);
  for (const ch of chars) {
    const i = DICT.indexOf(ch);
    if (i < 0) throw new Error("That isn't a CS2 crosshair code");
    big = big * B57 + BigInt(i);
  }
  const bytes: number[] = new Array(18).fill(0);
  for (let i = 17; i >= 0; i--) {
    bytes[i] = Number(big % B256);
    big /= B256;
  }
  return bytes;
}

export function fromCs2(code: string): Crosshair {
  const b = cs2Bytes(code);
  const sum = b.slice(1).reduce((a, x) => a + x, 0) & 0xff;
  if (sum !== b[0]) throw new Error("That CS2 code looks mistyped (checksum doesn't match)");
  const gap = toInt8(b[2]) / 10;
  const outlineThickness = b[3] / 2;
  const [r, g, bl, alpha] = [b[4], b[5], b[6], b[7]];
  const colorIdx = b[10] & 7;
  const outlineOn = (b[10] & 8) === 8;
  const thickness = b[12] / 10;
  const flags = b[13] >> 4;
  const dot = (flags & 1) === 1;
  const alphaOn = (flags & 4) === 4;
  const tStyle = (flags & 8) === 8;
  const length = (((b[15] & 0x1f) << 8) + b[14]) / 10;

  const color = colorIdx === 5 ? `#${hex2(r)}${hex2(g)}${hex2(bl)}`.toUpperCase() : CS_COLORS[colorIdx] ?? CS_COLORS[1];
  const t = Math.max(1, Math.round(thickness * 2));
  return {
    ...BASE_CROSSHAIR,
    shape: tStyle ? "t" : length <= 0 ? "dot" : "cross",
    color,
    size: Math.max(1, Math.round(length * 2)),
    thickness: t,
    gap: Math.max(0, Math.round(gap + 4)),
    dot: dot || length <= 0,
    dotSize: t,
    outline: outlineOn,
    outlineColor: "#000000",
    outlineWidth: Math.max(1, Math.round(outlineThickness)),
    opacity: alphaOn ? Math.round((alpha / 255) * 100) / 100 : 1,
    outer: false,
  };
}

export function toCs2(c: Crosshair): string {
  const [r, g, b] = rgb(c.color);
  const length = c.shape === "dot" ? 0 : c.size / 2;
  const L = Math.round(length * 10);
  const bytes = [
    0,
    1,
    toUint8((c.gap - 4) * 10),
    Math.min(255, Math.round((c.outline ? c.outlineWidth : 1) * 2)),
    r, g, b,
    Math.round((c.opacity ?? 1) * 255),
    3, // split distance, unused for static styles
    0,
    5 | (c.outline ? 8 : 0) | (3 << 4),
    (3 & 0xf) | (3 << 4),
    Math.min(255, Math.round((Math.max(1, c.thickness) / 2) * 10)),
    (4 << 1) | ((c.dot || c.shape === "dot" ? 1 : 0) << 4) | (1 << 6) | ((c.shape === "t" ? 1 : 0) << 7),
    L & 0xff,
    (L >> 8) & 0x1f,
    0,
    0,
  ];
  bytes[0] = bytes.slice(1).reduce((a, x) => a + x, 0) & 0xff;
  let big = BigInt(0);
  for (const x of bytes) big = big * B256 + BigInt(x & 0xff);
  let out = "";
  for (let i = 0; i < 25; i++) {
    out += DICT[Number(big % B57)];
    big /= B57;
  }
  return `CSGO-${out.match(/.{5}/g)!.join("-")}`;
}

// ---------------- Valorant ("0;P;c;5;h;0;0l;4;...") ----------------

const VAL_COLORS = ["#FFFFFF", "#00FF00", "#7FFF00", "#DFFF00", "#FFFF00", "#00FFFF", "#FF00FF", "#FF0000"];

export function isValorantCode(s: string) {
  return /(^|;)P;/.test(s.trim()) || /^0;/.test(s.trim());
}

export function fromValorant(code: string): Crosshair {
  const tok = code.trim().split(";");
  const p: Record<string, string> = {};
  const start = tok.indexOf("P");
  if (start < 0 && !/^0;/.test(code.trim())) throw new Error("That isn't a Valorant crosshair code");
  for (let i = start < 0 ? 1 : start + 1; i < tok.length; ) {
    if (tok[i] === "A" || tok[i] === "S") break;
    if (tok[i] === "" ) { i++; continue; }
    p[tok[i]] = tok[i + 1] ?? "";
    i += 2;
  }
  const num = (k: string, d: number) => (p[k] !== undefined && !Number.isNaN(Number(p[k])) ? Number(p[k]) : d);
  const ci = num("c", 0);
  const color = ci === 8 && p.u ? `#${p.u.slice(0, 6)}`.toUpperCase() : VAL_COLORS[ci] ?? VAL_COLORS[0];

  const inner = num("0b", 1) === 1;
  const outer = num("1b", 1) === 1;
  const dot = num("d", 0) === 1;
  const ia = num("0a", 0.8);
  const oa = num("1a", 0.35);
  const base: Crosshair = {
    ...BASE_CROSSHAIR,
    color,
    outline: num("h", 1) === 1,
    outlineColor: "#000000",
    outlineWidth: Math.max(1, Math.round(num("t", 1))),
    dot,
    dotSize: Math.max(1, Math.round(num("z", 2))),
  };
  if (inner) {
    return {
      ...base,
      shape: "cross",
      size: Math.max(1, Math.round(num("0l", 6))),
      thickness: Math.max(1, Math.round(num("0t", 2))),
      gap: Math.max(0, Math.round(num("0o", 3))),
      opacity: Math.min(1, Math.max(0.05, ia)),
      outer,
      outerLength: Math.max(1, Math.round(num("1l", 2))),
      outerThickness: Math.max(1, Math.round(num("1t", 2))),
      outerGap: Math.max(0, Math.round(num("1o", 10))),
      outerOpacity: Math.min(1, ia > 0 ? oa / ia : oa),
    };
  }
  if (outer) {
    return {
      ...base,
      shape: "cross",
      size: Math.max(1, Math.round(num("1l", 2))),
      thickness: Math.max(1, Math.round(num("1t", 2))),
      gap: Math.max(0, Math.round(num("1o", 10))),
      opacity: Math.min(1, Math.max(0.05, oa)),
      outer: false,
    };
  }
  return { ...base, shape: "dot", dot: true, opacity: Math.min(1, num("a", 1)), outer: false };
}

export function toValorant(c: Crosshair): string {
  const hex = c.color.replace("#", "").toUpperCase().slice(0, 6);
  const op = Math.round((c.opacity ?? 1) * 100) / 100;
  const dotOnly = c.shape === "dot";
  const parts = [
    "0", "P",
    "c", "8", "u", `${hex}FF`,
    "h", c.outline ? "1" : "0",
    "t", String(c.outlineWidth),
    "o", "1",
    "d", c.dot || dotOnly ? "1" : "0",
    "z", String(c.dotSize),
    "a", "1",
    "f", "0",
    "0b", dotOnly ? "0" : "1",
    "0t", String(c.thickness),
    "0l", String(c.size),
    "0o", String(c.gap),
    "0a", String(op),
    "0m", "0",
    "0f", "0",
    "1b", c.outer && !dotOnly ? "1" : "0",
    "1t", String(c.outerThickness),
    "1l", String(c.outerLength),
    "1o", String(c.outerGap),
    "1a", String(Math.round(op * c.outerOpacity * 100) / 100),
    "1m", "0",
    "1f", "0",
  ];
  return parts.join(";");
}

/** Reads either game's code. */
export function fromCode(code: string): { c: Crosshair; game: "CS2" | "Valorant" } {
  const s = code.trim();
  if (isCs2Code(s)) return { c: fromCs2(s), game: "CS2" };
  if (isValorantCode(s)) return { c: fromValorant(s), game: "Valorant" };
  throw new Error("Paste a CS2 code (CSGO-…) or a Valorant code (0;P;…)");
}
