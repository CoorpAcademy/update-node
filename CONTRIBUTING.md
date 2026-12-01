# Contributing

## Testing

Running the tests with AVA requires Node 22.20+, Node 24.12+, or Node 26+. Use the development version in `.nvmrc`.

CI tests on Node.js 22, 24, and 26. From the repository root, install the locked dependencies and run the test suite:

```sh
npm ci
npm test
```

`npm test` runs lint, unit tests, and integration tests. Use `npm run test:unit` to run the unit tests on their own.

## Publishing `@coorpacademy/update-node`

GitHub Actions runs the release job after the test matrix passes on `master`. The job uses the existing auto-bump rules, pushes the version commit and tag together, and publishes to npm through Trusted Publishing.

Before merging the release workflow, an npm package maintainer must authorize GitHub Actions as a [trusted publisher](https://docs.npmjs.com/trusted-publishers/) for `@coorpacademy/update-node`. Use organization `CoorpAcademy`, repository `update-node`, and workflow filename `ci.yml`. Leave the environment name blank and allow direct publishing with `npm publish`. The first successful publish must occur within two days of setup.

If npm publishing fails after the version commit is pushed, rerun the failed release job while that version commit is still at the tip of `master`. It resumes publishing the tagged version without bumping again.
