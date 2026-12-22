# Portlog beta rollout

Use a separate hostname for a manually assigned pilot. The original UI stays on
the existing host. The beta has its own frontend container, with the same
production API, database, document storage and outbound email as the original.
**Saves, deletes and sends are real.** No separate data migration or seed is
needed. Signing in and browser-local drafts are separate on each hostname.

This setup does not randomize traffic, enforce a tester allowlist or collect
analytics. Anyone who can reach the hostname can open the login screen. The
usual Portlog permissions apply after sign-in. If access must be limited to a
group, put the hostname behind the company's access gateway before sharing it.

## Frontend-only rollout on the existing server

The beta build uses the existing API's three status filters to assemble the
active list in creation order. Production can remain on 2c70f8c. This mode
does not require a backend deployment or a merge to main. Use the reviewed
static build and a separate container on the shared network on hosts with
limited space. Preserve the existing main release controller. The GitHub
workflow below is a separate option for future releases, pending server
configuration.

## Optional managed release order

1. Review and merge only `codex/beta-infrastructure` into `main`. This adds the
   optional active nomination filter and the deployment tools. It keeps the
   original frontend. Let the normal production deploy finish and confirm the
   existing app works. The normal API startup runs its standard migration check.
   This change contains no database migrations.
2. Publish `codex/enterprise-redesign` as a separate branch. Keep it out of
   `main` until the pilot is over. Restrict writes to trusted reviewers. This
   branch supplies frontend build inputs, including the Dockerfile. Review
   every release before giving it access to production users.
3. Pick a beta hostname and point it to the existing edge proxy. For the
   checked-in host, a candidate is `beta.167.233.48.84.sslip.io`. Confirm actual
   DNS, IPv6 if present, and ports 80 and 443 before issuance. Do not reuse
   the production hostname or assume its certificate covers the beta.

## One-time server setup

Run as the deployment operator in the existing Linux production checkout.
Confirm the checkout path and Compose project name match the live service.
The script uses Docker Compose v2 with `up --wait`, Bash, flock, git and curl.

```sh
cd /opt/portlog
docker compose ps
docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$(docker compose ps -q nginx)"
```

Create a root-owned, mode 600 file at `/etc/portlog-beta.env` with the
confirmed hostname, the network attached to nginx and a monitored email.
The script sources this file as shell configuration.

```sh
BETA_HOST=beta.example.com
BETA_NETWORK=portlog_default
ACME_EMAIL=ops@example.com
```

Run `deploy/beta/manage.sh init` once. This installs the HTTP challenge route,
requests a separate certificate through the existing Certbot service, then
reserves the HTTPS hostname with a 503 response until release. A failed
issuance can be retried with the same command. The generated
`nginx/conf.d/zz-portlog-beta.conf*` files are ignored by Git. Preserve them
and the certificate volumes during production deploys. Check that any external
deploy script does not purge ignored files or tear down the shared network.
Keep the existing certificate renewal job and ensure nginx reloads after
renewal with `docker compose exec -T nginx nginx -t && docker compose exec -T nginx nginx -s reload`.

## Independent releases

For a server-side release, run `deploy/beta/manage.sh release FULL_SHA` with
the reviewed 40-character SHA at the tip of `codex/enterprise-redesign`. The
server needs read access to that branch. It fetches it without switching the
production checkout. Only the frontend is built. The inactive blue or green
container starts with no host ports and no backend environment file. The
script waits for container health, validates nginx and switches the beta
route. It checks the deployed revision, login page and API readiness over
HTTPS through the local edge. A failed check restores the prior route.

For GitHub Actions, create a separate SSH keypair and add only the public key
to the server's root authorized_keys with this forced command, updating the
path if needed.

```text
restrict,command="/opt/portlog/deploy/beta/manage.sh ssh" ssh-ed25519 PUBLIC_KEY portlog-beta
```

Create a GitHub environment named `beta` restricted to the `main` branch,
with a required reviewer where available. Store the dedicated private key as
`BETA_DEPLOY_SSH_KEY` in that environment. Make `DEPLOY_HOST` and the pinned
`DEPLOY_KNOWN_HOSTS` available there or at repository level. The production key
always runs the main deployment and must stay separate. Run **Deploy beta
frontend** from **main** and enter the full reviewed beta SHA. Avoid queuing
other deployments during a rollout. Both workflows share one concurrency group.

## Pilot and rollback

- Confirm the beta header says **Beta · Live data** and the original header
  is unchanged. Sign in separately and compare the same branch, vessel and
  status filters. Check a read-only detail page and a direct URL refresh.
- Assign testers to one URL each. Compare time to find a vessel, errors
  selecting a branch and time to reach request review. Collect feedback
  separately. Avoid sending duplicate operational messages or creating
  production documents solely for the pilot.
- Run `deploy/beta/manage.sh pause` to return 503 for the beta UI and API.
  Existing open pages can still show cached content. The original host stays
  available. Use `deploy/beta/manage.sh rollback` to resume the paused version
  or switch an active beta to the other running slot. On first release there
  is no older slot, so use pause. Rollback never reverses production writes.
- The inactive slot is replaced at the next build. Keep reviewed SHAs in
  release notes. A failed candidate can occupy that slot, so verify the target
  before rolling back. If the shared API is reverted, pause the beta first.

## Local verification

From the redesign checkout with Docker running, use a local Docker context
without existing beta tags. This test uses disposable containers, a temporary
self-signed TLS certificate, and stub production and API responses.

```sh
sha=$(git rev-parse HEAD)
git archive "$sha" package.json package-lock.json tsconfig.base.json scripts/patch-minio-query-string.cjs packages/schemas frontend | \
  docker build -f frontend/Dockerfile --build-arg VITE_API_URL=/api --build-arg BETA_REVISION="$sha" -t portlog-beta:blue -
deploy/beta/test.sh
```

To simulate initialization, failed readiness, automatic recovery, pause and rollback without a server, run `deploy/beta/test-actions.sh`.
