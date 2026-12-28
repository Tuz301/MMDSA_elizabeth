/** Line icons, drawn on a 24-unit grid. Always beside a word, never alone. */

const PATHS = {
  home: "M4 11.5 12 4.5l8 7M6.5 9.8V19.5h11V9.8M10 19.5v-5.5h4v5.5",
  bell: "M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5M4.5 16.5h15M10 19.5a2.2 2.2 0 0 0 4 0",
  drop: "M12 4c3.4 4 5.6 6.9 5.6 9.9a5.6 5.6 0 0 1-11.2 0C6.4 10.9 8.6 8 12 4ZM9.6 14.4a2.6 2.6 0 0 0 2.4 2.3",
  pin: "M12 20.5c4-4.3 6.3-7.5 6.3-10.500a6.3 6.3 0 0 0-12.6 0c0 3 2.3 6.2 6.3 10.500ZM12 12.300a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.600Z",
  people: "M9.5 11.500a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.400ZM3.5 19c.4-3 2.7-4.8 6-4.800s5.6 1.8 6 4.800M15.5 5.400a3 3 0 0 1 0 5.800M17.5 14.600c1.7.7 2.8 2.2 3 4.4",
  chart: "M5 19.500V12M10 19.500V5M15 19.500v-6M20 19.500V8.5",
  menu: "M5 7.500h14M5 12h14M5 16.500h14",
  search: "M11 17.500a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.8 15.8 20 20",
  next: "m9.5 6 6 6-6 6",
  plus: "M12 5.500v13M5.5 12h13",
  check: "m5.5 12.5 4.3 4.3 8.7-9.3",
  phone: "M7.5 4.500h2.300l1.5 4-2 1.500a10 10 0 0 0 4.7 4.700l1.5-2 4 1.500v2.300a2 2 0 0 1-2.2 2A14.5 14.5 0 0 1 5.5 6.700a2 2 0 0 1 2-2.200Z",
  close: "M6.5 6.500l11 11M17.5 6.500l-11 11",
  edit: "M5 19l.8-3.800L16 5l3 3L8.8 18.2 5 19ZM14 7l3 3",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
