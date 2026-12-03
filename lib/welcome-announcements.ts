/** Public editorial content. Update as release status changes; no user data or network. */
export const welcomeAnnouncements = [
  { id: 'updates', label: 'Updates', heading: 'Building UU, step by step.', intro: 'Usual & Unusual is an independent marketplace built around the Western student community. We are introducing features in stages, with an emphasis on privacy, security, and a reliable transaction experience.', items: [
    { title: 'Online payments · In testing', text: 'Our online payment integration is built around Stripe. Availability will expand as testing is completed. This is not a guarantee of refunds or payment protection.' },
    { title: 'Shop subscriptions', text: 'Shop is designed as a paid membership. Automated subscription billing is not yet available.' },
    { title: 'Interac e-Transfer', text: 'Direct transfer integration is not available. Related security features are still in development.' },
  ] },
  { id: 'vision', label: 'Our vision', heading: 'A marketplace beyond the screen.', intro: 'Our goal is to make everyday exchanges easier, support student-run businesses, and connect online shopping with campus life.', items: [
    { title: 'Student entrepreneurship', text: 'Help students build an online storefront and discover customers within their community.' },
    { title: 'Campus pop-ups', text: 'We hope to connect shops with physical campus markets, booth locations and schedules. These are future plans, not current partnerships.' },
    { title: 'Responsible growth', text: 'We want to introduce new capabilities carefully, with clear expectations about what is available.' },
  ] },
  { id: 'features', label: 'Features', heading: 'Explore UU.', intro: 'Learn how the platform is designed to connect discovery, conversation and exchange. Feature availability may vary as testing progresses.', items: [
    { title: 'Resale', text: 'Buy and sell everyday items within the campus community.' },
    { title: 'Shop', text: 'Build a storefront, manage products and develop a reputation.' },
    { title: 'Offers & Agreements', text: 'Negotiate price and fulfillment, then confirm the agreed terms.' },
    { title: 'Orders & Reviews', text: 'Track the exchange and share feedback after completion.' },
  ] },
] as const
