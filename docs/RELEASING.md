# Releasing

1. Write the version into `package.json` and the release into `CHANGELOG.md`. Merge that as a pull request.
2. Look at what the last version on npm had and this one does not: `npm pack` for both, and compare the `.d.ts` files.
3. Push a tag matching the version on `main`, such as `v0.3.0`, or start the Publish workflow by hand on `main`. It runs every check, then publishes the version if npm does not have it yet. So it can be started again after a failure.

A version with a suffix, such as `0.3.0-beta.1`, goes to the `next` channel and nobody gets it who did not ask for it.

A version on npm cannot be taken back or replaced. What went wrong is put right with the next one.

## Check both signing implementations

Keep the root `package.json` with the compiled `dist` directory. Public exports select the split modules in `dist/node` on Node and the individual modules in `dist` for browsers, Bun and Deno. Node uses its native signer. Browsers use Web Crypto for ordinary Binance requests and the portable noble signer for urgent orders. Bun and Deno use the portable signer. The smoke test compares both implementations in the installed package and checks that the price pages omit signing code. Run `bun run smoke --test-built` to include the full suite against the installed JavaScript.

A website that serves raw modules and uses a handwritten import map also needs a mapping for `#hmac` alongside its existing noble mappings. For example, when the package is served under `/vendor/connectors/`, merge this scope into the map.

```json
{
  "scopes": {
    "/vendor/connectors/dist/": {
      "#hmac": "/vendor/connectors/dist/core/browser-hmac.js"
    }
  }
}
```

## The very first version

npm lets a workflow publish without a token once the package trusts it, and only a package that exists can. So the first version went up by hand, as `0.1.0-beta.0`, by somebody who may publish under `@pairlens` and has two-factor sign-in:

```bash
npm login
bun install
npm publish --tag next
npm trust github @pairlens/fast-exchange-connectors \
  --repo Pairlens/fast-exchange-connectors --file publish.yml --allow-publish
```

`npm publish` builds the package first. npm may keep a new package waiting ("staged") and show an empty `0.0.0-stage` in its place. Then `npm stage list` has its number, and `npm stage approve <number>` lets it out. While npm does not know the package the workflow publishes nothing.
