# Deploy to Coolify

A GitHub Action that deploys applications and services on [Coolify](https://coolify.io) without a stored API token.

The action gets an OIDC ID token from GitHub, exchanges it at your Coolify instance for a short-lived API token (trusted publishing), and starts the deployments with `POST /api/v1/deploy`. Optionally, it waits until every deployment finishes and fails the step if one fails.

```yaml
permissions:
  id-token: write
  contents: read

steps:
  - uses: coollabsio/coolify-deploy-action@v1
    with:
      url: https://coolify.example.com
      uuid: abc123
```

## How it works

1. The action calls `core.getIDToken(audience)` to get a signed ID token for the job.
2. It sends the ID token to `POST {url}/api/v1/auth/oidc/token`. Coolify checks the token against the trusted publishers of your instance and returns an API token that expires after a few minutes.
3. It calls `POST {url}/api/v1/deploy?uuid=...` (or `tag=...`) with that token.
4. With `wait: true`, it polls `GET /api/v1/deployments/{uuid}` (applications) or `GET /api/v1/services/{uuid}/activities/{id}` (services) every 5 seconds.

No secret is stored in GitHub. The API token is masked in the logs and works only until it expires.

## Set up Coolify

Create a trusted publisher in Coolify, in `Security` > `API Tokens` > `Trusted publishers`:

| Field | Value |
| --- | --- |
| Provider | `GitHub Actions` |
| Audience | The URL of your Coolify instance, for example `https://coolify.example.com`. It must match the `audience` input, which defaults to the `url` input without a trailing slash. |
| Subject | The workflow runs that can deploy. For a branch: `repo:OWNER@OWNER_ID/REPO@REPO_ID:ref:refs/heads/main`. For a GitHub environment: `repo:OWNER@OWNER_ID/REPO@REPO_ID:environment:production`. Repositories created before 2026-07-15 that did not opt in to immutable subjects use `repo:OWNER/REPO:...`. When no subject matches, the Coolify `Audit Log` shows the verified subject of the token. |
| Extra claims | `repository_id=<id>`. Get the ID with `gh api repos/OWNER/REPO --jq .id`. A repository ID does not change when someone deletes the repository and creates a new one with the same name, so this claim stops a takeover of a deleted name. |
| Permissions | `deploy`. Add `read` if you use `wait: true`, because the status endpoints need it. |
| Access | Limit the token to the applications and services that this repository deploys. |

Find the UUID of a resource in the URL of its page in Coolify.

## Examples

### Deploy on push to main

```yaml
name: Deploy

on:
  push:
    branches: [main]

permissions:
  id-token: write
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: coollabsio/coolify-deploy-action@v1
        with:
          url: https://coolify.example.com
          uuid: abc123
```

Trusted publisher subject: `repo:OWNER@OWNER_ID/REPO@REPO_ID:ref:refs/heads/main`.

### Deploy through an environment with required reviewers

Create the environment `production` in the repository settings and add required reviewers. The job waits for an approval before GitHub issues the ID token.

```yaml
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: production
    permissions:
      id-token: write
      contents: read
    steps:
      - uses: coollabsio/coolify-deploy-action@v1
        with:
          url: https://coolify.example.com
          tag: production
```

Trusted publisher subject: `repo:OWNER@OWNER_ID/REPO@REPO_ID:environment:production`. When a job uses an environment, the `sub` claim names the environment instead of the branch.

### Wait for the result

```yaml
      - uses: coollabsio/coolify-deploy-action@v1
        with:
          url: https://coolify.example.com
          uuid: abc123,def456
          force: true
          wait: true
          wait-timeout: 900
```

The step fails if a deployment fails, is cancelled, or does not finish within `wait-timeout` seconds. A deployment that times out keeps running in Coolify.

### Use the token in a later step

```yaml
      - id: coolify
        uses: coollabsio/coolify-deploy-action@v1
        with:
          url: https://coolify.example.com
          uuid: abc123

      - name: Show the first deployment
        env:
          COOLIFY_TOKEN: ${{ steps.coolify.outputs.token }}
          DEPLOYMENT_UUID: ${{ fromJSON(steps.coolify.outputs.deployments)[0].deployment_uuid }}
        run: |
          curl -fsS -H "Authorization: Bearer $COOLIFY_TOKEN" \
            "https://coolify.example.com/api/v1/deployments/$DEPLOYMENT_UUID" | jq .status
```

The token has only the permissions of the trusted publisher and expires after its lifetime.

### Migrate from a classic API token

If you call the API with a stored token today, switch to this action first and keep the token:

```yaml
      - uses: coollabsio/coolify-deploy-action@v1
        with:
          url: https://coolify.example.com
          uuid: abc123
          token: ${{ secrets.COOLIFY_TOKEN }}
```

With `token` set, the action skips OIDC. Then create the trusted publisher, add `permissions: id-token: write`, remove the `token` input, and delete the token in Coolify and the secret in GitHub.

## Inputs

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `url` | yes | | URL of the Coolify instance. |
| `uuid` | one of `uuid` or `tag` | | UUIDs of the resources to deploy, comma separated. |
| `tag` | one of `uuid` or `tag` | | Tag names of the resources to deploy, comma separated. |
| `force` | no | `false` | Rebuild without the build cache. |
| `audience` | no | `url` without trailing slashes | Audience of the ID token. Must match the audience of the trusted publisher. |
| `wait` | no | `false` | Wait for the deployments and fail the step if one fails. |
| `wait-timeout` | no | `600` | Seconds to wait when `wait` is `true`. |
| `token` | no | | A classic Coolify API token. When set, the action skips OIDC. |

## Outputs

| Output | Description |
| --- | --- |
| `deployments` | JSON list of the started deployments. Each item has `resource_uuid`, and `deployment_uuid` (application) or `activity_id` (service), and can have a `message`. |
| `token` | The API token that the action used. Masked in the logs. |

The action also writes a table of the deployments to the job summary.

## Troubleshooting

| Error | Cause |
| --- | --- |
| `Could not get a GitHub OIDC ID token` | The job has no `id-token: write` permission, or it runs for a pull request from a fork. |
| `Token exchange failed: ...` (401) | No trusted publisher matches the token. Compare the subject, the extra claims, and the audience with the claims of the job. |
| HTTP 403 | The API is disabled in Coolify, or the IP address of the runner is not in the allowed IP list. |
| HTTP 429 | Too many requests. Try again later. |
| HTTP 404 on the token exchange | The Coolify version has no trusted publishing. Upgrade Coolify, or use the `token` input. |

## Security

- Pull requests from forks get no ID token, so they cannot deploy. Do not use `pull_request_target` to work around this.
- Keep the subject narrow: one branch or one environment. Add the `repository_id` claim.
- Give the trusted publisher only the `deploy` permission (and `read` for `wait`), and limit it to the resources of the repository.
- Pin the action to a full commit SHA, for example `coollabsio/coolify-deploy-action@<sha> # v1.0.0`, or at least to `@v1`.
- The action logs resource UUIDs, statuses, and deployment URLs. It never logs a token.

## Development

```bash
npm ci
npm test        # node --test
npm run build   # bundle src/ into dist/index.js with Rollup
```

Commit `dist/` after each change to `src/`. The `Test` workflow fails when `dist/` is out of date.

## License

[MIT](LICENSE)
