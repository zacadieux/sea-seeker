# Sea Seeker

A 3D sailing adventure: weather, ship upgrades, crew, pirate battles and island treasure.

- `app/` is the game itself (plain HTML and JavaScript, everything bundled so it plays offline).
- `main.js` wraps it as a desktop app with Electron: `npm install`, then `npm start`, or `npm run dist` for an AppImage and .deb.

## Updating the game in Cadieux Creations

The launcher installs Sea Seeker from `update/latest.json` in this repo. To ship a new version:

1. Bump `version` in `package.json`.
2. Run `./publish-update.sh "What changed"`.
3. Commit and push.

Launchers pick it up within about 30 minutes, or right away with **Check for updates**, and install it automatically when auto-update is on.
