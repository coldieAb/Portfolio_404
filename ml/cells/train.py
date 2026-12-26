"""A very small cell classifier, trained on patches of the site's own slide.

    python ml/cells/train.py train      train, calibrate, and keep the float weights in ml/data/cells
    python ml/cells/train.py export     quantise, measure on held-out slides, write the site's files and test fixtures

Input is what SlideRenderer.readPatch returns: 32 x 32 stain amounts (haematoxylin, eosin, light green,
orange G), one byte each, bottom row first. Output is a probability for each of the five KINDS in cells.ts.
"""
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

torch.set_num_threads(2)  # the machine is shared
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = ROOT / 'ml/data/cells'
MODELS = ROOT / 'public/models'
FIXTURES = ROOT / 'tests/fixtures/cells'
KINDS = ['superficial', 'intermediate', 'parabasal', 'atypical', 'neutrophil']
WIDTHS = (12, 24, 20)
EPOCHS = 45
BATCH = 256


def load(split):
    """Patches stay on disk as bytes and are read a batch at a time, so memory use is small."""
    y = np.fromfile(DATA / f'{split}.labels.u8', np.uint8)
    x = np.memmap(DATA / f'{split}.patches.u8', np.uint8, 'r').reshape(len(y), 32, 32, 4)
    meta = np.fromfile(DATA / f'{split}.meta.f32', np.float32).reshape(len(y), 6)
    return x, torch.from_numpy(y.astype(np.int64)), meta


def to_float(x):
    return torch.from_numpy(np.array(x)).permute(0, 3, 1, 2).float() / 255


# ---------------------------------------------------------------- model

class CellNet(nn.Module):
    """Three convolutions without padding, the mean of each feature over the patch, one linear layer.

    Batch normalisation only helps training. It is folded into the convolutions before export.
    """

    def __init__(self):
        super().__init__()
        a, b, c = WIDTHS
        self.convs = nn.ModuleList([nn.Conv2d(4, a, 3, 2), nn.Conv2d(a, b, 3, 2), nn.Conv2d(b, c, 3, 1)])
        self.norms = nn.ModuleList([nn.BatchNorm2d(n) for n in WIDTHS])
        self.out = nn.Linear(c, len(KINDS))

    def forward(self, x):
        for conv, norm in zip(self.convs, self.norms):
            x = F.relu(norm(conv(x)))
        return self.out(x.mean((2, 3)))


def folded(net, temperature):
    """The same function as plain (weight, bias) pairs, with calibration built into the last layer."""
    layers = []
    for conv, norm in zip(net.convs, net.norms):
        k = norm.weight / torch.sqrt(norm.running_var + norm.eps)
        layers.append(((conv.weight * k[:, None, None, None]).detach(), (conv.bias * k + norm.bias - norm.running_mean * k).detach()))
    layers.append(((net.out.weight / temperature).detach(), (net.out.bias / temperature).detach()))
    return layers


def run(layers, x):
    for (w, b), stride in zip(layers[:3], (2, 2, 1)):
        x = F.relu(F.conv2d(x, w, b, stride))
    return F.linear(x.mean((2, 3)), *layers[3])


# ---------------------------------------------------------------- training

def augment(x, rng):
    """Things that vary on the site, pushed a little further than they go there."""
    n = len(x)
    # Any rotation, mirror, a few px off centre, slightly the wrong size
    a = rng.uniform(0, 2 * math.pi, n)
    s = np.exp(rng.normal(0, 0.05, n))
    m = np.where(rng.random(n) < 0.5, -1.0, 1.0)
    t = rng.normal(0, 0.05, (2, n))
    mat = np.stack([np.stack([s * np.cos(a) * m, -s * np.sin(a), t[0]], 1), np.stack([s * np.sin(a) * m, s * np.cos(a), t[1]], 1)], 1)
    grid = F.affine_grid(torch.from_numpy(mat).float(), x.shape, align_corners=False)
    x = F.grid_sample(x, grid, padding_mode='border', align_corners=False)
    # Stain strength: overall and per dye, so that no exact colour gives a kind away
    gain = np.exp(rng.normal(0, 0.12, (n, 1)) + rng.normal(0, 0.16, (n, 4)))
    x = x * torch.from_numpy(gain).float()[:, :, None, None]
    # Out of focus
    soft = torch.from_numpy(rng.random(n) < 0.25)
    k = torch.tensor([1.0, 2.0, 1.0])
    k = (k[:, None] * k[None] / 16).expand(4, 1, 3, 3)
    x[soft] = F.conv2d(F.pad(x[soft], (1, 1, 1, 1), 'replicate'), k, groups=4)
    return x.clamp(0, 1)


