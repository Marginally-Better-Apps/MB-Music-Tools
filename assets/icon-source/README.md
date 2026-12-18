# App icon source

The mark is the app's own geometry: a brass disc (the pitch you play, the beat you are on) slipping into a cream ring (the target), a moment before unison. It is drawn here from two circles, with no third-party artwork.

- `app-icon.svg`: the raster fallback and Settings header (1024 px).
- `ring.svg`, `disc.svg`: the Icon Composer layers in `assets/expo.icon`, which add the native glass treatment.
- `splash.svg`, `splash-dark.svg`: launch marks for the paper and stage backgrounds.

To regenerate the raster assets without adding a runtime dependency:

```sh
npm install --prefix /tmp/mb-icon-tools @resvg/resvg-js
node scripts/generate-app-icon.cjs /tmp/mb-icon-tools/node_modules/@resvg/resvg-js
```
