# Crafted Studio

A responsive website concept builder with live previews, editable estimates, customer project submissions, SQLite persistence, optional SMTP notifications, and a private owner dashboard.

## Run locally

Requires Node.js 22.13 or newer. From this folder:

1. Copy `.env.example` to `.env`.
2. To enable the private owner dashboard, set `ADMIN_PASSWORD` to a unique password with at least 12 characters. Set `ADMIN_USERNAME` if desired. The public website and quote calculator can run without this setting; admin sign-in stays disabled until it is configured.
3. Optional: configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `OWNER_EMAIL`, and `EMAIL_FROM` to enable both owner alerts and customer confirmations.
4. Run `npm install`, then `npm start`.
5. Open `http://localhost:3000`. The owner dashboard is at `/admin`.

The application stores projects in `data/projects.sqlite`; keep this file and back it up to preserve submissions. The owner inbox refreshes for new requests every 10 seconds while open and when you return to the dashboard tab. Project requests are still stored if email is not configured. Configure SMTP to send notifications. Use an SMTP account you control; no paid email provider is required by the app. Set `DATABASE_PATH` to choose a different persistent SQLite file.

## Change estimates

Edit `data/pricing.json` to adjust the four starting packages, their included page counts, maximum functional features and delivery windows, additional page rates, style-complexity rates, feature prices, and which features count as advanced functionality. The calculator selects the first package that covers the selected pages and functionality; pages beyond that package's included count are charged at the additional-page rate. Separately priced features and design complexity are itemized and added to the package price. The homepage is required. Estimates are recalculated by the server, not trusted from the browser, and reconfirmed with the customer before work begins.

## Production setup

Use a Node.js host that supports persistent disk storage for SQLite, keep `.env` private, set `NODE_ENV=production` to enable the secure session cookie, and serve the app over HTTPS. Restrict access to server backups and the SQLite database. The admin session expires after eight hours; failed logins are temporarily rate-limited.

Uploaded customer images are stored with their project specifications in SQLite. SVG, PNG, JPG, and WebP files up to 3 MB each are accepted.

## Publish on Cloudflare

The Cloudflare Worker uses D1 for project records and R2 for customer uploads. It does not need a local SQLite database or `.env` file. D1 and R2 have free-plan quotas; check Cloudflare's current limits for your expected traffic and storage. To keep customer uploads below R2's 10 GB-month free storage allowance, the app stops accepting uploads once its stored uploads total 8 GB. Requests without uploads can still be submitted.

1. Install Node.js 22.13 or newer, download/extract this project, and open a terminal in its folder.
2. Install the deployment tool and sign in to your free Cloudflare account:

   ```powershell
   npm.cmd install
   npx.cmd wrangler login
   ```

3. Create the database and upload bucket:

   ```powershell
   npx.cmd wrangler d1 create crafted-studio-db --binding DB --update-config
   npx.cmd wrangler r2 bucket create crafted-studio-uploads --binding UPLOADS --update-config
   ```

   These commands add the resource IDs to `wrangler.jsonc` automatically.
   If you connect GitHub to an existing Worker, its name must match the `name` in `wrangler.jsonc`. The current Worker is named `website-quote-builders`.
4. Set the private dashboard login. Wrangler will prompt you for each value:

   ```powershell
   npx.cmd wrangler secret put ADMIN_USERNAME
   npx.cmd wrangler secret put ADMIN_PASSWORD
   ```

   Use a unique password with at least 12 characters. Do not commit or share it.
5. Apply the database schema and publish:

   ```powershell
   npx.cmd wrangler d1 migrations apply DB --remote
   npx.cmd wrangler deploy
   ```

Wrangler prints the public URL when deployment succeeds. Open that URL for the website and add `/admin` for the private dashboard. Customer requests and uploaded images are stored in D1 and R2. The Cloudflare version does not send email notifications; review new requests in the dashboard. Requests already stored in your computer's SQLite database are not copied to Cloudflare.

To redeploy after changes, run `npx.cmd wrangler deploy` from the project folder. To connect a GitHub repository for automatic deployments instead, configure the same D1/R2 bindings and secrets in the Cloudflare dashboard and use the repository's `wrangler.jsonc`.
