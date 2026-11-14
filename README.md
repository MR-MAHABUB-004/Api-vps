# API VPS

Modular API server. Every folder in `modules/` becomes a route.

```
modules/YouTube  ->  http://IP:PORT/YouTube
modules/Weather  ->  http://IP:PORT/Weather
```

- `http://IP:PORT/` : API docs and a page to test every endpoint
- `http://IP:PORT/admin` : sign-in, then **Modules** (create / edit / rename / disable / delete) and **Shell** (git pull, commit, push, npm install, restart)

## Run on the VPS

```bash
# Node 18+ required
npm install
ADMIN_PASSWORD='choose-a-long-password' PORT=3000 node server.js   # quick test

# keep it running (survives logout and reboot)
npm i -g pm2
# set ADMIN_PASSWORD in ecosystem.config.js (env section), then:
pm2 start ecosystem.config.js
pm2 save && pm2 startup

sudo ufw allow 3000/tcp      # if the firewall is on
```

If `ADMIN_PASSWORD` is not set, a random one is generated, saved in `.admin-password` and printed once in the log.

## Admin security (read this)

The Shell page runs commands as the user that runs the server. Treat the admin password like SSH access.

- Sign-in is required for every admin page and API. 5 wrong passwords lock that IP for 5 minutes.
- Plain `http://IP:PORT` sends the password unencrypted. Use HTTPS before exposing this to the internet: put nginx + a domain + Let's Encrypt in front, then start the server with `TRUST_PROXY=1`. Without a domain, use an SSH tunnel (`ssh -L 3000:localhost:3000 user@IP`, then open `localhost:3000/admin`) or set `ADMIN_DISABLED=1` and manage over SSH.
- Run the server as a normal user, not root.
- `ADMIN_DISABLED=1` removes all admin routes.

## Modules page

- **New** copies `modules/_template` and makes it live right away.
- **Save** writes the file. **Save & reload** also applies it with no restart. **Reload** re-reads every module from disk.
- **Disable** renames the folder to `_Name` (not loaded). **Enable** reverses it.
- **Delete** moves the folder to `.trash/` on the server. Nothing is erased.
- A module with a syntax error shows an `error` badge and the message. The other modules keep working.
- Changes made outside the page (git pull, shell) need **Reload** or **Restart server**.

## Shell page

Quick buttons: Git status, Git pull, Commit all, Git push, npm install, Logs. Or type any command; `cd` is remembered, Up/Down shows history, Stop cancels a running command. Each command stops after 2 minutes. No interactive programs (nano, vim, password prompts).

`git push` needs credentials already set up on the VPS (SSH key or a token in the remote URL). The project folder must be a git clone:

```bash
git clone git@github.com:YOU/REPO.git && cd REPO
```

**Restart server** works only under pm2 or systemd (systemd needs `Restart=always`).

## YouTube module

| Request | What it does |
| --- | --- |
| `GET /YouTube?url=...&format=mp3` | JSON with `downloadUrl` |
| `POST /YouTube` `{"url":"...","format":"720"}` | same, JSON body |
| `GET /YouTube/redirect?url=...&format=720` | 302 redirect to the file |
| `GET /YouTube/formats` | supported formats |

## Add a module by hand

1. `cp -r modules/_template modules/Weather`
2. Edit `modules/Weather/index.js`
3. Reload from the Modules page (or `pm2 restart api-vps`)

Other routes: `/health`, `/_meta` (module list as JSON), `/docs` (same as `/`).
