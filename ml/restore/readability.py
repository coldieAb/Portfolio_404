"""Can the restored letters be read? PSNR does not say, so this asks a reader that has nothing to do with the
network: the offline text recogniser that comes with Windows.

    python readability.py --work <folder> --name <checkpoint>

It prints the share of letters read correctly for each capital height, on typefaces and strings that training
never saw. The first line, the sharp original, is the best the recogniser can do.
"""
import argparse
import collections
import json
import subprocess
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageDraw

import data
import train

CAPS = (30, 22, 17, 13, 10)                    # capital heights in sharp pixels
LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"           # without I and O, which the recogniser takes for 1 and 0

RECOGNISE = r"""
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
[void][Windows.Storage.StorageFile,Windows.Foundation,ContentType=WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Wait-Op($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
Get-ChildItem 'FOLDER' -Filter *.png | ForEach-Object {
  $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($_.FullName)) ([Windows.Storage.StorageFile])
  $stream = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Wait-Op ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Wait-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $stream.Dispose()
  "$($_.BaseName)`t$($result.Text)"
}
"""


def draw_page(rng, font):
    """Two rows of eight random letters for every size. Returns the sharp page and (height, text, baseline)."""
    canvas, rows, y = Image.new("L", (data.CHART_W * data.SS, data.CHART_H * data.SS), 0), [], 0.0
    for cap in np.repeat(CAPS, 2).tolist():
        y += cap * 1.42 + 1
        text = data.random_text(rng, 8, LETTERS)
        data.draw_row(ImageDraw.Draw(canvas), text, font, cap, data.CHART_W / 2, y, 0.12)
        rows.append((cap, text, y))
    return 1 - data.finish(canvas).astype(np.float32) / 255, rows


def save_row(image, cap, y, path):
    """Every row is enlarged to the same letter height, so the recogniser is not put off by small print."""
    row = image[max(0, int(y - cap * 1.3)):int(y + cap * 0.35)]
    row = Image.fromarray((row * 255).round().astype(np.uint8))
    row = row.resize((int(row.width * 60 / cap), int(row.height * 60 / cap)), Image.BICUBIC)
    framed = Image.new("L", (row.width + 80, row.height + 80), 255)
    framed.paste(row, (40, 40))
    framed.save(path)


def edit_distance(a, b):
    line = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        previous, line = line, [i]
        for j, y in enumerate(b, 1):
            line.append(min(previous[j] + 1, line[-1] + 1, previous[j - 1] + (x != y)))
    return line[-1]


def measure(model, fonts, folder, blurs=(0.6, 0.8, 1.0), noise=0.01, seed=777):
    folder.mkdir(parents=True, exist_ok=True)
    for old in folder.glob("*.png"):
        old.unlink()
    rng, truth = np.random.default_rng(seed), {}
    for f, font in enumerate(fonts):
        sharp, rows = draw_page(rng, font)
        versions = {("sharp", ""): sharp}
        for blur in blurs:
            small = data.degrade(sharp, blur, 0, 0, noise, 50 + f)
            versions["bicubic", blur], versions["network", blur] = train.bicubic(small), train.run(model, small)
        for v, (version, image) in enumerate(versions.items()):
            for r, (cap, text, y) in enumerate(rows):
                save_row(image, cap, y, folder / f"{f}-{v}-{r}.png")
                truth[f"{f}-{v}-{r}"] = version, cap, text
    answer = subprocess.run(["powershell", "-NoProfile", "-Command", RECOGNISE.replace("FOLDER", str(folder.resolve()))],
                            capture_output=True, text=True, encoding="utf-8", errors="replace", check=True)
    scores = collections.defaultdict(list)
    read = dict((line.split("\t") + [""])[:2] for line in answer.stdout.splitlines() if "\t" in line)
    if len(read) != len(truth):
        raise RuntimeError(f"the recogniser answered for {len(read)} of {len(truth)} rows. {answer.stderr[:300]}")
    for key, (version, cap, text) in truth.items():
        found = "".join(c for c in read[key].upper() if c.isalnum())
        scores[version, cap].append(max(0.0, 1 - edit_distance(text, found) / len(text)))
    return {f"{kind} {blur}".strip(): {cap: round(100 * float(np.mean(scores[(kind, blur), cap]))) for cap in CAPS}
            for kind, blur in dict.fromkeys(k[0] for k in scores)}


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--work", required=True)
    p.add_argument("--name", default="restore")
    p.add_argument("--site", action="store_true", help="use the typefaces of the site instead of the held-out ones")
    args = p.parse_args()
    torch.set_num_threads(4)
    work = Path(args.work)
    fonts = data.prepare_fonts(work / "fonts", None)
    fonts["anybody"] = sorted(str(f) for f in (work / "fonts").glob("anybody-*.ttf"))
    group = train.site_fonts(fonts) if args.site else fonts["held"]
    _, model = train.quantise(train.load(work / f"{args.name}.pt"))
    table = measure(model, group, work / "readability")
    print("letters read correctly, %   " + "".join(f"{cap:>4} px" for cap in CAPS))
    for name, row in table.items():
        print(f"{name:<28}" + "".join(f"{row[cap]:>7}" for cap in CAPS))
    print(json.dumps(table))
