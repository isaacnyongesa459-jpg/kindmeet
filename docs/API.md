# API status

KindMeet is a frontend-only static site. It does not expose or call an API, connect to a database, or persist accounts on a server.

Sign-in and account creation accept any input locally, including blank fields, without age, email-format, or consent validation. Credentials are not stored or transmitted. The local session, profile, and interaction state are kept in this browser's local storage and restored across page refreshes/navigation. Signing out ends the local session; clearing the site's browser data removes local state.

The pages for discovery, likes, matches, messages, profile preferences, safety actions, community/events, Premium, verification, and operations are Preview surfaces. Their activity is simulated and does not affect real users, create subscriptions, conduct identity checks, send reports, or contact external services. No payment form or backend route exists in this frontend.
