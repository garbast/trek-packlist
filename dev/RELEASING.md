# Mirrors and releases

Applies to both plugins: `trek-packlist` (this repository) and `trek-packlist-trip`
(next to it). The trip plugin is released after the core plugin it depends on.

## Repositories and mirrors

- Primary: Forgejo, `ssh://git@forgejo.fischer.im/sebastian/<repo>.git` (`origin`).
- Public copy: GitHub, `garbast/<repo>`, filled only by a Forgejo **push mirror**
  (Forgejo → repository settings → Mirror settings). Never push to GitHub directly.
- The mirrors authenticate with a fine-grained GitHub token (Contents: read/write on
  both repositories). The token is stored in Forgejo only, never in a repository,
  a file or a chat.
- The mirrors sync on every push (`sync_on_commit`) and every 8 hours. Forgejo 17
  stores the "Sync when commits are pushed" option but its settings page does not
  show it as checked; read it from the API instead:
  `GET /api/v1/repos/sebastian/<repo>/push_mirrors` → `sync_on_commit: true`.
  If GitHub does not follow a push, trigger a sync by hand (Forgejo API token from
  `tea`'s config):

  ```bash
  curl -X POST -H "Authorization: token $FORGEJO_TOKEN" \
    https://forgejo.fischer.im/api/v1/repos/sebastian/<repo>/push_mirrors-sync
  ```

- Check: `gh api repos/garbast/<repo>/commits/main --jq .sha` equals
  `git rev-parse main`.

## Release

1. **Gates** (in the plugin's repository):
   `npm run build && npm test && npm run lint && npm run typecheck && npx trek-plugin-sdk validate`
   (for this repository `make test` also covers Postgres), then the smoke suite on a
   fresh test instance (`make reset && make up && make e2e`).
2. **Version:** `version` in `package.json` and `trek-plugin.json`. Both plugins share
   one version line: a release takes the next number above the **higher** of the two
   current versions, even when that skips numbers for the plugin being released.
   When both are released together they get the same number. Example: core 0.0.10,
   trip stays 0.0.9 → next joint release 0.0.11 for both → trip alone 0.0.12, core
   stays 0.0.11 → next joint release 0.0.13. The trip plugin's dependency range on
   `trek-packlist` stays within the core's minor (`>=0.3.0 <0.4.0` for 0.3.x).
3. **Tag on Forgejo:** `git tag vX.Y.Z && git push origin vX.Y.Z`, then trigger the
   mirror sync and wait until the tag on GitHub points at the same commit:
   `gh api repos/garbast/<repo>/git/ref/tags/vX.Y.Z --jq .object.sha`.
   Tags are created on Forgejo only, so the mirror cannot overwrite or drop them.
   Never move or force-push a tag.
4. **Publish:** `npx trek-plugin-sdk publish --repo garbast/<repo> --tag vX.Y.Z --sign`
   creates the GitHub release with the signed artifact and opens the registry pull
   request (check `npx trek-plugin-sdk help publish` for the exact flags of the SDK
   version in use). Watch the registry CI with `gh pr checks <url>`.
5. **Fixes after publishing** go into a new patch version; a published artifact or
   tag is never replaced.

## Signing key

- Lives outside both repositories at the SDK default `~/.trek-plugin/signing.key`
  (created with `npx trek-plugin-sdk keygen`, mode 600) and is
  backed up: the registry pins the key, so losing it breaks updates.
- The same key signs both plugins. Its public key (`authorPublicKey`, not secret) is
  `/B2rlgNABMvWhf5NpA2ZNVkLvbgtJUXoCeBQscNSIF0=`; the registry pins it on first publish.