@torch.no_grad()
def logits_of(fn, x):
    return torch.cat([fn(to_float(x[i:i + 512])) for i in range(0, len(x), 512)])


def fit_temperature(z, y):
    """One number that makes the confidence honest: found on validation slides, it never changes the winner."""
    grid = torch.exp(torch.linspace(math.log(0.3), math.log(5), 400))
    return grid[torch.stack([F.cross_entropy(z / t, y) for t in grid]).argmin()].item()


def calibration_error(z, y, bins=10):
    p, k = z.softmax(1).max(1)
    hit = (k == y).float()
    b = (p * bins).long().clamp(max=bins - 1)
    return sum(((p[b == i].mean() - hit[b == i].mean()).abs() * (b == i).float().mean()).item() for i in range(bins) if (b == i).any())


def train():
    torch.manual_seed(1)
    rng = np.random.default_rng(1)
    x, y, _ = load('train')
    xv, yv, _ = load('val')
    counts = torch.bincount(y, minlength=5)
    print('train', len(y), counts.tolist(), 'val', len(yv), flush=True)
    # Every kind equally often in an epoch
    draw = (1 / counts.double())[y].numpy()
    draw /= draw.sum()

    net = CellNet()
    print('parameters', sum(p.numel() for c in [*net.convs, net.out] for p in c.parameters()), flush=True)
    steps = len(y) // BATCH
    opt = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=1e-3)
    plan = torch.optim.lr_scheduler.OneCycleLR(opt, 1e-2, total_steps=EPOCHS * steps, pct_start=0.15)
    t0 = time.time()
    for epoch in range(EPOCHS):
        net.train()
        total = 0.0
        order = rng.choice(len(y), steps * BATCH, p=draw)
        for i in range(steps):
            idx = np.sort(order[i * BATCH:(i + 1) * BATCH])
            loss = F.cross_entropy(net(augment(to_float(x[idx]), rng)), y[idx])
            opt.zero_grad()
            loss.backward()
            opt.step()
            plan.step()
            total += loss.item()
        if epoch % 5 == 4 or epoch == 0:
            net.eval()
            z = logits_of(net, xv)
            print(f'epoch {epoch + 1}  loss {total / steps:.4f}  val loss {F.cross_entropy(z, yv):.4f}  '
                  f'val accuracy {(z.argmax(1) == yv).float().mean():.4f}  {time.time() - t0:.0f} s', flush=True)
    net.eval()
    z = logits_of(net, xv)
    temperature = fit_temperature(z, yv)
    print(f'temperature {temperature:.3f}: val loss {F.cross_entropy(z, yv):.4f} -> {F.cross_entropy(z / temperature, yv):.4f}, '
          f'calibration error {calibration_error(z, yv):.4f} -> {calibration_error(z / temperature, yv):.4f}')
    torch.save({'net': net.state_dict(), 'temperature': temperature}, DATA / 'cells.pt')


# ---------------------------------------------------------------- export

def quantise(w):
    """int8 with one scale per output channel."""
    scale = w.abs().flatten(1).amax(1) / 127
    q = torch.round(w / scale.view(-1, *[1] * (w.dim() - 1))).to(torch.int8)
    return q, scale


def report(z, y):
    k = z.argmax(1)
    m = torch.zeros(5, 5, dtype=torch.long)
    for a, b in zip(y, k):
        m[a, b] += 1
    return {
        'n': len(y),
        'accuracy': round((k == y).float().mean().item(), 4),
        'calibrationError': round(calibration_error(z, y), 4),
        'recall': [round((m[i, i] / m[i].sum()).item(), 4) if m[i].sum() else None for i in range(5)],
        'confusion': m.tolist(),
    }


