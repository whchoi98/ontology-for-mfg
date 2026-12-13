// web/components/SCMMap.tsx
"use client";
import { ComposableMap, Geographies, Geography, Line, Marker } from "react-simple-maps";
import type { TradeLane } from "@/lib/types";

const REGION_COORDS: Record<string, [number, number]> = {
  KR: [127.5, 36.5], CN: [104.1, 35.8], VN: [108.3, 14.0],
  MX: [-102.5, 23.6], PL: [19.1, 51.9], US: [-95.7, 37.0], IN: [78.9, 20.6],
};

// Map marks. The base map stays on the graphite ramp; hue is a lane's state
// (the status colours of globals.css) and nothing else.
const SURFACE = "#0f0f10";      // ink-975 — the card behind the map
const LAND = "#232325";         // ink-800
const LAND_BORDER = "#141415";  // ink-950
const NODE = "#ededed";         // ink-100
const NODE_LABEL = "#a1a1a6";   // ink-400
const LANE = "#6b6b72";         // no regulation tag
const LANE_FLAGGED = "#e0a53a"; // warn — IRA / USMCA / CBAM applies
const LANE_DROPPED = "#f0676a"; // bad — blocked by the reroute
const LANE_ADDED = "#4cc38a";   // ok — proposed by the reroute

interface SCMMapProps {
  lanes: TradeLane[];
  droppedIds?: string[];
  addedIds?: string[];
}

export function SCMMap({ lanes, droppedIds = [], addedIds = [] }: SCMMapProps) {
  const flagged = (regs: string[]) =>
    regs.includes("IRA-30D") || regs.includes("USMCA-Auto75") || regs.includes("CBAM");

  // Flagged lanes are drawn after the plain ones: both directions of a region
  // pair share one path, and the plain lane must not cover the flagged one.
  const normal = lanes.filter((l) => !droppedIds.includes(l.id) && !addedIds.includes(l.id));
  const ordered = [...normal.filter((l) => !flagged(l.regulations)), ...normal.filter((l) => flagged(l.regulations))];

  return (
    <div className="border border-ink-700 rounded-lg bg-ink-975 overflow-hidden">
      <ComposableMap projection="geoMercator" projectionConfig={{ scale: 110 }} width={800} height={400}>
        <Geographies geography="https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json">
          {({ geographies }) => geographies.map((geo) => (
            <Geography key={geo.rsmKey} geography={geo} fill={LAND} stroke={LAND_BORDER} strokeWidth={0.5} />
          ))}
        </Geographies>

        {/* Normal lanes rendered first (below highlights) */}
        {ordered.map((l) => {
          const o = REGION_COORDS[l.origin_region];
          const d = REGION_COORDS[l.dest_region];
          if (!o || !d) return null;
          const isFlagged = flagged(l.regulations);
          return (
            <Line
              key={l.id}
              from={o}
              to={d}
              stroke={isFlagged ? LANE_FLAGGED : LANE}
              strokeWidth={isFlagged ? 1.25 : 1}
              strokeOpacity={isFlagged ? 0.85 : 0.4}
            />
          );
        })}

        {/* Dropped lanes — dashed, reduced opacity */}
        {lanes
          .filter((l) => droppedIds.includes(l.id))
          .map((l) => {
            const o = REGION_COORDS[l.origin_region];
            const d = REGION_COORDS[l.dest_region];
            if (!o || !d) return null;
            return (
              <Line
                key={`drop-${l.id}`}
                from={o}
                to={d}
                stroke={LANE_DROPPED}
                strokeWidth={1.5}
                strokeOpacity={0.7}
                strokeDasharray="4 3"
              />
            );
          })}

        {/* Added lanes — solid, with a label at the midpoint */}
        {lanes
          .filter((l) => addedIds.includes(l.id))
          .map((l) => {
            const o = REGION_COORDS[l.origin_region];
            const d = REGION_COORDS[l.dest_region];
            if (!o || !d) return null;
            // Midpoint for the "신규" label
            const mx = (o[0] + d[0]) / 2;
            const my = (o[1] + d[1]) / 2 - 3;
            return (
              <g key={`add-${l.id}`}>
                <Line
                  from={o}
                  to={d}
                  stroke={LANE_ADDED}
                  strokeWidth={1.5}
                />
                <Marker coordinates={[mx, my]}>
                  <text
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={9}
                    fill={LANE_ADDED}
                    stroke={SURFACE}
                    strokeWidth={2.5}
                    strokeLinejoin="round"
                    paintOrder="stroke"
                  >
                    신규
                  </text>
                </Marker>
              </g>
            );
          })}

        {/* Country markers */}
        {Object.entries(REGION_COORDS).map(([r, c]) => (
          <Marker key={r} coordinates={c}>
            <circle r={3} fill={NODE} stroke={SURFACE} strokeWidth={1} />
            <text
              x={6}
              y={3.5}
              fontSize={10}
              fill={NODE_LABEL}
              stroke={SURFACE}
              strokeWidth={2.5}
              strokeLinejoin="round"
              paintOrder="stroke"
              style={{ fontFamily: "var(--font-mono)" }}
            >
              {r}
            </text>
          </Marker>
        ))}
      </ComposableMap>

      {/* Legend — the only place the lane colours are named. A reroute entry
          shows only while such a lane is on the map (filters can hide it). */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-ink-700 px-4 py-2 text-2xs text-ink-500">
        <LegendItem color={LANE} label="일반" />
        <LegendItem color={LANE_FLAGGED} label="규제 대상" />
        {lanes.some((l) => droppedIds.includes(l.id)) && <LegendItem color={LANE_DROPPED} label="차단" dashed />}
        {lanes.some((l) => addedIds.includes(l.id)) && <LegendItem color={LANE_ADDED} label="신규" />}
      </div>
    </div>
  );
}

function LegendItem({ color, label, dashed = false }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className={dashed ? "w-4 border-t-2 border-dashed" : "w-4 border-t-2"}
        style={{ borderColor: color }}
      />
      {label}
    </span>
  );
}
