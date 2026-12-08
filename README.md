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

## Publish on Cloudflare with Supabase

The Cloudflare Worker serves the site and API. Supabase stores project submissions in Postgres and customer uploads in a private Storage bucket. The Worker uses a server-side service-role key; never put that key in frontend code, commit it, or send it in chat. Supabase plan limits and billing can change, so check the current plan and usage limits before creating a project.

1. Create a Supabase project in your account.
2. In the Supabase SQL Editor, run the contents of [`supabase/schema.sql`](./supabase/schema.sql). This creates the tables and a private `customer-uploads` bucket. Row-level security is enabled; only the Worker’s server-side service key should access customer data.
3. In the Cloudflare Worker settings, add these secrets:

   - `SUPABASE_URL`: the Project URL from Supabase.
   - `SUPABASE_SERVICE_ROLE_KEY`: the server-side service-role/secret key from Supabase. Do not use a publishable/anon key.
   - `ADMIN_USERNAME`: your private dashboard username.
   - `ADMIN_PASSWORD`: a unique password with at least 12 characters.

   You can also add them from this project directory with `npx.cmd wrangler secret put SECRET_NAME`. Wrangler prompts for the value without adding it to source files.
4. Install dependencies and sign in to Cloudflare:

   ```powershell
   npm.cmd install
   npx.cmd wrangler login
   ```

5. Deploy the Worker:

   ```powershell
   npx.cmd wrangler deploy
   ```

Wrangler prints the public URL when deployment succeeds. Open that URL for the website and add `/admin` for the private dashboard. The Cloudflare version does not send email notifications; review new requests in the dashboard. Requests already stored in your computer's SQLite database are not copied to Supabase.

The D1 database created during the previous Cloudflare setup is no longer used by this version and has not been deleted or migrated. Leave it untouched until you confirm it contains no data you need. The R2 checkout was not completed; this version does not require an R2 subscription or bucket.

To redeploy after changes, run `npx.cmd wrangler deploy` from the project folder. If you connect GitHub to Cloudflare Builds, configure the Supabase secrets in Cloudflare before deploying this version.
