export function Brand() {
  return (
    <span className="brand">
      <img width="36" height="36" alt="" src="/favicon.svg" />
      <span>
        Portlog
        {import.meta.env.VITE_BETA_REVISION && (
          <small className="beta-label">Beta · Live data</small>
        )}
      </span>
    </span>
  );
}

const paths = {
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  edit: 'M4 15L16 3l5 5L9 20l-6 1zM13 6l5 5',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  key: 'M13 11a5 5 0 1 1 2 2l-3 3H9v3H6v2H3v-4z',

  nominations: 'M6 4H4v17h16V4h-2M9 3h6v4H9zM8 12h8M8 16h5',
  vessels: 'M3 12l9-4 9 4-3 6M3 12l3 6M6 10V5h12v5M12 2v3M12 8v8M2 20q3 2 6 0t7 0 7 0',
  requests: 'M14 7l4-4a6 6 0 0 0-8 7L3 17a3 3 0 0 0 4 4l7-7a6 6 0 0 0 7-8l-4 4z',
  data: 'M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0v12a9 3 0 0 0 18 0V6M3 12a9 3 0 0 0 18 0',
  plus: 'M5 12h14M12 5v14',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  filters:
    'M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  down: 'M6 9l6 6 6-6',
  menu: 'M3 6h18M3 12h18M3 18h18',
  right: 'M9 5l7 7-7 7',
};
export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