def export():
    saved = torch.load(DATA / 'cells.pt', weights_only=True)
    net = CellNet()
    net.load_state_dict(saved['net'])
    net.eval()
    exact = folded(net, saved['temperature'])

    layers, blob_w, blob_b, rounded, at = [], [], [], [], 0
    for i, (w, b) in enumerate(exact):
        q, scale = quantise(w)
        scale = torch.tensor([float(f'{s:.6g}') for s in scale.tolist()], dtype=torch.float32)
        rounded.append((q.float() * scale.view(-1, *[1] * (w.dim() - 1)), b))
        # Convolution weights are stored output, row, column, input: the order the browser reads them in
        stored = q.permute(0, 2, 3, 1) if q.dim() == 4 else q
        layers.append({
            'type': 'conv' if q.dim() == 4 else 'linear',
            'in': q.shape[1], 'out': q.shape[0],
            **({'kernel': 3, 'stride': (2, 2, 1)[i]} if q.dim() == 4 else {}),
            'scale': [float(f'{s:.6g}') for s in scale.tolist()],
        })
        blob_w.append(stored.numpy().tobytes())
        blob_b.append(b.numpy().astype('<f4').tobytes())
        at += q.numel()
    pad = b'\0' * (-at % 4)
    params = sum(w.numel() + b.numel() for w, b in exact)

    results = {}
    for split in ('test', 'natural-test', 'new-shapes'):
        x, y, meta = load(split)
        z = logits_of(lambda v: run(rounded, v), x)
        zf = logits_of(lambda v: run(exact, v), x)
        results[split] = report(z, y)
        print(split, json.dumps(results[split]))
        print('  float accuracy', round((zf.argmax(1) == y).float().mean().item(), 4),
              ' winner changed by int8:', (zf.argmax(1) != z.argmax(1)).sum().item())
        r = meta[:, 0]
        visible = meta[:, 4] == 1  # a cell can be pointed at while its nucleus is beyond the edge of the screen
        ok = (z.argmax(1) == y).numpy()
        p = z.softmax(1).max(1).values.numpy()
        results[split]['accuracyCentreVisible'] = round(ok[visible].mean().item(), 4)
        for what, s in (('on', visible), ('off', ~visible)):
            print(f'  centre {what} screen: accuracy {ok[s].mean():.4f} of {s.sum()}, calibration error {calibration_error(z[s], y[s]):.4f}')
        for lo, hi in ((12, 20), (20, 40), (40, 100), (100, 200), (200, 451)):
            s = (r >= lo) & (r < hi)
            print(f'  radius {lo}-{hi} px: accuracy {ok[s].mean():.4f} of {s.sum()}')
        for lo, hi in ((0, .5), (.5, .7), (.7, .9), (.9, .97), (.97, 1.01)):
            s = (p >= lo) & (p < hi)
            if s.any():
                print(f'  said {p[s].mean():.3f}, right {ok[s].mean():.3f}, {s.sum()} patches')

    MODELS.mkdir(parents=True, exist_ok=True)
    (MODELS / 'cells.bin').write_bytes(b''.join(blob_w) + pad + b''.join(blob_b))
    meta = {
        'version': 1,
        'classes': KINDS,
        'input': [32, 32, 4],
        'params': params,
        'layout': 'int8 weights of every layer in order, zeros up to a multiple of 4, then float32 biases',
        'layers': layers,
        'temperature': round(saved['temperature'], 4),
        # `test`: rare kinds topped up. `natural`: whatever random pointer positions hit.
        'accuracy': results['test']['accuracy'],
        'test': results['test'],
        'natural': results['natural-test'],
    }
    (MODELS / 'cells.json').write_text(json.dumps(meta, separators=(',', ':')))
    print('parameters', params, ' bytes', sum((MODELS / f).stat().st_size for f in ('cells.bin', 'cells.json')))

    # Fixtures: held-out patches, right and wrong answers alike, plus inputs no slide produces
    x, y, _ = load('test')
    z = logits_of(lambda v: run(rounded, v), x)
    wrong = torch.nonzero(z.argmax(1) != y)[:, 0]
    pick = np.concatenate([np.random.default_rng(3).choice(len(y), 22, replace=False), wrong[:: max(1, len(wrong) // 8)][:8].numpy()])
    odd = np.stack([np.zeros((32, 32, 4), np.uint8), np.full((32, 32, 4), 255, np.uint8),
                    np.random.default_rng(4).integers(0, 256, (32, 32, 4), np.uint8)])
    sample = np.concatenate([x[pick], odd])
    probs = run(rounded, to_float(sample)).softmax(1)
    FIXTURES.mkdir(parents=True, exist_ok=True)
    (FIXTURES / 'patches.u8').write_bytes(sample.tobytes())
    (FIXTURES / 'expected.json').write_text(json.dumps({
        'labels': y[pick].tolist() + [None] * len(odd),
        'probabilities': [[float(f'{v:.8g}') for v in row] for row in probs.tolist()],
    }))


{'train': train, 'export': export}[sys.argv[1]]()
