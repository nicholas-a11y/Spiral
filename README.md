# Spiral generator

A static, client-side spiral generator that exports true-size SVG files.

## Run locally

Open `site/index.html` in a browser. The page has no runtime dependencies or build step.

## Languages

The interface supports English, Spanish (Spain and Latin America), German, French, Portuguese (Brazil and Portugal), Italian, and Dutch. It starts in the best matching language from the browser's language preferences; you can also choose a language manually. The selection is saved in the `lang` query parameter (for example, `?lang=fr`), so a shared link opens in the same language.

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

https://nicholas-a11y.github.io/Spiral/

## SVG sizing

**Maximum size** (400 mm by default) is the largest square the spirals should fit in. Each spiral's **Turns** slider is limited to the most turns that fit, up to 999. Spirals whose size does not grow with turns (Fermat, hyperbolic, lituus, clothoid) can always reach 999; quarter-arc is limited to 10 turns because further arcs are too small to cut. Previews stay centred on the point each spiral winds around, so changing turns does not shift the view.

Exports declare millimetre dimensions and retain a 0.001 mm safety margin around the geometry to prevent decimal rounding from clipping the path. Verify sizing in the target application with a known measurement before production use.
