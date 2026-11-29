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

The GitHub Actions workflow tests pull requests and pushes to `main`. After a passing push to `main`, it builds the site with `node scripts/build-site.js _site` and deploys `_site/` to GitHub Pages. The build minifies the scripts and inlines them into `index.html`, so the published page is a single file. The tests also load the built page. The workflow can also be run manually from the Actions tab; only runs on `main` deploy.

In the repository settings, choose **Settings → Pages → Build and deployment → Source → GitHub Actions**. The expected site URL is:

https://nicholas-a11y.github.io/Spiral/

## SVG sizing

**Maximum size** (400 mm by default) is the largest square the spirals should fit in, centred on the point each spiral winds around. Each spiral's **Turns** slider is limited to the most turns that fit, up to 999. Spirals whose size does not grow with turns (Fermat, hyperbolic, lituus, clothoid) can always reach 999; their size settings are not limited, so they can extend past the work area. Quarter-arc is limited to 10 turns because further arcs are too small to cut.

Previews stay centred on that winding point, so changing turns does not shift the view. When **Show grid** is on, the grid covers only the work area and its edge is drawn heavier; a spiral at its turn limit shows the whole work area with a small margin around it.

Hyperbolic, lituus, and Euler / clothoid spirals are hidden by default; use their buttons or **Show all** to show them. Shared links keep the selection.

Exports declare millimetre dimensions and retain a 0.001 mm safety margin around the geometry to prevent decimal rounding from clipping the path. Verify sizing in the target application with a known measurement before production use.
