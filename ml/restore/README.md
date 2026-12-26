# The restoration network

A small convolutional network that sharpens blurred text. It runs in a web worker on the
visitor's device (`src/demos/restore/`). It was trained for this site and is a miniature: it
is not the model from the case study.

- 141,897 parameters, stored as 8-bit integers: 141 KB
- Input: a greyscale image at half size, with blur, camera shake and noise
- Output: the same image at full size

## Files

| File | What it does |
| --- | --- |
| `data.py` | Draws random text in many typefaces and damages it the way `degrade.ts` does |
| `train.py` | Trains, compresses the weights and writes `public/models/restore.{json,bin}` and the test fixtures |
| `readability.py` | Has an independent text reader read the results |

## How well it works

Measured on typefaces that were kept out of training. Higher is better.

| Blur | Simple enlarging (bicubic) | Network |
| --- | --- | --- |
| 0.3 | 19.66 dB | 26.99 dB |
| 0.6 | 17.72 dB | 25.30 dB |
| 1.0 | 15.73 dB | 22.75 dB |

Letters an independent reader got right:

| | 30 px | 22 px | 17 px | 13 px | 10 px |
| --- | --- | --- | --- | --- | --- |
| Sharp original | 99% | 93% | 98% | 88% | 97% |
| Blur 0.6, enlarged | 90% | 84% | 34% | 0% | 0% |
| Blur 0.6, network | 98% | 92% | 87% | 34% | 16% |
| Blur 1.0, enlarged | 56% | 4% | 0% | 0% | 0% |
| Blur 1.0, network | 99% | 85% | 65% | 5% | 2% |

Below about 15 px at strong blur the letters are gone, and the network draws letter-like
shapes that can be wrong. The site says so next to the demo.

## Check it

`npm run test:logic` compares the browser code with PyTorch on saved examples.
