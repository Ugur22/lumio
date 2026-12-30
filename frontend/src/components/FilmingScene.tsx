// Calm editorial placeholder for video generation and source-image previews (edits & image-to-video).
// All motion is pure CSS transform/opacity in index.css and pauses cleanly under prefers-reduced-motion.

const SPROCKET_X = [6, 26, 46, 66, 86, 106, 126, 146, 166, 186];

function SprocketRow({ position }: { position: "top" | "bottom" }) {
  const edge = position === "top" ? "top-0 border-b" : "bottom-0 border-t";
  return (
    <div className={`pointer-events-none absolute inset-x-0 ${edge} h-4 overflow-hidden border-border/50 bg-surface/65`}>
      <div className="film-sprockets flex h-full w-[200%]">
        {[0, 1].map((tile) => (
          <svg
            key={tile}
            viewBox="0 0 200 16"
            preserveAspectRatio="none"
            className="h-full w-1/2 shrink-0 text-muted/45"
          >
            {SPROCKET_X.map((x) => (
              <rect key={x} x={x} y={4.5} width={8} height={7} rx={1.5} fill="currentColor" />
            ))}
          </svg>
        ))}
      </div>
    </div>
  );
}

function ViewfinderOverlay({ tone = "muted" }: { tone?: "muted" | "light" }) {
  const bracket = tone === "light" ? "border-white/75" : "border-accent/55";
  const trackBg = tone === "light" ? "bg-white/20" : "bg-border/70";
  const playhead =
    tone === "light"
      ? "linear-gradient(90deg, transparent, rgba(255,255,255,0.9), transparent)"
      : "linear-gradient(90deg, transparent, var(--accent), transparent)";
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="viewfinder-frame absolute inset-x-3.5 inset-y-6">
        <span className={`absolute left-0 top-0 size-3 rounded-tl-[2px] border-l-[1.5px] border-t-[1.5px] ${bracket}`} />
        <span className={`absolute right-0 top-0 size-3 rounded-tr-[2px] border-r-[1.5px] border-t-[1.5px] ${bracket}`} />
        <span className={`absolute bottom-0 left-0 size-3 rounded-bl-[2px] border-b-[1.5px] border-l-[1.5px] ${bracket}`} />
        <span className={`absolute bottom-0 right-0 size-3 rounded-br-[2px] border-b-[1.5px] border-r-[1.5px] ${bracket}`} />
      </div>
      {/* Quiet playhead sweep along a hairline track just above the lower sprockets. */}
      <div className={`absolute inset-x-4 bottom-[22px] h-[2px] overflow-hidden rounded-full ${trackBg}`}>
        <div className="film-playhead h-full w-1/3 rounded-full" style={{ background: playhead }} />
      </div>
    </div>
  );
}

// Seamless 200-unit horizontal tiles: start and end heights match so translating -50% never seams.
const FAR_RIDGE = "M0 64 Q35 46 72 58 T148 52 Q176 47 200 64";
const NEAR_RIDGE = "M0 78 Q42 62 86 74 T166 70 Q186 67 200 78";

export function FilmingScene() {
  return (
    <div aria-hidden="true" data-filming-scene="true" className="absolute inset-0 overflow-hidden bg-surface">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 74% 28%, color-mix(in srgb, var(--caution) 16%, transparent), transparent 54%), radial-gradient(circle at 22% 82%, color-mix(in srgb, var(--accent) 12%, transparent), transparent 58%)",
        }}
      />

      {/* Far parallax horizon pan */}
      <div className="film-pan-far pointer-events-none absolute inset-y-4 left-0 flex w-[200%]">
        {[0, 1].map((tile) => (
          <svg
            key={tile}
            viewBox="0 0 200 100"
            preserveAspectRatio="none"
            className="h-full w-1/2 shrink-0"
          >
            <circle cx={146} cy={28} r={9} fill="var(--caution)" opacity={0.34} />
            <path d={`${FAR_RIDGE} V100 H0 Z`} fill="var(--accent)" opacity={0.14} />
            <path d={FAR_RIDGE} fill="none" stroke="currentColor" strokeWidth={0.7} opacity={0.35} />
          </svg>
        ))}
      </div>

      {/* Near parallax ridge pan */}
      <div className="film-pan-near pointer-events-none absolute inset-y-4 left-0 flex w-[200%]">
        {[0, 1].map((tile) => (
          <svg
            key={tile}
            viewBox="0 0 200 100"
            preserveAspectRatio="none"
            className="h-full w-1/2 shrink-0"
          >
            <path d={`${NEAR_RIDGE} V100 H0 Z`} fill="var(--accent)" opacity={0.26} />
            <path d={NEAR_RIDGE} fill="none" stroke="currentColor" strokeWidth={0.9} opacity={0.6} />
          </svg>
        ))}
      </div>

      <SprocketRow position="top" />
      <SprocketRow position="bottom" />
      <ViewfinderOverlay tone="muted" />
    </div>
  );
}

export function SourcePreviewScene({
  src,
  kind,
  onError,
}: {
  src: string;
  kind: "image" | "video";
  onError?: () => void;
}) {
  return (
    <div aria-hidden="true" data-source-preview={kind} className="absolute inset-0 overflow-hidden bg-surface">
      <img
        src={src}
        alt=""
        draggable={false}
        onError={onError}
        className={
          kind === "video"
            ? "media-ken-burns size-full object-cover opacity-80"
            : "size-full scale-[1.03] object-cover opacity-65 blur-[2px]"
        }
      />
      <div
        className={
          kind === "video"
            ? "pointer-events-none absolute inset-0 bg-[#15120f]/25 backdrop-blur-[1px]"
            : "pointer-events-none absolute inset-0 bg-surface/35"
        }
      />
      {kind === "video" ? (
        <>
          <SprocketRow position="top" />
          <SprocketRow position="bottom" />
          <ViewfinderOverlay tone="light" />
        </>
      ) : (
        <div
          className="media-develop pointer-events-none absolute inset-y-0 left-0 w-1/2"
          style={{
            background:
              "linear-gradient(90deg, transparent, color-mix(in srgb, var(--surface) 55%, transparent) 45%, color-mix(in srgb, var(--caution) 20%, transparent) 55%, transparent)",
          }}
        />
      )}
    </div>
  );
}
