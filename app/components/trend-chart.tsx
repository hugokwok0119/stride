import { buildChart, type ChartSpec } from "@/lib/charts/series";

const legendItem = { display: "flex", alignItems: "center", gap: 5 } as const;
const swatch = (background: string, borderRadius: number) => <span style={{ width: 16, height: 9, borderRadius, background }} />;

// Chart standard v2.4: draws buildChart values and predictive edges; no maths here.
export function TrendChart({ spec, yTitle, format, forecastName = "Forecast", rangeName = "Nominal 80% range", caption, aria }: {
  spec: ChartSpec; yTitle: string; format: (v: number) => string; forecastName?: string; rangeName?: string; caption?: string; aria: string;
}) {
  const c = buildChart(spec);
  const { left, right, top, bottom } = c.plot;
  const pillY = bottom + 8, textY = pillY + 13;
  const m = c.marker;
  const markFill = m?.kind === "deadline" ? "#6D28D9" : "#15803D";
  return <div>
    <svg viewBox={`0 0 ${c.width} ${c.height}`} width="100%" role="img" aria-label={aria} style={{ display: "block", maxWidth: c.width, marginTop: 8 }}>
      {c.ticksY.map((t) => <g key={t.value}>
        <line x1={left} x2={right} y1={t.y} y2={t.y} stroke="#E7E7E2" />
        <text x={left - 6} y={t.y + 4} fontSize="11" fill="#5C6166" textAnchor="end">{format(t.value)}</text>
      </g>)}
      <line x1={left} x2={right} y1={bottom} y2={bottom} stroke="#B9BCC2" />
      {c.band && <path d={c.band} fill="#FFD9C2" />}
      {c.empty && <text x={c.x(-spec.horizon / 2)} y={(top + bottom) / 2} fontSize="12" fontWeight="600" fill="#5C6166" textAnchor="middle">No sessions yet</text>}
      {c.dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r="3" fill="#B9BCC2" />)}
      {c.past && <path d={c.past} fill="none" stroke="#FF6A13" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
      <path d={c.future} fill="none" stroke="#FF6A13" strokeWidth="2.5" strokeDasharray="6 5" strokeLinecap="round" strokeLinejoin="round" />
      {c.goal && <g>
        <circle cx={c.goal.x} cy={c.goal.y} r="6.5" fill="#FFFFFF" stroke="#15803D" strokeWidth="2.5" />
        <text x={c.goal.x - 11} y={c.goal.y - 9 < 10 ? c.goal.y + 4 : c.goal.y - 9} fontSize="11" fontWeight="700" fill="#15803D" textAnchor="end" stroke="#FFFFFF" strokeWidth="3" paintOrder="stroke">Goal {format(c.goal.value)}</text>
      </g>}
      {c.now.y != null && <circle cx={c.now.x} cy={c.now.y} r="5" fill="#121316" stroke="#FFFFFF" strokeWidth="2" />}
      {c.ticksX.map((t) => <text key={t.label} x={t.x} y={textY} fontSize="11" fill="#5C6166" textAnchor="middle">{t.label}</text>)}
      <rect x={c.now.x - 22} y={pillY} width="44" height="18" rx="9" fill="#121316" />
      <text x={c.now.x} y={textY} fontSize="11" fontWeight="700" fill="#FFFFFF" textAnchor="middle">Now</text>
      {m && <g>
        <path d={`M${m.x - 4} ${bottom + 7} L${m.x + 4} ${bottom + 7} L${m.x} ${bottom + 2} Z`} fill={markFill} />
        <rect x={m.pillX} y={pillY} width={m.pillWidth} height="18" rx="9" fill={markFill} />
        <path d={`M${m.pillX + 11} ${pillY + 4} L${m.pillX + 19} ${pillY + 6.5} L${m.pillX + 12.5} ${pillY + 9} L${m.pillX + 12.5} ${pillY + 14} L${m.pillX + 11} ${pillY + 14} Z`} fill="#FFFFFF" />
        {/* Static fill: the demo once lost this label when its colour came from a dynamic attribute. */}
        <text x={m.pillX + 21 + (m.pillWidth - 27) / 2} y={textY} fontSize="11" fontWeight="700" fill="#FFFFFF" textAnchor="middle">{m.label}</text>
      </g>}
      <text x={(left + right) / 2} y={c.height - 8} fontSize="12" fontWeight="600" fill="#121316" textAnchor="middle">Weeks from now (wk)</text>
      <text transform={`translate(14 ${(top + bottom) / 2}) rotate(-90)`} fontSize="12" fontWeight="600" fill="#121316" textAnchor="middle">{yTitle}</text>
    </svg>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", marginTop: 6, fontSize: 12, color: "var(--muted)" }}>
      {c.past && <>
        <span style={legendItem}><svg width="8" height="8" aria-hidden="true"><circle cx="4" cy="4" r="3" fill="#B9BCC2" /></svg>Sessions</span>
        <span style={legendItem}><svg width="20" height="6" aria-hidden="true"><line x1="0" x2="20" y1="3" y2="3" stroke="#FF6A13" strokeWidth="2.5" /></svg>Past trend</span>
      </>}
      <span style={legendItem}><svg width="20" height="6" aria-hidden="true"><line x1="0" x2="20" y1="3" y2="3" stroke="#FF6A13" strokeWidth="2.5" strokeDasharray="5 4" /></svg>{forecastName}</span>
      {c.band && <span style={legendItem}>{swatch("#FFD9C2", 2)}{rangeName}</span>}
      {m && <span style={legendItem}>{swatch(markFill, 5)}{m.kind === "deadline" ? "Deadline (weeks from now)" : "First sampled 50% point"}</span>}
      {c.goal && <span style={legendItem}><svg width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="#FFFFFF" stroke="#15803D" strokeWidth="2" /></svg>Goal</span>}
    </div>
    {caption && <p style={{ fontSize: 13, color: "var(--muted)", margin: "8px 0 0" }}>{caption}</p>}
  </div>;
}
