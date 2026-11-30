import type { ReactNode } from 'react'
import type { FactIcon, Person } from './landingContent'

export function Avatar({ person }: { person: Person }) {
  return <span className={`eli-av eli-av-${person.tone}`}>{person.initials}</span>
}

export function PeopleList({ people }: { people: { person: Person, name: string, role: string }[] }) {
  return (
    <ul className="eli-people">
      {people.map(({ person, name, role }) => (
        <li key={name}>
          <Avatar person={person} />
          <span>{name}</span>
          <span>{role}</span>
        </li>
      ))}
    </ul>
  )
}

const iconShapes: Record<FactIcon, ReactNode> = {
  lock: (
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
    </>
  ),
  'person-add': (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M17 8v6M14 11h6" />
    </>
  ),
  cross: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="M4 12.5 9.5 18 20 6.5" />,
}

export function LineIcon({ name, size = 16 }: { name: FactIcon, size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {iconShapes[name]}
    </svg>
  )
}
