// Decorative scenery shared by the welcome screen and daily overview.
export function Landscape() {
  return (
    <svg className="landscape" viewBox="0 0 610 180" preserveAspectRatio="xMaxYMax meet" aria-hidden="true">
      <circle cx="412" cy="80" r="64" fill="#fff6cc" opacity=".58" />
      <circle cx="412" cy="80" r="46" fill="#ffcd72" />
      <path
        fill="#fff"
        opacity=".85"
        d="M205 55q5-10 19-9a19 19 0 0 1 37 1q14-1 18 8ZM471 75q3-6 13-6a14 14 0 0 1 27 0q13 0 17 6Z"
      />
      <path
        fill="none"
        stroke="#376b60"
        strokeLinecap="round"
        strokeWidth="2"
        d="M307 35q6 0 9 5q2-6 9-7m4 17q5-1 8 3q2-5 7-6m-54 3q4 0 6 4q2-5 6-5"
      />
      <path fill="#b4decb" d="M80 180Q184 74 250 94T360 87T516 98L610 60V180Z" />
      <path fill="#84c4a8" d="M10 180Q139 110 210 116T353 122T525 82L610 104V180Z" />
      <path stroke="#264f43" strokeWidth="3" d="M523 80V29" />
      <path fill="#ed7853" d="M524 29q12-6 31 2l-9 6 8 8q-17-8-30-1Z" />
      <path fill="#4ea488" d="M89 180Q199 128 289 137C423 148 464 73 522 74Q558 74 610 109V180Z" />
      <path fill="#247966" d="M190 180Q301 141 373 149T536 127T610 117V180Z" />
      <path
        fill="#ffedbb"
        d="M525 74C413 100 542 119 431 143Q367 157 355 180H424Q415 165 472 144C550 116 430 103 525 74Z"
      />
      {[
        [185, 158, 0.48],
        [208, 156, 0.7],
        [255, 148, 0.43],
        [566, 144, 1],
        [593, 148, 1.45],
        [539, 144, 0.58],
        [308, 166, 0.7],
        [328, 168, 0.46],
      ].map(([x, y, s]) => (
        <path
          key={x}
          transform={`translate(${x} ${y}) scale(${s})`}
          fill="#155948"
          d="M-2 0V-13H-17L-6-33H-14L-5-49H-10L0-73L10-49H5L14-33H6L17-13H2V0Z"
        />
      ))}
      <path fill="#125746" d="M462 180Q540 126 610 128V180ZM90 180Q220 125 318 180Z" />
    </svg>
  );
}
