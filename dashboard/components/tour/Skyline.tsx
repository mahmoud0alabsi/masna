// The welcome screen's background: a dot grid like drawing paper, fading out behind the words, over
// rows of the logo's factory roof. Colours are in globals.css.

const WIDTH = 3000;

/** A row of roofs: a wall up, the logo's round tip, a long slope down. */
function roofs(eaves: number, tooth: number, rise: number, shift: number): string {
  const r = 9;
  const slope = Math.hypot(tooth, rise);
  let d = `M${shift - tooth} ${eaves}`;
  for (let x = shift - tooth; x < WIDTH + tooth; x += tooth)
    d += `V${eaves - rise + r}Q${x} ${eaves - rise - 3} ${x + (tooth / slope) * r * 1.4} ${eaves - rise + (rise / slope) * r * 1.4}L${x + tooth} ${eaves}`;
  return `${d}V330H${shift - tooth}Z`;
}

// Back to front. Their heights are in a box 320 tall that stands on the bottom of the window.
const ROWS = [
  { name: 'back', d: roofs(172, 300, 96, 0) },
  { name: 'middle', d: roofs(238, 236, 76, 90) },
  { name: 'front', d: roofs(302, 190, 60, 40) },
];

export function Skyline() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="sky-dots absolute inset-0" />
      {/* Roofs keep their size on any width; only a short window makes them smaller. */}
      <svg viewBox={`0 0 ${WIDTH} 320`} preserveAspectRatio="xMidYMax slice" className="absolute inset-x-0 bottom-0 h-[min(320px,34vh)] w-full">
        {ROWS.map((row) => (
          <g key={row.name}>
            <linearGradient id={`sky-${row.name}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: `var(--sky-${row.name})` }} />
              <stop offset="1" style={{ stopColor: `var(--sky-${row.name}-foot)` }} />
            </linearGradient>
            <path d={row.d} fill={`url(#sky-${row.name})`} />
          </g>
        ))}
      </svg>
    </div>
  );
}
