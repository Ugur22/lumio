# Deploying Lumio on one EC2 instance

One Ubuntu instance running two containers (docker compose): Caddy terminates HTTPS and proxies to the app (uvicorn), which serves the built frontend and handles sign-in itself (invite-only accounts, no `basic_auth` in Caddy). GitHub Actions builds the image for every commit on `main` (`.github/workflows/image.yml`) and a release switches the box to that image tag. All data lives in `/var/lib/lumio`, which the container mounts.

Until the one-time [cutover to Docker](#cutover-to-docker) is done, the box still runs the older systemd setup (First-time setup below describes it) and `make deploy-systemd` releases that.

- [Routine release](#routine-release)
- [First-time setup](#first-time-setup)
- [Cutover to Docker](#cutover-to-docker)
- [Accounts](#accounts)
- [Configuration and storage](#configuration-and-storage)
- [Backups and the master key](#backups-and-the-master-key)
- [Rolling back](#rolling-back)
- [Limits to know](#limits-to-know)

## Routine release

Merge to `main`, wait for the `image` workflow on that commit to go green, then from the repo root, on `main` with no uncommitted changes to tracked files:

```sh
make deploy
```

It runs `make check`, refuses to continue unless you are on `main` with a clean tracked tree and the key file exists, copies `deploy/docker/docker-compose.yml`, `Caddyfile` and `release.sh` to `/opt/lumio-compose`, and runs `release.sh <the 12-character commit id>` there. The script pulls that image (it stops, changing nothing, if the workflow has not pushed it yet), records the new and previous tag in the `.env` next to it, recreates the containers that changed, waits until the app reports healthy and prints `docker compose ps`. Recreating the app interrupts replies that are streaming at that moment. A changed compose file or Caddyfile takes effect in the same release.

Overrides (the defaults are `~/.ssh/lumio-keypair.pem`, `ubuntu@16-192-71-141.sslip.io` and `/opt/lumio-compose`):

```sh
make deploy DEPLOY_KEY=/path/to/key.pem DEPLOY_HOST=ubuntu@<host> DEPLOY_DIR=/opt/lumio-compose
```

They are plain Make variables, so exporting them in your shell works too.

### Releasing the systemd setup (until the cutover)

`make deploy-systemd` is the old release: it runs `make check` and `make build`, rsyncs the tree and `frontend/dist` to `/opt/lumio`, runs `pip install -r requirements.txt`, restarts the `lumio` service and prints `systemctl is-active`. Don't run its `rsync` by hand: it uses `--delete`, so a wrong folder would wipe `/opt/lumio`. It excludes `.git`, `.venv`, `.env*`, `/data`, `logs`, `profiles.json`, `.claude`, `.agents`, `__pycache__`, `frontend/node_modules` and `frontend/dist` (the last is synced separately), so the virtualenv is kept.

### When the service file or Caddyfile changes (systemd setup)

`make deploy-systemd` copies `deploy/lumio.service` and `deploy/Caddyfile` to `/opt/lumio/deploy/` but does not install them. After such a release, on the server:

```sh
cd /opt/lumio
admin=$(grep -oP '(?<=DOLPHINLLM_ADMIN_USER=).*' /etc/systemd/system/lumio.service)   # keep the current value
sudo cp deploy/lumio.service /etc/systemd/system/lumio.service
sudo sed -i "s/CHANGE_ME/$admin/" /etc/systemd/system/lumio.service
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl daemon-reload && sudo systemctl restart lumio && sudo systemctl reload caddy
```

If the new release needs a setting that only the new unit file has, `make deploy`'s own restart still runs with the old unit, and the app may refuse to start until you finish the steps above.

## First-time setup

### 1. AWS

1. EC2 in eu-north-1: Ubuntu 24.04 LTS, `t3.micro`, 20 GB gp3. Under Advanced, set **Metadata version: V2 only** and **Metadata response hop limit: 1**.
2. Security group: ports 80 and 443 from anywhere, 22 from **your IP only**. Key-pair login only.
3. Attach an **Elastic IP** so the address survives a stop/start. The hostname is `<ip with dashes>.sslip.io`; Let's Encrypt refuses `ec2-*.amazonaws.com`.
4. Attach no IAM role. Set a spend limit on every provider key you add.

### 2. Hostname

If the hostname is not the committed one (`16-192-71-141.sslip.io`), change it in `deploy/lumio.service` (`DOLPHINLLM_PUBLIC_HOST`), `deploy/Caddyfile`, `deploy/docker/docker-compose.yml` (`DOLPHINLLM_PUBLIC_HOST`), `deploy/docker/Caddyfile` and the `DEPLOY_HOST` default in the `Makefile`, and merge to `main`. The app's host and the Caddyfile must agree. `terraform output hostname` prints it.

### 3. Prepare the server

Run on the server (SSH in with your key):

```sh
sudo apt update && sudo apt install -y python3-venv rsync sqlite3 unattended-upgrades openssl
sudo useradd --system --home /opt/lumio --shell /usr/sbin/nologin lumio
sudo mkdir -p /opt/lumio /var/lib/lumio/logs /etc/lumio
sudo chown -R lumio:lumio /var/lib/lumio /etc/lumio && sudo chmod 700 /var/lib/lumio /etc/lumio
sudo chown "$USER" /opt/lumio

sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy

python3 -m venv /opt/lumio/.venv
```

The empty virtualenv matters: `make deploy` runs `/opt/lumio/.venv/bin/pip` and would fail without it.

Create the master key. A Fernet key is 32 random bytes in URL-safe base64, which this produces:

```sh
openssl rand -base64 32 | tr '+/' '-_' | sudo tee /etc/lumio/secret.key > /dev/null
sudo chown lumio:lumio /etc/lumio/secret.key && sudo chmod 400 /etc/lumio/secret.key
sudo cat /etc/lumio/secret.key
```

Store that key in a password manager: without it the saved API keys cannot be decrypted. (`python -m secret_store new-key` makes an equivalent key, but needs the dependencies, which aren't installed yet.)

### 4. Install the service and Caddyfile

From your laptop, in the repo root (pick the admin username now; it is stored in the unit file):

```sh
export DEPLOY_KEY=~/.ssh/lumio-keypair.pem DEPLOY_HOST=ubuntu@<host>
scp -i "$DEPLOY_KEY" deploy/lumio.service deploy/Caddyfile "$DEPLOY_HOST":/tmp/
```

On the server:

```sh
sudo cp /tmp/lumio.service /etc/systemd/system/lumio.service
sudo sed -i 's/CHANGE_ME/<admin name>/' /etc/systemd/system/lumio.service
sudo cp /tmp/Caddyfile /etc/caddy/Caddyfile
sudo systemctl daemon-reload && sudo systemctl enable lumio && sudo systemctl reload caddy
```

### 5. First release

From your laptop:

```sh
make deploy
```

The service now exists, the virtualenv and master key are in place, so this should end with `active`. A fresh database has no chats to assign, so the app starts without any account yet. (`DOLPHINLLM_ADMIN_USER` must name an existing account only when chats or profiles from before accounts exist; see [UPGRADING.md](UPGRADING.md).)

### 6. First account

On the server, define the helper (explained under [Accounts](#accounts)), then create the admin with the same name you put in the unit file:

```sh
lumio() { (cd /opt/lumio && sudo -u lumio env $(systemctl show lumio -p Environment --value) .venv/bin/python -m "$@"); }
lumio accounts create-user <admin name> --admin
```

Open `https://<host>`, sign in, and add a provider and key in **Providers**.

## Cutover to Docker

One time, on the box that runs the systemd setup today. Expect a minute or two of downtime, so pick a moment when nobody is mid-conversation. Nothing here has been run yet; the first real test of the image is the `image` workflow and this cutover.

1. **Back up first:** an EBS snapshot of the volume, then the file-level backup under [Backups](#backups-and-the-master-key). Both keep working afterwards because `/var/lib/lumio` is mounted into the container at the same path.
2. **Merge the Docker change to `main` and wait for the `image` workflow to go green.** The first push creates the package as private. On GitHub, open your profile > Packages > `lumio` > Package settings > Change visibility > Public, so the server pulls without credentials. The image holds only code from this public repo; the master key, the data and the accounts stay on the server.
3. **On the server, install Docker and make sure there is swap** (the box has 1 GB of RAM):

   ```sh
   sudo apt install -y docker.io docker-compose-v2
   swapon --show        # if it prints nothing:
   sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```

4. **Create the release directory and its settings.** The container runs as the `lumio` user's UID so it can read the existing 0600 files, and the admin name is the one in the unit file today:

   ```sh
   sudo mkdir -p /opt/lumio-compose && sudo chown "$USER" /opt/lumio-compose
   admin=$(grep -oP '(?<=DOLPHINLLM_ADMIN_USER=).*' /etc/systemd/system/lumio.service)
   echo "admin: $admin"   # must be a real account name: not empty, not CHANGE_ME, no quotes
   printf 'LUMIO_UID=%s\nLUMIO_GID=%s\nLUMIO_ADMIN_USER=%s\n' "$(id -u lumio)" "$(id -g lumio)" "$admin" > /opt/lumio-compose/.env
   stat -c '%U %a' /var/lib/lumio   # expect: lumio 700
   ```

5. **Prove the image before stopping anything.** From your laptop run `make check` (it is part of `make deploy`, and doing it now keeps it out of the downtime), then copy the compose files and pull the image for the current `main` commit while the old setup still serves:

   ```sh
   scp -i ~/.ssh/lumio-keypair.pem deploy/docker/docker-compose.yml deploy/docker/Caddyfile deploy/docker/release.sh ubuntu@<host>:/opt/lumio-compose/
   ```

   ```sh
   git rev-parse --short=12 origin/main                         # on your laptop: the tag to pull
   cd /opt/lumio-compose && sudo env TAG=<that id> docker compose pull app   # on the server
   ```

   If the pull fails, fix that first (workflow not finished, package still private, Docker not installed); nothing is down yet.
6. **Switch.** Both setups want ports 80 and 443, so stop the old services first, on the server, then release from your laptop:

   ```sh
   sudo systemctl disable --now lumio caddy
   ```

   ```sh
   make deploy
   ```

   Caddy requests a new certificate on its first start (its data volume is new), which takes a few seconds.
7. **Check.** `https://<host>` loads and you can sign in. Then, on the server, `cd /opt/lumio-compose && sudo docker compose logs --tail 20 app`: the access lines must show your own address. If they show `172.30.0.2` (Caddy's address), uvicorn is ignoring the forwarded address, every visitor would share one rate-limit bucket, and you should go back (below) and investigate.
8. **Way back,** if anything is wrong (including `make deploy` failing on the first run, when there is no previous tag to roll back to): `cd /opt/lumio-compose && sudo docker compose down && sudo systemctl enable --now lumio caddy`. `/opt/lumio` and the unit file were not touched. Both setups use the same database, so this is safe while the schema has not changed.

After it has run well for a while, remove `deploy-systemd`, the `--exclude /terraform` that goes with it, `/opt/lumio` and the old unit file and Caddyfile.

## Accounts

Nobody can register without an invite code. All commands run on the server through the `lumio` helper defined in first-time step 6 (define it again in each new shell). It runs a Python module as the service user with the service's `Environment=` values, so it sees the same database, secrets file and master key.

After the cutover to Docker the helper runs the module inside the app container instead, with the same environment and mounts:

```sh
lumio() { (cd /opt/lumio-compose && sudo docker compose exec app python -m "$@"); }
```

- **Create an account:** `lumio accounts create-user <name> [--admin]` prompts for a password (10–128 characters; names are 3–32 letters, digits, `_` or `-`). The `--admin` flag matters for the account named in `DOLPHINLLM_ADMIN_USER`, which inherits pre-accounts chats and profiles; no other use of the admin flag was found in the backend.
- **Invite someone:** `lumio accounts invite` prints a single-use code, valid 7 days (`--days N`). It is shown once. They choose **Create account** and enter it.
- **Invite someone to the free trial:** `lumio accounts trial-invite` prints a single-use code for the reserved trial pool (see [Free trial](#free-trial-optional-off-by-default)); `--days N` as above. It works only on the Google/GitHub sign-in, never in the **Create account** form, and an `invite` code never works there.
- **Forgot a password:** `lumio accounts set-password <name>` signs that account out everywhere. There is no reset email.
- **Remove access:** `lumio accounts disable <name>` disables the account and ends its sessions.

## Free trial (optional, off by default)

New people can sign in with Google or GitHub and get a few text-only replies (default 5) on a DeepSeek key that you own, then the trial ends and they add their own provider. Password sign-in is unchanged and stays invite-only. Nothing below is active until every piece is configured, and `DOLPHINLLM_OPEN_SIGNUP=false` (the default) switches it off again at any time, including for trials already running.

1. **Google.** In Google Cloud Console, APIs & Services, Credentials: create an *OAuth client ID* of type *Web application*. Authorized redirect URI: `https://<host>/api/auth/oauth/google/callback`. Put the client id and secret in `DOLPHINLLM_OAUTH_GOOGLE_CLIENT_ID` and `DOLPHINLLM_OAUTH_GOOGLE_CLIENT_SECRET`. The consent screen only needs the `openid` and `email` scopes.
2. **GitHub.** In GitHub, Settings, Developer settings, OAuth Apps: *New OAuth App*. Authorization callback URL: `https://<host>/api/auth/oauth/github/callback`. Put the client id and a generated client secret in `DOLPHINLLM_OAUTH_GITHUB_CLIENT_ID` and `DOLPHINLLM_OAUTH_GITHUB_CLIENT_SECRET`. The app asks for `read:user user:email`. GitHub accounts younger than 30 days are refused.
3. **The trial key.** A DeepSeek key in `DOLPHINLLM_TRIAL_API_KEY`. It is separate from `DOLPHINLLM_API_KEY` (the admin's legacy key), lives only in the server's environment, and is never returned, logged or stored. Give it a spending limit at DeepSeek: the app caps trials per day (`DOLPHINLLM_TRIAL_DAILY_CALLS`, default 150, all users together) but that is a rate cap, not a budget.
4. **The pepper.** `DOLPHINLLM_OAUTH_PEPPER`, at least 16 random characters (`openssl rand -base64 24`). It keys the hashes that stop a person getting a second trial after deleting their account (the provider id and the normalised email are stored only as HMACs, kept 18 months). Do not rotate it casually: a new pepper forgets every earlier trial. Back it up with the master key.
5. **Redirect base.** The redirect URIs are built from `DOLPHINLLM_PUBLIC_BASE_URL`, or `https://<DOLPHINLLM_PUBLIC_HOST>` when that is unset.
6. **Forwarded address.** Open sign-ups (no invite) are limited to 1 per address per 24 hours (an IPv6 address counts as its /64) and, per day overall, to the open pool's calls ÷ `DOLPHINLLM_TRIAL_CALLS` (9 with the defaults, see the pools below), so the sign-ups can never promise more calls than the pool holds. When those are used up a new sign-in is told the open sign-ups are full (`auth_error=open_full`), which is different from the per-address limit (`auth_error=throttled`). Invited sign-ups skip the per-address limit and have their own daily count (21 with the defaults); when that is used up the sign-in ends with `auth_error=reserved_full` and the invite is not consumed. A pool smaller than one trial (for example `DOLPHINLLM_TRIAL_RESERVED_SHARE=1` leaves the open pool 0 calls) allows 0 sign-ups. The address comes from uvicorn's proxy handling, so check that `FORWARDED_ALLOW_IPS` is Caddy's address (the compose file sets it): if it is wrong, every visitor shares one address and the limit locks everyone out after the first sign-up. Test with a request from a second network before announcing.
7. Set `DOLPHINLLM_OPEN_SIGNUP=true`. The app refuses to start, naming what is missing, if sign-in is on without the public host, the trial key, a pepper of 16 characters or more, or at least one complete OAuth client.

**Two pools and trial invites.** `DOLPHINLLM_TRIAL_DAILY_CALLS` is split by `DOLPHINLLM_TRIAL_RESERVED_SHARE` (default `0.7`, between 0 and 1): that share is the reserved pool (105 calls a day with the defaults) and the rest the open pool (45). Each pool counts its own calls, so someone flooding the open sign-ups can only use up the open pool. People get into the reserved pool with a trial invite: run `lumio accounts trial-invite` and send the code as a link, `https://<host>/api/auth/oauth/google/start?invite=<code>` (or `github`). The code is single use, expires after 7 days by default, is checked before the person is sent to the provider, and is used up only when a new account is created with it; someone who already has an account just signs in and the code stays valid. The app logs a warning (no addresses of people, no emails) the first time each day a pool's call cap is hit, and when three or more open sign-ups come from one /24 (IPv4) or /48 (IPv6) within ten minutes. With the share at `0` there is no reserved pool and invites cannot be redeemed (`reserved_full`); at `1` the open pool has no calls and open sign-ins get `open_full`.

The invite is in the link's query string, so the app redacts `invite=` in uvicorn's access log. `deploy/docker/Caddyfile` has no `log` directive, so Caddy writes no access log; if you enable one, it would record the query string too, so strip `invite` from it (or leave it off).

Other settings: `DOLPHINLLM_TRIAL_CALLS` (5), `DOLPHINLLM_TRIAL_BASE_URL` (`https://api.deepseek.com`), `DOLPHINLLM_TRIAL_MODEL` (`deepseek-flash`). Trial accounts are pinned to that model, 1500 output tokens, 4000-character messages, no web search, images, illustrations or summaries, and at most 50 chats; adding their own provider unlocks when the trial ends. An account that signs in with a provider has no password and cannot use the password form. Accounts and their anchors are not removed by any command here; deleting a user row removes its identity and trial but not the tombstones.

### The native app (optional)

The Expo app signs in through the same flow, with this server as the broker: there are no native Google or GitHub client ids, and the provider only ever redirects to `https://<host>/api/auth/oauth/<provider>/callback`. The app opens `/api/auth/oauth/<provider>/start?client=app&redirect=lumio://auth&challenge=<PKCE S256 challenge>` in a browser session. After the provider, the server redirects to `lumio://auth?code=<one-time code>` (or `?auth_error=<code>`, the same codes as the web) and the app trades the code and its PKCE verifier at `POST /api/auth/oauth/exchange` for a bearer token. Codes live 60 seconds and are stored only as a hash. A code is consumed by the first exchange attempt, so a wrong verifier burns it and the app has to sign in again. Nothing extra is needed for this beyond the trial setup above; the only accepted return address is `lumio://auth`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DOLPHINLLM_OAUTH_APP_DEV_REDIRECTS` | `false` | Also accepts `exp://` and `exps://` return addresses ending in `/--/auth`, which is where Expo Go lives |

Testing from Expo Go against a live server: the `exp://` address changes with the network, so it cannot be listed ahead of time. Set `DOLPHINLLM_OAUTH_APP_DEV_REDIRECTS=true` temporarily, restart, test, then remove it and restart again. Keep it off in normal operation: it widens the set of addresses a sign-in code can be sent to.

Known limit of the app sign-in: PKCE stops another app from stealing the real app's sign-in code, but not a look-alike app that registers `lumio://` and starts its own sign-in, which a victim would have to install and sign in through. Only app-bound return addresses close that: Android App Links (`assetlinks.json` with the release certificate fingerprint) and iOS Universal Links (needs an Apple developer team ID). Neither works from Expo Go, so this is accepted until a public build.

The `admin` flag now matters for `DOLPHINLLM_ADMIN_USER`: the account must have been created with `--admin` to inherit the pre-accounts key. Names such as `admin`, `root`, `support`, `local`, `system` and the admin's own name cannot be registered through the invite form.

## Configuration and storage

Settings are `Environment=` lines in `deploy/lumio.service` (after the cutover to Docker: the `environment:` block of `deploy/docker/docker-compose.yml`, with the same names; the admin name comes from `LUMIO_ADMIN_USER` in the server's settings file next to it, and the master key is mounted at `/run/secrets/secret.key`):

| Variable | Value | Purpose |
| --- | --- | --- |
| `DOLPHINLLM_PUBLIC_HOST` | the hostname | Turns on deployed mode (accounts, origin checks, public-address-only provider URLs). Must match the Caddyfile |
| `DOLPHINLLM_ADMIN_USER` | admin username | Owner of chats and profiles from before accounts; also keeps the legacy `.env` key. Needed to exist only while such data exists |
| `DOLPHINLLM_DATA_DIR` | `/var/lib/lumio/chats` | Chat images |
| `DOLPHINLLM_DB_FILE` | `/var/lib/lumio/lumio.db` | SQLite database: chats, accounts, sessions, invites |
| `DOLPHINLLM_PROFILES_FILE` | `/var/lib/lumio/profiles.json` | Its directory also holds per-account `profiles/<id>.json`; the file itself is the pre-accounts global list |
| `DOLPHINLLM_SECRETS_FILE` | `/var/lib/lumio/secrets.json` | Encrypted provider and Tavily keys |
| `DOLPHINLLM_SECRET_KEY_FILE` | `/etc/lumio/secret.key` | Master key(s) for the secrets file |
| `DOLPHINLLM_LOG_FILE` | `/var/lib/lumio/logs/app.jsonl` | Metadata-only log |
| `DOLPHINLLM_OPEN_SIGNUP`, `DOLPHINLLM_TRIAL_API_KEY`, `DOLPHINLLM_OAUTH_PEPPER`, `DOLPHINLLM_OAUTH_GOOGLE_CLIENT_ID` / `_SECRET`, `DOLPHINLLM_OAUTH_GITHUB_CLIENT_ID` / `_SECRET`, `DOLPHINLLM_PUBLIC_BASE_URL`, `DOLPHINLLM_OAUTH_APP_DEV_REDIRECTS` | see [Free trial](#free-trial-optional-off-by-default) | Optional free trial. Secrets belong in the server's settings file next to the compose file, not in git |

Optional: `DOLPHINLLM_IMAGE_RETENTION_DAYS` (default 30), and `DOLPHINLLM_SECRET_KEY`, which takes precedence over the key file when set. The service is sandboxed with `ProtectSystem=strict`: it can write only `/var/lib/lumio` and read `/etc/lumio`. After editing the unit, run `sudo systemctl daemon-reload && sudo systemctl restart lumio`.

The app exits at startup, with a message in `journalctl -u lumio`, if the secrets file is set but no usable master key exists, if a server-only setting is present without `DOLPHINLLM_PUBLIC_HOST`, or if pre-accounts chats exist and `DOLPHINLLM_ADMIN_USER` is unset or has no account.

## Backups and the master key

Two layers, both daily:

| Layer | What | Kept | Protects against |
| --- | --- | --- | --- |
| Backup job, 03:15 UTC | `lumio.db`, `secrets.json`, `profiles/` (and `profiles.json` if present) in `/var/backups/lumio/<date>` | 14 days | A damaged database, a mistake |
| Disk snapshot, about 04:00 UTC | The whole disk, including `chats/` (images and other media) and the master key | 7 snapshots | Losing the server |

The job (`deploy/backup/backup.sh`) checks each copy: SQLite's integrity check, that it has chats, and that the newest one is there. It prunes only after a good backup, and only folders named `YYYY-MM-DD` in `/var/backups/lumio`. It never touches the manual backups in `/var/lib/lumio/backup`. With no chats at all it fails on purpose.

### Setting up the backups

1. On [healthchecks.io](https://healthchecks.io), create a check with a period of 1 day and a grace time of 3 hours. It emails you when the job reports a failure or stays silent. On the server, save its ping URL:

   ```sh
   echo 'PING_URL=https://hc-ping.com/<id>' | sudo tee /etc/lumio/backup.env > /dev/null && sudo chmod 600 /etc/lumio/backup.env
   ```

2. From your laptop, on `main`: `make install-backup`. Run it again whenever `deploy/backup/` changes.
3. Run the first backup on the server:

   ```sh
   sudo systemctl start lumio-backup; sudo journalctl -u lumio-backup -n 5 --no-pager; sudo ls -la /var/backups/lumio
   ```

4. For the snapshots, add `alert_email = "<your address>"` to `terraform/terraform.tfvars`, then:

   ```sh
   cd terraform && terraform init && terraform plan -out backups.tfplan
   ```

   The first time, apply only if the plan says exactly `7 to add, 0 to change, 0 to destroy`: `terraform apply backups.tfplan`. More to add means the existing server is not in your local state: run the imports at the top of `terraform/main.tf` first. Click the confirmation link that AWS emails you. The alarm starts in the failed state, because there is no snapshot yet, and sends an OK email after the first one. From then on it emails you when no snapshot has completed for 36 hours.

### Manual backup

Before a risky change, on the server:

```sh
d=/var/lib/lumio/backup/$(date +%F-%H%M)
sudo -u lumio mkdir -p "$d"
sudo -u lumio sqlite3 /var/lib/lumio/lumio.db ".backup '$d/lumio.db'"
sudo -u lumio cp -a /var/lib/lumio/secrets.json /var/lib/lumio/profiles "$d"/
```

`.backup` is safe while the app runs; never copy `lumio.db`, `lumio.db-wal` or `lumio.db-shm` by themselves.

### Restoring a daily backup

This moves the current files aside and deletes nothing. With a wrong date it stops before touching anything; if a later step fails, the app stays stopped. Chats newer than the backup are not in it.

```sh
d=/var/backups/lumio/<YYYY-MM-DD>
old=/var/lib/lumio/backup/before-restore-$(date +%F-%H%M%S)
sudo test -f "$d/lumio.db" && {
  cd /opt/lumio-compose && sudo docker compose stop app &&
  sudo -u lumio mkdir -p "$old" &&
  sudo sh -c "mv /var/lib/lumio/lumio.db* /var/lib/lumio/secrets.json /var/lib/lumio/profiles '$old'/" &&
  sudo sh -c "cp -a '$d'/lumio.db* '$d/secrets.json' '$d/profiles' /var/lib/lumio/" &&
  sudo docker compose start app && echo restored
} || echo "NOT restored: check the date, and what is in $old"
```

If only the database is damaged, move and copy only `lumio.db*`, so newer provider keys are kept. To undo a restore, do the same with `$old` as the source.

### Testing a restore

Now and every three months. It works on a copy while the app keeps running:

```sh
t=$(sudo -u lumio mktemp -d /tmp/lumio-drill.XXXXXX)
sudo cp -a /var/backups/lumio/<YYYY-MM-DD>/. "$t"/
sudo sqlite3 "$t/lumio.db" 'pragma integrity_check; select count(*), max(updated) from chats'
cd /opt/lumio-compose && sudo docker compose run --rm -T --no-deps -v "$t":/restore \
  -e DOLPHINLLM_SECRETS_FILE=/restore/secrets.json app python -m secret_store rotate < /dev/null
sudo rm -rf "$t"
```

It passes with `ok`, the chat count and date you expect, and `Re-encrypted N entries` with N above 0: the master key decrypts every key in the backup.

### Disk snapshots

**Testing one** (once, after the first snapshot). On your laptop, make a temporary disk from the newest snapshot and attach it:

```sh
export AWS_REGION=eu-north-1
i=i-000cc65622436296c
snap=$(aws ec2 describe-snapshots --owner-ids self --filters Name=tag:Name,Values=lumio-daily Name=status,Values=completed --query 'sort_by(Snapshots,&StartTime)[-1].SnapshotId' --output text)
az=$(aws ec2 describe-instances --instance-ids $i --query 'Reservations[0].Instances[0].Placement.AvailabilityZone' --output text)
vol=$(aws ec2 create-volume --snapshot-id $snap --availability-zone $az --volume-type gp3 --query VolumeId --output text)
aws ec2 wait volume-available --volume-ids $vol
aws ec2 attach-volume --volume-id $vol --instance-id $i --device /dev/sdf
```

On the server, find the new 20 GB disk with `lsblk` (normally `nvme1n1`, not the one mounted at `/`), and read the checked backup inside it:

```sh
sudo mkdir -p /mnt/drill && sudo mount -o ro,noload /dev/nvme1n1p1 /mnt/drill
sudo sh -c 'ls /mnt/drill/var/backups/lumio; du -sh /mnt/drill/var/lib/lumio/chats'
t=$(sudo mktemp -d) && sudo cp -a /mnt/drill/var/backups/lumio/<YYYY-MM-DD>/lumio.db "$t"/
sudo sqlite3 "$t/lumio.db" 'pragma integrity_check; select count(*), max(updated) from chats'
sudo rm -rf "$t"; sudo umount /mnt/drill
```

Back on the laptop, in the same shell, remove the disk. Do this before the server next reboots: both disks carry the same label, so it could start from the wrong one.

```sh
aws ec2 detach-volume --volume-id $vol && aws ec2 wait volume-available --volume-ids $vol && aws ec2 delete-volume --volume-id $vol
```

**Replacing a lost server.** Set `AWS_REGION` and `snap` as above, then start a new server from the snapshot and move the address to it (not tested):

```sh
ami=$(aws ec2 register-image --name lumio-restore-$(date +%F-%H%M) --architecture x86_64 --virtualization-type hvm --ena-support --boot-mode uefi-preferred \
  --root-device-name /dev/sda1 --block-device-mappings "DeviceName=/dev/sda1,Ebs={SnapshotId=$snap,VolumeType=gp3}" --query ImageId --output text)
new=$(aws ec2 run-instances --image-id $ami --instance-type t3.micro --key-name lumio-keypair --subnet-id subnet-005deda3c35034d67 \
  --security-group-ids sg-0a176b7962d3e3206 --metadata-options HttpTokens=required,HttpPutResponseHopLimit=1 \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=Lumio}]' --query 'Instances[0].InstanceId' --output text)
aws ec2 wait instance-running --instance-ids $new
aws ec2 associate-address --instance-id $new --allocation-id eipalloc-07607fd866757c60c --allow-reassociation
```

Docker starts the app on boot. Terraform still points at the old server afterwards, so re-import the instance and address association before the next `terraform apply`.

**Who can read a snapshot.** `/etc/lumio` and `/var/lib/lumio` are on the same unencrypted disk, so **a snapshot contains the chats, `secrets.json` and the master key: anyone who can restore or share it can read them all.** Terraform blocks public sharing for the whole region; sharing with a specific AWS account stays possible, so protect the AWS login with MFA. Keeping the key out of snapshots would need a separate volume or a key service.

### Master key

**What the encryption does protect:** copies of `secrets.json` or of `/var/lib/lumio` taken without `/etc/lumio` (for example an off-box file backup), and plaintext keys at rest in a file. It does not protect chats, which are plain text in the database.

**Keep a separate copy of the master key** (password manager). If the key is lost, the encrypted keys are unrecoverable and each person must re-enter their provider keys.

**Rotating the master key.** Run on the server, using the `lumio` helper so the command runs as the service user with the configured `DOLPHINLLM_SECRETS_FILE` and key file (running `python -m secret_store rotate` as your own user cannot read `/etc/lumio` and has no secrets file configured):

```sh
old=$(sudo cat /etc/lumio/secret.key)
new=$(openssl rand -base64 32 | tr '+/' '-_')
printf '%s,%s\n' "$new" "$old" | sudo tee /etc/lumio/secret.key > /dev/null
lumio secret_store rotate          # re-encrypts every entry with the first key; changes nothing if any entry fails to decrypt
printf '%s\n' "$new" | sudo tee /etc/lumio/secret.key > /dev/null
```

Save the new key in your password manager and back up `secrets.json` again. By the code, the key file is re-read on every use, so the running service picks up each change without a restart. A restart (after `daemon-reload`) is required only if the key is supplied through `DOLPHINLLM_SECRET_KEY` in the unit file, because that is read from the process environment at start. If you want certainty, `sudo systemctl restart lumio` afterwards is harmless. This procedure has not been run against a live server from here.

`unattended-upgrades` patches the OS; reboot now and then.

## Rolling back

**Rolling back an image (Docker setup).** `make rollback` switches back to the previous tag recorded on the server, and `make rollback TAG=<12-character commit id>` to any commit whose image still exists in GHCR. It re-pulls that image, so it works even after the server pruned it. The database is not rolled back, so the schema caveats below apply; for a code-only problem it is the fastest way out. Fix forward afterwards: the next `make deploy` ships whatever is on `main`.

**Ordinary rollback.** Revert the bad change on `main` through a pull request, then run `make deploy` (it only ships `main`). This is safe when the releases share the database schema and the secrets and sign-in design. Check the schema the database is stamped with against the older release's `SCHEMA_VERSION` in `storage.py`:

```sh
sudo -u lumio sqlite3 /var/lib/lumio/lumio.db 'PRAGMA user_version'
```

An older build refuses to open a database with a newer version (on purpose). The free-trial release stamps schema 3, so rolling back to an earlier image fails at startup; see [UPGRADING.md](UPGRADING.md#free-trial-schema-3). Deploying it then fails at startup instead of serving data it doesn't understand.

**Rollback across an incompatible database or authentication change.** Deploying old code onto the new data won't work, and shouldn't be forced. The accounts release stamped the database schema 2; the release before it has no per-user scoping and no sign-in, so without Caddy's `basic_auth` it would show every chat to anyone. To go back past it:

1. `sudo systemctl stop lumio`, then restore a database backup taken before the upgrade (with the `secrets.json` and `profiles.json` from the same time) and delete any leftover `lumio.db-wal` and `lumio.db-shm`. Chats and keys created since are not in it.
2. Restore the `basic_auth` block in the Caddyfile (a `basic_auth { <user> <hash from caddy hash-password> }` inside the site block) and reload Caddy **before** the old release is reachable.
3. Revert on `main` and `make deploy`.

[UPGRADING.md](UPGRADING.md) lists what each past upgrade changed.

## Limits to know

- The generation lease uses the server's wall clock: a large clock jump while a reply streams could let a second send start in that chat.
- uvicorn must stay on 127.0.0.1 behind Caddy: the app takes the client address from the proxy for rate limiting.
- Five failed sign-ins lock a username for 15 minutes, so a stranger who knows a username can keep its owner out. Accepted: the alternative is no limit on guessing.
- Provider URLs on a server must resolve to public addresses, so a local Ollama can't be used there.
- Not verifiable from the repository: the EC2, Caddy-install and EBS steps, the Let's Encrypt/sslip.io behavior, and the first-time order end to end. It was checked against the Makefile and code, not executed.
