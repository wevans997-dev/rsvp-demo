# rsvp-demo

Public demo of an event sign-up and planning site. The event, hosts, venue and guests are
all made up. Read README.md first.

- This project uses `wrangler.jsonc`, so use Wrangler here, not the `cf` CLI, for deploys and D1.
- Run `npm run check` and `npm run test:e2e` before committing.
- Nothing real goes in this repository: no real names, numbers, addresses, places or account
  identifiers. `npm run scrub` checks for a private list of words when `.scrub-terms` exists.
- The demo Worker has no text or email credentials and must never get any.
- Demo behaviour lives in `src/worker/demo.ts` and is switched on by the `DEMO` variable.
  Local development and the tests run with it off, as a normal event site.
- Theme values live in `src/web/theme.css`; event wording in `src/shared/event.ts`.
- The venue reaches the browser only through the API, after the event password. Never write
  it in `src/web`, `src/shared`, `index.html` or `public/`.
- Poster artwork is served only from `/art` past the event password. Never import it into the bundle.
- There is no CI and no deploy token in this repository. Deploys are run by hand: `npm run deploy`.
