export const Loading = () => <div className="skeleton" role="status" aria-label="Loading" />
export const Empty = ({ children }) => <div className="empty"><i className="adire" />{children}</div>
export const Avatar = ({ p, big }) => <span className={'avatar adire' + (big ? ' big' : '')} aria-hidden="true" style={p.photo_url ? { backgroundImage: `url("${p.photo_url}")` } : {}}>{!p.photo_url && p.name[0]}</span>
const paths = {
  Pass: 'M6 6l12 12M18 6L6 18', Like: 'M12 20S3 14.5 3 8.5A4.500 4.500 0 0 1 12 6a4.500 4.500 0 0 1 9 2.500C21 14.500 12 20 12 20Z', Save: 'M6 3h12v18l-6-4-6 4Z', Request: 'M4 12l16-8-6 17-3-7Z', Details: 'M12 11v6M12 7v.01',
  Discover: 'M12 20S3 14.5 3 8.5A4.5 4.5 0 0 1 12 6a4.5 4.5 0 0 1 9 2.5C21 14.5 12 20 12 20Z',
  Creators: 'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.300-3-5.3 3 1.2-6L3.400 9.300l6-.7Z',
  Concierge: 'M5 8h14l-1 12H6ZM9 8V6a3 3 0 0 1 6 0v2',
  Messages: 'M4 5h16v11H9l-5 4Z',
  Filter: 'M4 6h16M7 12h10M10 18h4',
  Profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c1-4 4-6 8-6s7 2 8 6',
  Admin: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6ZM9 12l2 2 4-4',
}
export const Icon = ({ name }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>
