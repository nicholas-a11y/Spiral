# Spiral generator

A static, client-side spiral generator that exports true-size SVG files for LightBurn.

## Run locally

Open `site/index.html` in a browser. The page has no runtime dependencies or build step.

## Test

Requires Node.js 22 or later:

```sh
npm ci
npx playwright install --only-shell chromium
npm test
```

The tests cover the geometry engine and exercise the static page in Chromium, including its SVG downloads. Playwright is a development dependency; the site itself has no runtime dependencies.

## Publish with GitHub Pages

The GitHub Actions workflow tests pull requests and pushes to `main`. After a passing push to `main`, it deploys only the contents of `site/` to GitHub Pages. It can also be run manually from the Actions tab; only runs on `main` deploy.

In the repository settings, choose **Settings → Pages → Build and deployment → Source → GitHub Actions**. The expected site URL is:

https://nicholas-a11y.github.io/SpiralToolpath/

## SVG sizing

Exports declare millimetre dimensions and retain a 0.001 mm safety margin around the geometry to prevent decimal rounding from clipping the path. LightBurn import sizing should still be verified with a known measurement before production use.
