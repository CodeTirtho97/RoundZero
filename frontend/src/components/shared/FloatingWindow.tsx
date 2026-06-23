// A non-modal floating window — drag it by the title bar, resize it from any corner. Unlike a
// dialog it has NO backdrop and doesn't trap focus, so the round stays fully usable underneath.
// Size is clamped between `min` and `max` (and the viewport); position is kept on-screen.
import { useCallback, useEffect, useRef, useState } from "react";

import { XIcon } from "./icons";

type Corner = "nw" | "ne" | "sw" | "se";
interface Gesture {
  mode: "move" | Corner;
  startX: number;
  startY: number;
  px: number;
  py: number;
  pw: number;
  ph: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export default function FloatingWindow({
  title,
  onClose,
  children,
  initial,
  min = { w: 300, h: 220 },
  max = { w: 720, h: 820 },
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  initial?: { x?: number; y?: number; w?: number; h?: number };
  min?: { w: number; h: number };
  max?: { w: number; h: number };
}) {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const w0 = clamp(initial?.w ?? 440, min.w, Math.min(max.w, vw - 24));
  const h0 = clamp(initial?.h ?? 560, min.h, Math.min(max.h, vh - 24));
  const [size, setSize] = useState({ w: w0, h: h0 });
  const [pos, setPos] = useState({
    x: clamp(initial?.x ?? vw - w0 - 28, 8, vw - 120),
    y: clamp(initial?.y ?? 92, 8, vh - 80),
  });
  const g = useRef<Gesture | null>(null);

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      const cur = g.current;
      if (!cur) return;
      const dx = e.clientX - cur.startX;
      const dy = e.clientY - cur.startY;
      const maxW = Math.min(max.w, window.innerWidth - 16);
      const maxH = Math.min(max.h, window.innerHeight - 16);
      if (cur.mode === "move") {
        setPos({
          x: clamp(cur.px + dx, 8 - cur.pw + 80, window.innerWidth - 80),
          y: clamp(cur.py + dy, 8, window.innerHeight - 48),
        });
        return;
      }
      let { px, py, pw, ph } = cur;
      const right = cur.mode.includes("e");
      const bottom = cur.mode.includes("s");
      if (right) pw = clamp(cur.pw + dx, min.w, maxW);
      if (bottom) ph = clamp(cur.ph + dy, min.h, maxH);
      if (cur.mode.includes("w")) {
        pw = clamp(cur.pw - dx, min.w, maxW);
        px = cur.px + (cur.pw - pw);
      }
      if (cur.mode.includes("n")) {
        ph = clamp(cur.ph - dy, min.h, maxH);
        py = cur.py + (cur.ph - ph);
      }
      setSize({ w: pw, h: ph });
      setPos({ x: px, y: py });
    },
    [max.w, max.h, min.w, min.h]
  );

  useEffect(() => {
    const up = () => (g.current = null);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", up);
    };
  }, [onPointerMove]);

  const begin = (mode: Gesture["mode"]) => (e: React.PointerEvent) => {
    e.preventDefault();
    g.current = { mode, startX: e.clientX, startY: e.clientY, px: pos.x, py: pos.y, pw: size.w, ph: size.h };
  };

  const handle = "absolute h-4 w-4 z-10";
  return (
    <div
      className="fixed z-[75] flex flex-col overflow-hidden rounded-2xl border border-black/15 bg-white shadow-2xl ring-1 ring-black/5 dark:border-white/15 dark:bg-gray-900 dark:ring-white/10"
      style={{ left: pos.x, top: pos.y, width: size.w, height: size.h }}
      role="dialog"
      aria-label={title}
    >
      {/* title bar (drag handle) */}
      <div
        onPointerDown={begin("move")}
        className="flex shrink-0 cursor-move select-none items-center justify-between gap-2 border-b border-black/10 bg-gradient-to-r from-amber-500/[0.1] to-rose-500/[0.08] px-3.5 py-2 dark:border-white/10"
      >
        <span className="truncate text-[11px] font-bold uppercase tracking-widest text-gray-600 dark:text-gray-300">
          {title}
        </span>
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onClose}
          aria-label="Close"
          className="flex h-6 w-6 items-center justify-center rounded-md text-gray-400 transition hover:bg-black/5 hover:text-gray-700 dark:hover:bg-white/10 dark:hover:text-gray-200"
        >
          <XIcon className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* body */}
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>

      {/* corner resize handles */}
      <div onPointerDown={begin("nw")} className={`${handle} left-0 top-0 cursor-nwse-resize`} />
      <div onPointerDown={begin("ne")} className={`${handle} right-0 top-0 cursor-nesw-resize`} />
      <div onPointerDown={begin("sw")} className={`${handle} bottom-0 left-0 cursor-nesw-resize`} />
      <div onPointerDown={begin("se")} className={`${handle} bottom-0 right-0 cursor-nwse-resize`}>
        <span className="absolute bottom-1 right-1 h-2 w-2 border-b-2 border-r-2 border-gray-400/60" />
      </div>
    </div>
  );
}
