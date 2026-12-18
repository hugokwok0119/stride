import type { StrengthGroup } from "@/lib/engine/types";

// Anatomy A1 from the approved demo (AnatomyA1.dc.html): exact geometry on a 140 × 320 grid, one side mirrored about x = 70.
type Shape = [StrengthGroup | null, string];
const ellipse = (cx: number, cy: number, rx: number, ry: number) => `M${cx - rx} ${cy} a${rx} ${ry} 0 1 0 ${2 * rx} 0 a${rx} ${ry} 0 1 0 ${-2 * rx} 0 Z`;
const FRONT: { center: Shape[]; side: Shape[]; lines: string } = {
  center: [
    [null, ellipse(70, 24, 15, 18)],
    [null, "M62 40 C62 46 60 50 56 53 L84 53 C80 50 78 46 78 40 Z"],
    [null, "M50 132 C58 137 64 139 70 139 C76 139 82 137 90 132 L92 146 C84 150 76 151 70 151 C64 151 56 150 48 146 Z"],
  ],
  side: [
    ["shoulders", "M40 57 C31 58 25 65 24 76 C24 82 26 86 28 88 C30 80 34 72 42 66 C44 62 44 59 40 57 Z"],
    ["chest", "M44 60 C52 57 64 57 69 60 L69 84 C62 90 50 89 42 82 C38 78 38 70 44 60 Z"],
    ["arms", "M28 90 C32 84 36 80 40 80 C41 90 40 102 36 110 C32 112 28 110 27 106 C26 100 26 94 28 90 Z"],
    ["arms", "M27 113 C30 115 34 115 36 113 C36 125 34 138 31 148 C29 150 26 150 25 148 C23 136 24 123 27 113 Z"],
    [null, ellipse(28, 157, 5, 7)],
    ["core", "M58 91 L69 91 L69 102 L58 102 C57 98 57 94 58 91 Z"],
    ["core", "M58 104 L69 104 L69 115 L58 115 C57 111 57 107 58 104 Z"],
    ["core", "M58 117 L69 117 L69 130 C65 130 61 129 59 127 Z"],
    ["core", "M43 86 C48 90 54 92 56 92 L57 126 C51 124 46 116 44 106 C42 98 42 92 43 86 Z"],
    ["legs", "M48 148 C56 152 64 154 68 156 C68 174 66 194 62 208 C58 212 52 212 49 208 C44 190 44 166 48 148 Z"],
    [null, ellipse(56, 216, 7, 5)],
    ["legs", "M50 224 C55 222 61 223 63 226 C63 246 60 268 57 286 C55 288 52 288 51 286 C48 268 47 246 50 224 Z"],
    [null, "M49 292 L60 292 C62 296 62 300 60 303 L45 303 C45 299 46 295 49 292 Z"],
  ],
  lines: "M44 74 C50 80 60 82 69 80 M32 62 C33 70 32 78 29 84 M30 116 C31 126 30 136 28 146 M55 154 C57 170 58 188 56 204 M62 158 C61 176 60 192 58 206 M57 230 C58 244 57 260 55 274",
};
const BACK: typeof FRONT = {
  center: [
    [null, ellipse(70, 24, 15, 18)],
    ["back", "M60 44 L80 44 C86 50 94 54 100 58 L70 86 L40 58 C46 54 54 50 60 44 Z"],
    ["core", "M58 120 C62 124 78 124 82 120 L82 134 C76 138 64 138 58 134 Z"],
  ],
  side: [
    ["shoulders", "M40 58 C31 59 25 66 24 77 C24 83 26 87 28 89 C30 81 34 73 42 67 C43 63 43 60 40 58 Z"],
    ["back", "M44 68 C52 74 62 82 69 88 L69 118 C60 116 50 108 46 98 C42 88 41 78 44 68 Z"],
    ["arms", "M28 91 C32 85 36 81 40 81 C41 91 40 103 36 111 C32 113 28 111 27 107 C26 101 26 95 28 91 Z"],
    ["arms", "M27 114 C30 116 34 116 36 114 C36 126 34 139 31 149 C29 151 26 151 25 149 C23 137 24 124 27 114 Z"],
    [null, ellipse(28, 158, 5, 7)],
    ["legs", "M48 136 C56 134 66 136 69 140 L69 164 C60 168 52 166 48 160 C46 152 46 144 48 136 Z"],
    ["legs", "M48 164 C56 168 64 168 68 166 L66 208 C60 212 52 212 49 208 C46 192 46 178 48 164 Z"],
    ["legs", "M50 222 C56 218 62 220 64 226 C64 246 60 266 57 284 L52 284 C48 266 47 244 50 222 Z"],
    [null, "M49 292 L60 292 C62 296 62 300 60 303 L45 303 C45 299 46 295 49 292 Z"],
  ],
  // The spine line sits in the centre group in the demo; drawing it with the side lines (and its mirror) is the same line.
  lines: "M70 48 L70 84 M50 80 C56 92 62 102 68 108 M50 150 C56 156 64 158 69 156 M57 170 L57 204 M57 226 C55 238 55 250 56 264",
};
// Tap areas, [group, x, y, width, height] on the same grid: each at least 44 × 44, reaching past the outline where a muscle is
// narrow, and never overlapping. The back figure's lower-back strip falls in the Back area; Core is tapped on the front.
type Hit = [StrengthGroup, number, number, number, number];
const FRONT_HITS: Hit[] = [["shoulders", 0, 48, 44, 44], ["shoulders", 96, 48, 44, 44], ["chest", 44, 46, 52, 44], ["arms", 0, 92, 44, 68], ["arms", 96, 92, 44, 68], ["core", 44, 90, 52, 52], ["legs", 44, 142, 52, 164]];
const BACK_HITS: Hit[] = [["shoulders", 0, 48, 44, 46], ["shoulders", 96, 48, 44, 46], ["back", 44, 42, 52, 88], ["arms", 0, 94, 44, 66], ["arms", 96, 94, 44, 66], ["legs", 44, 130, 52, 176]];

