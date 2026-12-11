# TESSELANE release checklist

The Core and React Integration use matching semantic versions. The framework
is MIT. Keep the Tailwind palette attribution and the Lucide ISC and Feather
MIT notices in the corresponding distributions.

1. Update the versions in both package manifests together. Preserve the
   workspace peer dependency and check that the packed peer range resolves
   to the matching Core release without a `workspace:` reference.
2. Install the frozen lockfile. Run the build, lint, formatting check, unit
   and SSR suites, project check, all three release browser engines, and the
   packed npm/pnpm consumer checks. Smoke-test the minimum Node.js version.
3. Generate and inspect both tarballs. Record their hashes, contents,
   license notices, exports, and dependency metadata. Review the source
   tree and the actual archives for unintended files and sensitive data.
4. Run `pnpm release:check` and both package guards with `--publish` before
   publishing the reviewed archives. Confirm the registry, release tag,
   package ownership, and version.
5. Publish Core, then verify the published version and integrity before
   publishing React Integration. Repeat the registry checks for React.
6. Verify a fresh install and scaffold with npm and pnpm. Create the GitHub
   release for the matching tag, update the site to the released packages,
   and check the deployed documentation and examples.

Apply SemVer to changes. Include migration notes for breaking changes and
deprecation notices where appropriate.
