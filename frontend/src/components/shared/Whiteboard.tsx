// Excalidraw wrapper for the System Design round.
//
// Excalidraw is lazy-loaded and isolated behind an ErrorBoundary — it's an
// import-fragile, heavy dependency and only this round needs it, so a failure
// here must not take down the rest of the app. `onApi` hands the parent the
// imperative API so it can screenshot the canvas every ~30s for the Gemini Vision
// pipeline (see SystemDesignRound). Fills its container's height.
//
// Tuned for an interview: a dotted grid + crisp/readable defaults, a compact "add
// component" palette pinned to the right (click to drop a labelled box at the centre of
// the view), and every "leave the app" / import / insert / library affordance removed.
import { lazy, Suspense, useRef } from "react";

import ErrorBoundary from "./ErrorBoundary";
import InterviewRoomLoader from "./InterviewRoomLoader";

// Minimal slice of Excalidraw's imperative API we need — typed loosely so we don't depend
// on the package's (import-fragile) type exports.
export interface WhiteboardApi {
  getSceneElements: () => readonly unknown[];
  getAppState: () => Record<string, unknown>;
  getFiles: () => Record<string, unknown>;
}

interface Props {
  onApi?: (api: WhiteboardApi) => void;
}

// The major architecture components: [label, strokeColor, fillColor].
const COMPONENTS: [string, string, string][] = [
  ["Client", "#1971c2", "#e7f5ff"],
  ["API Gateway", "#4263eb", "#edf2ff"],
  ["Load Balancer", "#6741d9", "#f3f0ff"],
  ["API Server", "#2f9e44", "#ebfbee"],
  ["Cache", "#e8590c", "#fff4e6"],
  ["Database", "#0c8599", "#e3fafc"],
  ["Message Queue", "#c2255c", "#fff0f6"],
  ["CDN", "#099268", "#e6fcf5"],
  ["Object Store", "#f08c00", "#fff9db"],
  ["Search Index", "#ae3ec9", "#f8f0fc"],
];

const ExcalidrawCanvas = lazy(async () => {
  const mod = await import("@excalidraw/excalidraw");
  const { Excalidraw, MainMenu } = mod;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const convert = (mod as any).convertToExcalidrawElements;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const FONT = (mod as any).FONT_FAMILY ?? { Helvetica: 2 };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const initialData: any = {
    appState: {
      gridSize: 20, // dotted grid → easier to align boxes
      currentItemFontFamily: FONT.Helvetica, // readable font (helps the Vision model + the candidate)
      currentItemRoughness: 0, // crisp lines instead of sketchy
    },
    libraryItems: [],
  };

  // Strip every import / export / insert / external affordance.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const uiOptions: any = {
    canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false },
    tools: { image: false },
  };

  const Canvas = ({ onApi }: Props) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const apiRef = useRef<any>(null);
    const nudge = useRef(0);

    const insert = (text: string, stroke: string, bg: string) => {
      const api = apiRef.current;
      if (!api || typeof convert !== "function") return;
      const st = api.getAppState();
      const z = st.zoom?.value ?? 1;
      const w = 160;
      const h = 58;
      const n = (nudge.current = (nudge.current + 1) % 8);
      // drop it at the centre of the current viewport (with a little stagger)
      const x = st.width / 2 / z - (st.scrollX ?? 0) - w / 2 + n * 16;
      const y = st.height / 2 / z - (st.scrollY ?? 0) - h / 2 + n * 16;
      const els = convert([
        {
          type: "rectangle",
          x,
          y,
          width: w,
          height: h,
          strokeColor: stroke,
          backgroundColor: bg,
          roughness: 0,
          roundness: { type: 3 },
          label: { text, fontFamily: FONT.Helvetica, fontSize: 16, strokeColor: stroke },
        },
      ]);
      api.updateScene({ elements: [...api.getSceneElements(), ...els] });
    };

    return (
      <div className="relative h-full w-full">
        <Excalidraw
          theme="dark"
          excalidrawAPI={(api: unknown) => {
            apiRef.current = api;
            onApi?.(api as WhiteboardApi);
          }}
          initialData={initialData}
          UIOptions={uiOptions}
        >
          <MainMenu>
            <MainMenu.DefaultItems.ClearCanvas />
            <MainMenu.DefaultItems.ChangeCanvasBackground />
            <MainMenu.DefaultItems.ToggleTheme />
          </MainMenu>
        </Excalidraw>

        {/* compact add-component palette, pinned top-right. Chips use a constant soft-gray
            (slate-300) so the component's own colour stays legible whether the canvas is
            in light or dark mode. */}
        <div className="pointer-events-auto absolute right-2 top-16 z-10 flex max-h-[calc(100%-5rem)] w-36 flex-col gap-1 overflow-y-auto">
          <div className="rounded-md bg-slate-300/90 px-2 py-1 text-[8px] font-bold uppercase tracking-widest text-slate-600 backdrop-blur">
            Add component
          </div>
          {COMPONENTS.map(([text, stroke, bg]) => (
            <button
              key={text}
              onClick={() => insert(text, stroke, bg)}
              title={`Add ${text}`}
              className="flex items-center gap-1.5 rounded-md border border-black/10 bg-slate-300/95 px-2 py-1 text-left text-[11px] font-semibold shadow-sm backdrop-blur transition hover:-translate-y-px hover:bg-slate-200 hover:shadow-md"
              style={{ color: stroke }}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: stroke }} />
              <span className="truncate">{text}</span>
            </button>
          ))}
        </div>
      </div>
    );
  };
  return { default: Canvas };
});

export default function Whiteboard({ onApi }: Props) {
  return (
    <ErrorBoundary
      fallback={<div className="p-6 text-sm text-amber-400">Whiteboard failed to load.</div>}
    >
      <div className="h-full min-h-[420px] w-full overflow-hidden rounded-lg border border-gray-800">
        <Suspense fallback={<InterviewRoomLoader message="Loading whiteboard…" />}>
          <ExcalidrawCanvas onApi={onApi} />
        </Suspense>
      </div>
    </ErrorBoundary>
  );
}
