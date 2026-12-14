# API status

KindMeet is a frontend-only static site. It does not expose or call an API, connect to a database, or persist accounts on a server.

Sign-in and account creation accept any input locally, including blank fields, without age, email-format, or consent validation. Credentials are not stored or transmitted. Profile and interaction state is kept in the current browser's local storage. Clearing that site's browser data removes the local state.

The pages for discovery, likes, matches, messages, profile preferences, safety actions, community/events, Premium, verification, and operations are Preview surfaces. Their activity is simulated and does not affect real users, create subscriptions, conduct identity checks, send reports, or contact external services. No payment form or backend route exists in this frontend.
