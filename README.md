# Portfolio of Abin Mohammed Nizam

Behind the page drifts a sheet of dust, up to 84,000 grains of it. Point at a project and the dust gathers into a picture of it: a phone, a pair of scales, a mountain, a photograph. Scrolling moves a camera over a large map: it starts on the headline, zooms out until every section is in view, then flies from project to project. On a phone it is one continuous page that follows the finger, and the button at the bottom shows everything at once. The demos run in the visitor's browser, and nothing is sent anywhere.

## Run it

Needs Node 22.18 or newer.

```bash
npm install
npm run dev        # http://localhost:4321
npm run build      # writes dist/
npm run preview    # serves dist/ the way a host would
```

## Change the content

| To change | Edit |
| --- | --- |
| Any text, link, skill, date or project | [src/content/site.ts](src/content/site.ts) |
| Status next to the green dot | `person.status` in the same file (`''` hides it) |
| Testimonials, awards, booking link, Figma prototype | `extras` in the same file. Each one shows up once it is filled in |
| The downloadable CV | `resume/resume.tex` (kept out of the repository), then `npm run cv` (needs [Tectonic](https://tectonic-typesetting.github.io)) |
| Colours and fonts | [src/styles/tokens.css](src/styles/tokens.css) |
| Order of the tour | `regions` in `site.ts`, and the columns in `layout()` in [src/engine/stage.ts](src/engine/stage.ts) |

The web version of the CV leaves out the phone number. `npm run cv -- --with-phone` puts it back.

After a visual change, `npm run pictures` retakes the sharing image, the icons and the still inside the phone (the dev server has to be running).

## Put it online

The build is plain files, so any static host works.

**Cloudflare** (free, no traffic limit):

```bash
npx wrangler login
npm run build
npx wrangler deploy
```

The settings are in [wrangler.jsonc](wrangler.jsonc).

**GitHub Pages** (free): in the repository, choose *Settings → Pages → Source: GitHub Actions* once. After that, every push to `main` builds the site and publishes it through [.github/workflows/pages.yml](.github/workflows/pages.yml), which works out the address by itself. For `Portfolio_404` that is https://coldieab.github.io/Portfolio_404/.

Set `SITE_URL` to the final address when you build, so that shared links show the right picture:

```bash
SITE_URL=https://example.com npm run build
```

## How it works

```
src/engine/path.ts        Zoom-and-pan flights between stops (van Wijk and Nuij, 2003), or one straight path on phones
src/engine/stage.ts       Scroll position → camera → where every section sits on screen
src/engine/dust/          The dust, in WebGL2: every grain is pulled by a spring, and all of it stays on the graphics card
src/engine/slide/         The cells inside the phone of the screening demo
src/ui/backdrop.ts        What the dust does: which picture, where, how bright, in which colour
src/ui/                   Navigation, sound, console
src/components/regions/   One file per section
src/demos/                What each section does, loaded shortly before it is needed
ml/cells/                 Training code for the cell classifier in the phone
ml/restore/               Training code for the image restoration network
scripts/                  CV, pictures, offline support
```

Sections are ordinary HTML placed on the map with CSS transforms. Native scrolling drives everything, so the keyboard, touch, the scroll bar and screen readers behave normally. On narrow screens the sections stand in four columns, and the top of each column is drawn a second time below the one before it, so scrolling from column to column has no seam. If WebGL2 or JavaScript is missing, or the visitor prefers reduced motion, the same HTML shows as a normal page. `?view=plain` and `?view=slide` force one or the other. The site opens dark, and remembers when a visitor picks light.

### What is real in the demos

| Demo | What runs | What it is not |
| --- | --- | --- |
| Screening phone | A small CNN reads the pixels in the viewfinder. Labels and confidence are its own, mistakes included | The clinical screening model |
| Law Genie | BM25 search over 29 articles of the Constitution of India. It quotes them or declines | The full assistant, which uses LangChain and Gemini |
| Landslides | The infinite-slope safety formula, computed for every point of a generated hillside | The thesis CNN |
| Restoration | A residual-attention network with gated fusion, trained for this page | The original project's model |

Every cell in the phone is generated. There are no patient images in this repository.

### Change the dust

| To change | Edit |
| --- | --- |
| The picture for a project | [src/engine/dust/shapes.ts](src/engine/dust/shapes.ts) |
| Colours in either theme | `NIGHT` and `PAPER` in [src/ui/backdrop.ts](src/ui/backdrop.ts) |
| How it lies behind each section, and how bright | `POSE` in the same file |
| How many grains | the numbers in the constructor there (fewer on phones) |

It draws less when frames arrive late, and stops once nobody has touched the page for a while.

## Tests

```bash
npm run check          # types
npm run test:logic     # search answers, and both networks against PyTorch
npm run build && npm run test:browser
```

The browser tests cover the scroll tour, keyboard use, the dust, each demo, phone layout, reduced motion, no JavaScript, and accessibility in both themes.
