import type { CSSProperties, ReactNode } from 'react'

const PATHS: Record<string, ReactNode> = {
  clock: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.5V8l2.5 1.5" />
    </>
  ),
  'arrow-right': <path d="M3 8h10M9 4l4 4-4 4" />,
  globe: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12" />
    </>
  ),
  'person-add': (
    <>
      <circle cx="6.5" cy="5.5" r="2.5" />
      <path d="M2 13.5c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4M12.5 4.5v4M10.5 6.5h4" />
    </>
  ),
  shield: <path d="M8 2 3 4v4c0 3 2.2 5.1 5 6 2.8-.9 5-3 5-6V4z" />,
  'chevron-updown': <path d="m5 6 3-3 3 3M5 10l3 3 3-3" />,
  list: <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  home: <path d="M2.5 7 8 2.5 13.5 7v6a.5.5 0 0 1-.5.5H10V10H6v3.5H3a.5.5 0 0 1-.5-.5z" />,
  settings: (
    <>
      <circle cx="8" cy="8" r="2" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
    </>
  ),
  refresh: <><path d="M13 6a5 5 0 1 0 0 4M13 2v4H9" /></>,
  menu: <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  sidebar: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M6 3v10" />
    </>
  ),
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  projects: (
    <>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </>
  ),
  team: (
    <>
      <circle cx="6" cy="5.5" r="2.5" />
      <path d="M1.5 13.5c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4" />
      <path d="M10.5 3.2a2.5 2.5 0 0 1 0 4.6M12 9.8c1.6.5 2.5 1.8 2.5 3.7" />
    </>
  ),
  billing: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.5v7M10 6.2c-.4-.6-1.1-.9-2-.9-1.1 0-2 .5-2 1.4 0 2 4 .9 4 2.9 0 .9-.9 1.4-2 1.4-.9 0-1.7-.3-2.1-1" />
    </>
  ),
  support: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.3-.8.7-.8 1.3M8 11.5v.01" />
    </>
  ),
  user: (
    <>
      <circle cx="8" cy="6" r="2.5" />
      <path d="M3 13.5c.6-2.3 2.6-3.5 5-3.5s4.4 1.2 5 3.5" />
    </>
  ),
  logout: <path d="M6 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1H6M10 11l3-3-3-3M13 8H6" />,
  'chevron-up': <path d="m4 10 4-4 4 4" />,
  'arrow-left': <path d="M13 8H3M7 4 3 8l4 4" />,
  check: <path d="m3.5 8.5 3 3 6-7" />,
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5" />
    </>
  ),
  external: <path d="M9.5 2.5h4v4M13.5 2.5l-6 6M12 9.5V12a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 12V5.5A1.5 1.5 0 0 1 4 4h2.5" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3 3" />
    </>
  ),
  'chevron-down': <path d="m4 6 4 4 4-4" />,
  'chevron-left': <path d="m10 3-5 5 5 5" />,
  'chevron-right': <path d="m6 3 5 5-5 5" />,
  plus: <path d="M8 3v10M3 8h10" />,
  alert: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 5v3.5M8 11v.01" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 7.5V11M8 5v.01" />
    </>
  ),
  lock: (
    <>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  dots: (
    <>
      <circle cx="8" cy="3.5" r="1.2" />
      <circle cx="8" cy="8" r="1.2" />
      <circle cx="8" cy="12.5" r="1.2" />
    </>
  ),
}

const FIGMA_PATHS: Record<string, ReactNode> = {
  bot: (
    <>
      <rect x="4" y="8" width="16" height="11" rx="3" />
      <path d="M12 4v4M9 13h.01M15 13h.01M2 13v2M22 13v2" />
    </>
  ),
  git: (
    <>
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="6" cy="18" r="2.2" />
      <circle cx="18" cy="9" r="2.2" />
      <path d="M6 8.2v7.6M18 11.2c0 3.5-4 3.3-10.4 5.4" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15V4m-4.5 4.5L12 4l4.5 4.5" />
      <path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
    </>
  ),
  terminal: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2" />
      <path d="m7 9.5 3 2.5-3 2.5M12.5 15H17" />
    </>
  ),
  template: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="2" />
      <path d="M3.5 9h17M9.5 9v11" />
    </>
  ),
  wand: (
    <>
      <path d="m4 20 11-11M13 7l4 4" />
      <path d="M18 3v3m-1.5-1.5h3M20 9.5v2M19 10.5h2M10 3.5v2M9 4.5h2" />
    </>
  ),
}

export type IconName = keyof typeof PATHS | keyof typeof FIGMA_PATHS

type Props = { name: IconName; large?: boolean; className?: string; style?: CSSProperties }

export function Icon({ name, large, className, style }: Props) {
  const cls = ['ic', large ? 'ic-lg' : '', className ?? ''].filter(Boolean).join(' ')
  const figmaPath = FIGMA_PATHS[name]
  return (
    <svg className={cls} style={style} viewBox={figmaPath ? '0 0 24 24' : '0 0 16 16'} aria-hidden="true">
      {figmaPath || PATHS[name]}
    </svg>
  )
}
