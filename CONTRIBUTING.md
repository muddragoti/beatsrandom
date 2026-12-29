# Contributing

Thank you for helping. You need Node 22 or newer.

```sh
npm ci
npm run dev        # the web app, reloading as you edit
npm run check      # types, lint, tests, build: the same as CI
npm run test:e2e   # walks the built app in Chrome
```

Good places to start are in [docs/issues](docs/issues/).

## House rules

- **The core stays pure.** Nothing in `src/core` may import a package, touch the page or read a file. A test enforces it.
- **New statistics need a reference.** Add the expected values to `test/fixtures/make_reference.py`, computed by an established library or from the definition.
- **Never guess on someone's behalf.** If a value is unclear, leave it out and count it.
- **Write for a sales leader.** Plain words first, terms of art under "The statistics".
- **Never commit real leads.** Test data must be invented.

Update `CHANGELOG.md` when users would notice the change.
