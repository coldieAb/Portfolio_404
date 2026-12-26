# Cell classifier

Names the cell under the visitor's pointer. It reads the pixels the slide has just drawn, in the browser.

**Data.** The slide is generated, so every cell's true kind is known. `lab.astro` (at /lab, development only) draws many slides the way
the site does (cell radius 12 to 450 css px, pixel ratio 1 to 1.5 and the lowered resolutions slow machines get, all
tints, the pointer pushing cells aside) and copies out 32 x 32 patches of stain amounts, 2.2 radii wide and a few px
off centre. Atypical and parabasal cells are topped up. 27,727 patches from 420 slides train it, 4,006 from 60 others
calibrate it. The site's own slide (seed 20) is in neither. Stain gain is applied after the patch is read, so it never
reaches the network. Training still varies it, so that no exact colour gives a kind away.

**Model.** Three 3 x 3 convolutions (12, 24 and 20 channels, strides 2, 2, 1), the mean of each channel, one linear
layer, softmax. 7,505 parameters, stored as int8 with one scale per channel: 9.3 KB with its JSON. A temperature of
1.15, found on the calibration slides and folded into the last layer, makes the confidence honest.

**Results**, int8 weights:

| Held-out slides | Patches | Accuracy | Centre on screen | Calibration error |
| --- | --- | --- | --- | --- |
| Rare kinds topped up (`test`) | 5,969 | 98.0% | 99.6% | 0.003 |
| Whatever random pointers hit (`natural`) | 2,234 | 96.7% | 99.0% | 0.011 |
| Cell shapes the site never draws | 2,623 | 98.1% | 99.6% | 0.005 |

| Truth (`test`) | superficial | intermediate | parabasal | atypical | neutrophil | Recall |
| --- | --- | --- | --- | --- | --- | --- |
| superficial | 1795 | 49 | 2 | 0 | 1 | 97.2% |
| intermediate | 60 | 1678 | 2 | 1 | 0 | 96.4% |
| parabasal | 1 | 1 | 845 | 0 | 0 | 99.8% |
| atypical | 1 | 0 | 0 | 743 | 0 | 99.9% |
| neutrophil | 0 | 0 | 0 | 0 | 790 | 100% |

Superficial and intermediate cells differ mainly in the size of the nucleus. Most mistakes are cells whose nucleus is
beyond the edge of the screen: only 73% of those are right, and the confidence drops with them. These are drawings with
five clear recipes, so the figures say nothing about real smears.

**Retrain.** With the dev server running and Chrome installed, from the project root:

```
node ml/cells/capture.mjs check             # batched capture against SlideRenderer.readPatch: must be identical
node ml/cells/capture.mjs train             # then val, test, natural-test, new-shapes: about 12 minutes in all
python ml/cells/train.py train              # about 17 minutes on two busy cores
python ml/cells/train.py export             # writes public/models/cells.* and tests/fixtures/cells
node tests/cells-parity.mjs                 # TypeScript against PyTorch, tolerance 1e-5
node ml/cells/bench.mjs                     # time per patch in Chrome
```

Retrain whenever the shaders, `atlas.ts`, `cells.ts` or `readPatch` change what a cell looks like.