export const GROUP_NAMES: Record<StrengthGroup, string> = { chest: "Chest", shoulders: "Shoulders", arms: "Arms", back: "Back", core: "Core", legs: "Legs" };
// Heat by weekly sets: none, 1–4, 5–9, 10+ (demo A1 legend).
const HEAT = ["#E4E4DE", "#FFD0B3", "#FF9A5C", "#FF6A13"] as const;
const BODY = "#ECECE7";

function Figure({ name, figure, hits, level, selected, onSelect }: { name: string; figure: typeof FRONT; hits: Hit[]; level: Record<StrengthGroup, 0 | 1 | 2 | 3>; selected: StrengthGroup; onSelect(g: StrengthGroup): void }) {
  const shape = ([g, d]: Shape, i: number) => <path key={i} d={d} fill={g ? HEAT[level[g]] : BODY} {...(g === selected && { stroke: "#121316", strokeWidth: 2 })} />;
  return <figure className="muscle-figure">
    <div>
      <svg viewBox="0 0 140 320" width="140" height="320" role="img" aria-label={`${name} view, shaded by sets in the last 7 days`}>
        <g stroke="#FFFFFF" strokeWidth="1.6" strokeLinejoin="round" style={{ filter: "drop-shadow(0 0 1px #A9ADB3)" }}>
          {figure.center.map(shape)}
          {[undefined, "matrix(-1 0 0 1 140 0)"].map((transform) => <g key={transform ?? "left"} transform={transform}>
            {figure.side.map(shape)}
            <path d={figure.lines} fill="none" strokeWidth="1" />
          </g>)}
        </g>
      </svg>
      {/* The chip row below is the accessible control; these only enlarge the touch targets on the drawing. */}
      {hits.map(([g, left, top, width, height]) => <button key={`${g}${left}`} type="button" className="muscle-hit" data-group={g} aria-hidden="true" tabIndex={-1}
        style={{ left, top, width, height }} onClick={() => onSelect(g)} />)}
    </div>
    <figcaption>{name}</figcaption>
  </figure>;
}

export function MuscleMap({ level, selected, onSelect }: { level: Record<StrengthGroup, 0 | 1 | 2 | 3>; selected: StrengthGroup; onSelect(g: StrengthGroup): void }) {
  return <>
    <div className="muscle-figures">
      <Figure name="Front" figure={FRONT} hits={FRONT_HITS} level={level} selected={selected} onSelect={onSelect} />
      <Figure name="Back" figure={BACK} hits={BACK_HITS} level={level} selected={selected} onSelect={onSelect} />
    </div>
    <div className="heat-legend"><strong>Sets, last 7 days</strong>{["None", "1–4", "5–9", "10+"].map((label, i) => <span key={label}><i style={{ background: HEAT[i] }} />{label}</span>)}</div>
    <div role="group" aria-label="Muscle group" className="goal-chips muscle-chips">
      {(Object.keys(GROUP_NAMES) as StrengthGroup[]).map((g) => <button key={g} type="button" aria-pressed={g === selected} onClick={() => onSelect(g)}>{GROUP_NAMES[g]}</button>)}
    </div>
  </>;
}
