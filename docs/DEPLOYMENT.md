# Deployment

## GitHub Pages

KindMeet is a static frontend-only site. The GitHub Actions workflow in `.github/workflows/deploy.yml` publishes the repository root to GitHub Pages when changes reach `main`.

In the repository's **Settings → Pages**, select **GitHub Actions** as the publishing source. After the workflow completes, open the URL shown in Pages. The site uses relative links and assets, so it works at a GitHub project URL.

No API URL, server, database, environment secrets, or provider credentials are required. Do not add a backend connection or real payment/identity flow to this Preview without separately redesigning and reviewing the product.

## Preview behavior

Sign-in and account creation accept any input in the browser, including blank fields, and make no account request. No age, email-format, or consent checks are performed. Credentials are ignored and never stored or sent. The local session and profile/interaction state are saved in local storage and restored across page refreshes in that browser; signing out ends the session. Sample profiles and all displayed activity are simulated. Checkout has no card fields and never takes payment; identity verification is informational only. Users should not enter sensitive information.

The GitHub Actions workflow publishes from `main`; changes made on a pull-request branch will not update the published Pages site until they are merged and the main-branch deployment runs.
