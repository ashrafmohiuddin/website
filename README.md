# sashraf.in

Static site on Netlify (deploys from this repo). Full-size photos are served from Cloudflare R2 at img.sashraf.in.

## Photography

Drop finished edits in `photos/Done/` and run `node photos/publish.mjs`. Everything else is in [photos/README.md](photos/README.md).

## Security Setup

### Already added in repo

- `netlify.toml` security headers (HSTS, CSP, frame protection, nosniff)
- `.well-known/security.txt` for responsible disclosure
- `robots.txt` blocks common AI training crawlers
- Photography page is isolated (no links back to portfolio)

### Enable in Cloudflare dashboard (manual)

For `sashraf.in` and `photography.sashraf.in`:

1. **Bot Fight Mode** -> ON
2. **AI Labyrinth** -> ON (optional extra bot disruption)
3. **Security.txt** in Cloudflare can stay disabled if using repo file at `/.well-known/security.txt`
4. **Always Use HTTPS** -> ON
5. **Browser Integrity Check** -> ON

### Photography subdomain (one-way sharing)

1. In Netlify -> Domain settings -> add `photography.sashraf.in`
2. In Cloudflare DNS -> CNAME `photography` -> your Netlify site
3. Share only: `https://photography.sashraf.in`

Main site (`sashraf.in`) links to photography in a new tab.
Photography page has no navigation back to portfolio/personal details.
