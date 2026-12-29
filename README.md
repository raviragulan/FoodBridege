# FoodBridge (Supabase + Vercel Ready)

Food sharing and circular waste recovery platform across 25 Sri Lankan districts, configured for **Supabase (PostgreSQL)** and **Vercel**.

## 1. Set up Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New Query**, paste the contents of `supabase/schema.sql`, and click **Run**.
3. Go to **Project Settings → API** and copy:
   - **Project URL** (`SUPABASE_URL`)
   - **service_role** key (`SUPABASE_SERVICE_ROLE_KEY`) — keep this server-side only; never put it in `VITE_*` variables.

## 2. Deploy to Vercel

1. Push this project to GitHub (`.gitignore` excludes `node_modules/`, `dist/`, `.playwright-cli/`, `.aistudio/`, `.vercel/`, `.env*`, and logs so only needed project files are pushed).
2. Import the GitHub repository in [vercel.com/new](https://vercel.com/new).
3. `vercel.json` is already configured to build the Vite app to `dist/` and serve `/api/*` via `api/index.ts`.
4. Add these **Environment Variables** in Vercel (**Project Settings → Environment Variables**):
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `JWT_SECRET` (any long random string)
5. Click **Deploy**. On the first request against an empty Supabase database, FoodBridge seeds initial Sri Lanka district accounts and sample records automatically.

## Demo Accounts

- **Admin:** `admin@foodbridge.com` / `admin123`
- **Donor:** `cinnamon@hotel.com` / `user123`
- **Recipient:** `carehome@ngo.org` / `user123`
- **Recycler:** `info@ecocycle.lk` / `user123`
- **Volunteer:** `saman@volunteer.org` / `user123`
