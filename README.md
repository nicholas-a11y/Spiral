# Spiral generator

A static, client-side spiral generator that exports true-size SVG files for LightBurn.

## Run locally

Open `site/index.html` in a browser. The page has no runtime dependencies or build step.

## Test

Requires Node.js 22 or later:

```sh
npm test
```

Tests use Node's built-in test runner and need no package installation.

## Publish with GitHub Pages

The GitHub Actions workflow runs tests for pushes and pull requests. A passing push to `main` deploys the contents of `site/` to GitHub Pages.

In the repository settings, choose **Settings → Pages → Build and deployment → Source → GitHub Actions**. The expected site URL is:

https://nicholas-leqeta-lightburn.github.io/spiralgenerator/

## SVG sizing

Exports declare millimetre dimensions and retain a 0.001 mm safety margin around the geometry to prevent decimal rounding from clipping the path. LightBurn import sizing should still be verified with a known measurement before production use.
