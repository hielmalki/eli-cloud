export type AvatarTone = 1 | 2 | 3 | 4

export type Person = {
  initials: string
  tone: AvatarTone
}

export type FactIcon = 'lock' | 'person-add' | 'cross' | 'check'

export const bigCloudAsks = [
  'Accounts, regions, IAM roles and policies',
  'Containers, registries and build pipelines',
  'A login system, sessions and permissions',
  'Networking, certificates and domains',
  'A bill you can’t predict',
]

export const eliAsks = [
  'A name for your project',
  'One message pasted into your agent',
  'The email addresses of the people it’s for',
]

export const steps = [
  {
    title: 'Create a project',
    text: 'Give it a name. It gets its own address and starts out private, visible to you alone.',
    time: '10 seconds',
  },
  {
    title: 'Paste one message',
    text: 'Your agent connects through our MCP server, checks the app runs, and asks to publish. You approve it, then we build it and switch it on.',
    time: 'About two minutes',
  },
  {
    title: 'Share it',
    text: 'Add colleagues by email. They sign in and use it. When you change something, ask your agent to publish again.',
    time: 'As long as it takes to type a name',
  },
]

export const sharingFacts: { icon: FactIcon, title: string, text: string }[] = [
  {
    icon: 'lock',
    title: 'Private by default.',
    text: 'A forwarded link opens nothing for someone who isn’t on the list.',
  },
  {
    icon: 'person-add',
    title: 'Person by person.',
    text: 'You own it, the people you add use it. Nobody has to learn roles.',
  },
  {
    icon: 'cross',
    title: 'Removal that sticks.',
    text: 'Take someone off and their next click is refused, even if they’re still signed in.',
  },
  {
    icon: 'check',
    title: 'No login to build.',
    text: 'Sign-in and two-step verification come with the platform, not your code.',
  },
]

export const projectOwner: Person = { initials: 'Y', tone: 1 }

export const heroPeople: { person: Person, name: string, role: string }[] = [
  { person: projectOwner, name: 'You', role: 'Owner' },
  { person: { initials: 'LF', tone: 2 }, name: 'Lena Fischer', role: 'Member' },
  { person: { initials: 'JW', tone: 3 }, name: 'Jonas Weber', role: 'Member' },
]

export const sharePeople: { person: Person, name: string, role: string }[] = [
  { person: projectOwner, name: 'You', role: 'Owner' },
  { person: { initials: 'LF', tone: 2 }, name: 'Lena Fischer', role: 'Member' },
  { person: { initials: 'SK', tone: 4 }, name: 'Sofia Keller', role: 'Member' },
]

export const safetyCards = [
  {
    title: 'Every app in its own box',
    text: 'Its own runtime, its own permissions, its own data. It can’t reach the platform or anyone else’s app.',
  },
  {
    title: 'You approve each version',
    text: 'Your agent asks before anything goes live, and shows what it ships and what it needs.',
  },
  {
    title: 'Bad update? Nothing breaks',
    text: 'The running version stays up until the new one passes its checks. Switch back with one click.',
  },
  {
    title: 'Secrets stay secret',
    text: 'API keys go to the app only. Your agent and your colleagues never see them.',
  },
  {
    title: 'Admins can’t peek',
    text: 'Our operators see that an app exists and whether it runs. Not what’s inside.',
  },
  {
    title: 'Hosted in the EU',
    text: 'Apps run in Frankfurt. Every change to who has access is written to an audit log.',
  },
]

export const examples: { title: string, text: string, people: Person[], label: string }[] = [
  {
    title: 'Expense tracker',
    text: 'Snap a receipt, send the month to accounting.',
    people: [
      projectOwner,
      { initials: 'LF', tone: 2 },
      { initials: 'JW', tone: 3 },
      { initials: 'SK', tone: 4 },
    ],
    label: '4 people',
  },
  {
    title: 'Sprint board',
    text: 'Exactly the columns your team uses. No more, no less.',
    people: [projectOwner, { initials: 'LF', tone: 2 }, { initials: 'AB', tone: 3 }],
    label: '3 people',
  },
  {
    title: 'Shift plan',
    text: 'Who covers the service desk next week.',
    people: [projectOwner, { initials: 'AB', tone: 3 }],
    label: '2 people',
  },
  {
    title: 'Wiki search',
    text: 'Finds the page you know exists, ranked the way your team thinks.',
    people: [
      { initials: 'LF', tone: 2 },
      projectOwner,
      { initials: 'JW', tone: 3 },
      { initials: 'SK', tone: 4 },
    ],
    label: '6 people',
  },
  {
    title: 'Invoice check',
    text: 'Flags the three mistakes suppliers always make.',
    people: [projectOwner],
    label: 'Just you, for now',
  },
  {
    title: 'Prototype for a client',
    text: 'A clickable idea, shown to two people, gone when it’s done.',
    people: [projectOwner, { initials: 'MK', tone: 4 }],
    label: '2 people',
  },
]

export const nameMeanings: { letters: [string, string][], note: string }[] = [
  {
    letters: [['E', 'very '], ['L', 'ittle '], ['I', 'dea']],
    note: 'deserves a place to live',
  },
  {
    letters: [['E', 'levate '], ['L', 'ittle '], ['I', 'deas']],
    note: 'from your laptop to your team',
  },
  {
    letters: [['Eli', 'as']],
    note: 'the reason it has a name at all',
  },
]

export const faqEntries = [
  {
    question: 'Which agents work with it?',
    answer: 'Codex and Claude Code, through one MCP server. More clients will follow. Git push, ZIP upload and a command line tool are planned for people who prefer them.',
  },
  {
    question: 'What kind of apps can I host?',
    answer: 'Web apps with a backend. Node.js comes first; other languages later. If it needs a database, it can ask for its own PostgreSQL.',
  },
  {
    question: 'Do I need AWS, Docker or a credit card?',
    answer: 'No. Your agent uploads the source and we build it. During the beta it’s free, and you won’t need a card to start.',
  },
  {
    question: 'Can colleagues who don’t code use it?',
    answer: 'Yes. For them it’s a link and a sign-in, like any doc you share. They never see setup steps, code or settings.',
  },
  {
    question: 'What will it cost later?',
    answer: 'A plan with a generous amount included, plus a small charge if you go beyond it. We’ll publish prices and give at least 30 days’ notice before anything changes.',
  },
  {
    question: 'Can my company set its own rules?',
    answer: 'That’s where we’re headed: company sign-in and your own limits on what apps may do. If you need it soon, tell us when you sign up, it helps us decide what comes next.',
  },
]
