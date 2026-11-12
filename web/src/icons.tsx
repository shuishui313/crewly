const paths = {
  logo: 'M11 5.5H8a4 4 0 0 0 0 8h3m2 5h3a4 4 0 1 0 0-8h-3M9 16l6-8',
  hash: 'M10 4 7 20M17 4l-3 16M5 9h15M4 15h15',
  plus: 'M12 5v14M5 12h14',
  chat: 'M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.4-2.7A7.5 7.5 0 1 1 20 11.5Z',
  settings: 'm10 3-.6 2.1-1.6.9-2.2-.5-2 3.5L5 10.6v2.8L3.6 15l2 3.5 2.2-.5 1.6.9.6 2.1h4l.6-2.1 1.6-.9 2.2.5 2-3.5-1.4-1.6v-2.8L20.4 9l-2-3.5-2.2.5-1.6-.9L14 3z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  panel: 'M5 5h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm9 0v14',
  menu: 'M4 6h16M4 12h16M4 18h16',
  at: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0v1a2.5 2.5 0 0 0 5 0v-1a9 9 0 1 0-4 7.5',
  send: 'M12 19V5m-6 6 6-6 6 6',
  reply: 'm10 6-5 5 5 5m-5-5h8a6 6 0 0 1 6 6v1',
  close: 'm6 6 12 12M18 6 6 18',
  info: 'M12 11v5m0-8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  shield: 'M12 3 5 6v5c0 4.5 3 7.5 7 10 4-2.5 7-5.5 7-10V6l-7-3Zm0 5v4m0 3h.01',
}

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg className="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}
