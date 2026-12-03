/** Public Welcome destinations. Do not invent links to unfinished policy or support pages. */
export const footerSections = [
  { id: 'marketplace', title: 'Marketplace', items: [
    { title: 'Resale', href: '#listing-demo-heading' },
    { title: 'Shop', href: '#shop-demo-heading' },
    { title: 'How UU works', href: '#welcome-transaction' },
  ] },
  { id: 'community', title: 'Community', items: [
    { title: 'Our vision', href: '#welcome-vision-heading' },
    { title: 'Campus markets', href: '#welcome-vision-heading' },
    { title: 'Announcements', action: 'announcements' },
  ] },
  { id: 'support', title: 'Support', items: [
    { title: 'Safety & trust', href: '#welcome-trust-heading' },
    { title: 'Reporting concerns', href: '#welcome-reporting' },
    { title: 'Payment information', href: '#welcome-payments' },
    { title: 'Clear agreements', href: '#welcome-agreements' },
  ] },
] as const
