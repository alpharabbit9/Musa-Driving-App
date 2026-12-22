/** Beside the admin sign-in: a learner on a British road, and what the admin pages are for. */
export function AdminScene() {
  return (
    <section className="scene obsidian" aria-label="About the admin pages">
      <img
        className="scene__picture"
        src="/learner-road.webp"
        alt=""
        width={832}
        height={1040}
        fetchPriority="high"
      />
      <div className="scene__words">
        <h2 className="scene__title">Every learner, on the road to a pass</h2>
        <p className="scene__lead">
          Approve students, plan classes and check attendance, all in one place.
        </p>
      </div>
      <RoadSigns />
    </section>
  );
}

/**
 * The outlines of UK road signs, as a quiet pattern: warning, order, give way, stop and
 * information. Drawn here, in the same rounded line style as the icons.
 */
function RoadSigns() {
  return (
    <svg
      className="scene__signs"
      viewBox="0 0 440 72"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M36 8 68 62H4Z" />
      <path d="M36 22 55.5 55H16.5Z" />
      <circle cx="128" cy="36" r="30" />
      <circle cx="128" cy="36" r="22" />
      <path d="M220 64 188 10h64Z" />
      <path d="M220 50 200.5 17h39Z" />
      <path d="M299.6 6h24.8L342 23.6v24.8L324.4 66h-24.8L282 48.4V23.6Z" />
      <path d="M302.9 14h18.2L334 26.9v18.2L321.1 58h-18.2L290 45.1V26.9Z" />
      <rect x="374" y="6" width="60" height="60" rx="8" />
      <rect x="381" y="13" width="46" height="46" rx="4" />
    </svg>
  );
}
