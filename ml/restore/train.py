"""Joint super-resolution and deblurring of an eye chart, small enough to run as plain JavaScript.

    python train.py train  --minutes 30        train, writing checkpoints and a log to the work folder
    python train.py eval                       held-out PSNR / SSIM and the contact sheet
    python train.py export                     int8 weights for the site, plus test fixtures

The model is a miniature of a gated-fusion network. Two branches look at the same degraded image. One keeps
full detail (super-resolution), the other trades detail for context (deblurring). A learned gate decides,
pixel by pixel and channel by channel, how much of the deblurred features to let into the sharp ones.
"""
import argparse
import json
import math
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

import data
from data import SCALE

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


# ================================================================ model

def conv3(a, b):
    return nn.Conv2d(a, b, 3, padding=1)


class LocalChannelAttention(nn.Module):
    """Channel attention over fixed cells of the page, not over the whole image.

    The usual version averages every channel over the full image. That breaks in two ways here. The browser
    works from top to bottom and shows the first rows before it has seen the last, and the average over a
    strip is not the average over the page, so strips would not join. It would also behave differently on
    small training pages and on a full chart. Cells of 4 x 4 degraded pixels, blended smoothly into each
    other, give the same answer in every case. They also suit a chart better: the big letters at the top
    need other channels than the small ones below.
    """

    def __init__(self, ch, cell, squeeze=4):
        super().__init__()
        self.cell = cell                 # in pixels of this layer's own grid
        self.squeeze = nn.Conv2d(ch, ch // squeeze, 1)
        self.excite = nn.Conv2d(ch // squeeze, ch, 1)

    def forward(self, x):
        y = F.avg_pool2d(x, self.cell) if self.cell > 1 else x
        y = torch.sigmoid(self.excite(F.relu(self.squeeze(y))))
        if self.cell > 1:
            y = F.interpolate(y, scale_factor=self.cell, mode="bilinear", align_corners=False)
        return x * y


class ResidualAttentionBlock(nn.Module):
    def __init__(self, ch, cell):
        super().__init__()
        self.conv1, self.conv2 = conv3(ch, ch), conv3(ch, ch)
        self.attention = LocalChannelAttention(ch, cell)
        with torch.no_grad():            # start close to "do nothing", which keeps early training calm
            self.conv2.weight.mul_(0.2)

    def forward(self, x):
        return x + self.attention(self.conv2(F.relu(self.conv1(x))))


class RestoreNet(nn.Module):
    def __init__(self, fine=14, half=32, core=56, blocks=3):
        super().__init__()
        self.config = dict(fine=fine, half=half, core=core, blocks=blocks)
        # super-resolution branch, on the pixel grid of the degraded image
        self.head = conv3(1, fine)
        self.detail = ResidualAttentionBlock(fine, 4)
        # deblurring branch, on a half-size grid with a quarter-size core: it sees whole letters cheaply
        self.down = conv3(4, half)
        self.deblur = nn.ModuleList(ResidualAttentionBlock(half, 2) for _ in range(blocks))
        self.shrink = nn.Conv2d(4 * half, core, 1)
        self.core = ResidualAttentionBlock(core, 1)
        self.grow = nn.Conv2d(core, 4 * half, 1)
        self.up = nn.Conv2d(half, 4 * fine, 1)
        # gated fusion and reconstruction
        self.gate = nn.Conv2d(2 * fine, fine, 1)
        self.merge = ResidualAttentionBlock(fine, 4)
        self.tail = conv3(fine, SCALE * SCALE)
        with torch.no_grad():
            self.tail.weight.mul_(0.1)
        # used while training only: makes the deblurring branch answer for a deblurred image of its own
        self.aux = conv3(half, 4)

    def forward(self, small, with_aux=False):
        """small: degraded image, white = 1. The network works on ink, so zero padding means more paper."""
        ink = 1 - small
        fine = self.detail(F.relu(self.head(ink)))

        half = F.relu(self.down(F.pixel_unshuffle(ink, 2)))
        for i, block in enumerate(self.deblur):
            half = block(half)
            if i == 0:
                core = self.core(F.relu(self.shrink(F.pixel_unshuffle(half, 2))))
                half = half + F.pixel_shuffle(self.grow(core), 2)
        deblurred = F.pixel_shuffle(self.up(half), 2)

        gate = torch.sigmoid(self.gate(torch.cat([fine, deblurred], 1)))
        fused = self.merge(fine + gate * deblurred)

        base = upscale(ink)                                   # the network only adds what bicubic misses
        out = 1 - (base + F.pixel_shuffle(self.tail(fused), SCALE))
        if with_aux:
            return out, small - F.pixel_shuffle(self.aux(half), 2)
        return out


def upscale(x):
    """Bicubic, a = -0.5, the same as Pillow. (PyTorch only uses that constant when antialias is on.)"""
    return F.interpolate(x, scale_factor=SCALE, mode="bicubic", antialias=True)


def count(model, w=data.CHART_W // SCALE, h=data.CHART_H // SCALE):
    """Parameters that ship, and multiply-adds for one full chart."""
    params = macs = 0
    for name, m in model.named_modules():
        if isinstance(m, nn.Conv2d) and name != "aux":
            quarter = name.startswith(("shrink", "core", "grow")) or "attention" in name
            half = name.startswith(("down", "deblur", "up"))
            params += sum(p.numel() for p in m.parameters())
            macs += m.weight.numel() * (w * h // (16 if quarter else 4 if half else 1))
    return params, macs


# ================================================================ batches

class Batches:
    """Pages arrive drawn and blurred from the shared pool. Noise is added here, fresh every time."""

    def __init__(self, pool, size, seed):
        self.pool, self.size, self.rng = pool, size, np.random.default_rng(seed)

    def next(self):
        picks = self.rng.integers(0, self.pool.slots, self.size)
        sharp = 1 - torch.from_numpy(self.pool.sharp[picks].astype(np.float32) / 255).unsqueeze(1)
        small = 1 - torch.from_numpy(self.pool.small[picks]).unsqueeze(1)
        sigma = data.MAX_NOISE * torch.from_numpy(self.rng.random((self.size, 1, 1, 1)).astype(np.float32) ** 1.5)
        return (small + sigma * torch.randn_like(small)).clamp_(0, 1), sharp


# ================================================================ training

class Weights:
    """Adam plus a running average of the weights, which is what ships.

    Several copies of the network share one long weight vector, and each has its own gradient vector. An
    update is then a few operations on one vector rather than a few hundred small ones.
    """

    def __init__(self, copies, betas=(0.9, 0.99), keep=0.999):
        self.betas, self.keep, self.t = betas, keep, 0
        self.w = torch.cat([p.detach().reshape(-1) for p in copies[0].parameters()])
        self.grads = [torch.zeros_like(self.w) for _ in copies]
        for model, grad in zip(copies, self.grads):
            at = 0
            for p in model.parameters():
                view = slice(at, at + p.numel())
                p.data, p.grad = self.w[view].view_as(p), grad[view].view_as(p)
                at += p.numel()
        self.m, self.v, self.average = torch.zeros_like(self.w), torch.zeros_like(self.w), self.w.clone()

    @torch.no_grad()
    def step(self, rate, clip=0.5):
        self.t += 1
        b1, b2 = self.betas
        g = torch.stack(self.grads).mean(0)
        g.mul_(min(1.0, clip / (g.norm().item() + 1e-9)))
        self.m.lerp_(g, 1 - b1)
        self.v.mul_(b2).addcmul_(g, g, value=1 - b2)
        size = (self.v / (1 - b2 ** self.t)).sqrt_().add_(1e-8)
        self.w.addcdiv_(self.m, size, value=-rate / (1 - b1 ** self.t))
        self.average.lerp_(self.w, 1 - min(self.keep, self.t / (self.t + 20)))
        for g in self.grads:
            g.zero_()

    def averaged_state(self, model):
        state, at = {}, 0
        for name, p in model.named_parameters():
            state[name] = self.average[at:at + p.numel()].view_as(p).clone()
            at += p.numel()
        return state


def edges(x):
    return x[..., 1:, :] - x[..., :-1, :], x[..., :, 1:] - x[..., :, :-1]


def size(error, soft=0.02):
    """Absolute error, except that errors too faint to see hardly count. Most of a page is bare paper, and
    with a plain absolute error its invisible flaws would pull as hard as a missing stroke."""
    return ((error * error + soft * soft).sqrt() - soft).mean()


def loss_fn(out, aux, sharp):
    """Error on pixels and on edges. Unlike a squared error it prefers one crisp guess to a grey average."""
    pixel = size(out - sharp)
    edge = sum(size(a - b) for a, b in zip(edges(out), edges(sharp)))
    deblur = size(aux - F.avg_pool2d(sharp, SCALE))
    return pixel + 0.5 * edge + 0.2 * deblur, (out - sharp).detach().abs().mean()


def train(args):
    """Four threads, each with its own copy of the network and a quarter of the batch.

    The usual way is to split every small operation over the cores, but then all of them wait for the slowest
    core a few hundred times per step. Here they wait once. On a laptop that is busy with other things this
    is up to twice as fast.
    """
    torch.manual_seed(args.seed)
    work = Path(args.work)
    data.prepare_fonts(work / "fonts", Path(args.anybody) if args.anybody else None)

    copies = [RestoreNet(args.fine, args.half, args.core, args.blocks) for _ in range(args.threads)]
    if args.resume:
        copies[0].load_state_dict(torch.load(args.resume, weights_only=False)["weights"])
    weights = Weights(copies)
    params, macs = count(copies[0])
    print(f"{params} parameters, {macs / 1e6:.0f} M multiply-adds per chart, x{SCALE}", flush=True)

    pool = data.PagePool(args.slots)
    renderer = subprocess.Popen([sys.executable, "-B", str(HERE / "data.py"), pool.shm.name, str(args.slots),
                                 str(args.seed + 100), str(args.reuse), str(work / "fonts"), args.anybody or ""])
    batches = [Batches(pool, args.batch // args.threads, args.seed + i) for i in range(args.threads)]

    def one_core():
        torch.set_num_threads(1)
        torch.set_flush_denormal(True)

    def work_on(i):
        small, sharp = batches[i].next()
        out, aux = copies[i](small, with_aux=True)
        loss, pixel = loss_fn(out, aux, sharp)
        loss.backward()
        return pixel.item()

    def save():
        torch.save({"weights": weights.averaged_state(copies[0]), "config": copies[0].config,
                    "step": step, "scale": SCALE}, work / f"{args.name}.pt")

    one_core()
    try:
        while pool.get(1) < args.slots:
            if renderer.poll() is not None:
                raise RuntimeError("the page renderer stopped")
            time.sleep(0.2)
        with ThreadPoolExecutor(args.threads, initializer=one_core) as team:
            start, step, seen, saved = time.time(), 0, None, 0
            while True:
                passed = time.time() - start
                done = passed / (args.minutes * 60)      # the schedule follows the clock, not the step count
                if done >= 1:
                    break
                rate = args.lr * min(1, done / 0.03 + 0.05) * (0.01 + 0.99 * 0.5 * (1 + math.cos(math.pi * done)))
                error = sum(team.map(work_on, range(args.threads))) / args.threads
                weights.step(rate)
                pool.put(0, pool.get(0) + args.batch)
                step += 1
                seen = error if seen is None else 0.995 * seen + 0.005 * error
                if step % 250 == 0:
                    print(f"step {step:6d}  {passed:6.0f} s  lr {rate:.2e}  L1 {seen:.4f}  pages {pool.get(1)}", flush=True)
                if passed > (saved + 1) * args.save_every:
                    saved += 1
                    save()
        save()
        print(f"finished: {step} steps in {(time.time() - start) / 60:.1f} min", flush=True)
    finally:
        for b in batches:
            b.pool = None
        pool.close()
        renderer.wait(20)


def load(path):
    state = torch.load(path, weights_only=False)
    model = RestoreNet(**state["config"])
    model.load_state_dict(state["weights"])
    return model.eval()


# ================================================================ held-out evaluation

def run(model, small):
    with torch.no_grad():
        return model(torch.from_numpy(small)[None, None]).clamp(0, 1)[0, 0].numpy()


def bicubic(small):
    with torch.no_grad():
        return upscale(torch.from_numpy(small)[None, None]).clamp(0, 1)[0, 0].numpy()


def psnr(a, b):
    return -10 * math.log10(float(np.mean((a.astype(np.float64) - b) ** 2)))


def ssim(a, b):
    from skimage.metrics import structural_similarity
    return structural_similarity(a, b, data_range=1, gaussian_weights=True, sigma=1.5, use_sample_covariance=False)


def evaluate(model, fonts, blurs=(0.3, 0.6, 1.0), noise=0.01, seed=90210):
    """Eye charts in typefaces that training never saw, with random letters. Returns averages per blur level."""
    rng = np.random.default_rng(seed)
    charts = [1 - data.eye_chart(rng, f)[0].astype(np.float32) / 255 for f in fonts]
    table = {}
    for blur in blurs:
        rows = []
        for i, sharp in enumerate(charts):
            small = data.degrade(sharp, blur, 0, 0, noise, 1000 + i)
            before, after = bicubic(small), run(model, small)
            rows.append([psnr(before, sharp), psnr(after, sharp), ssim(before, sharp), ssim(after, sharp)])
        table[str(blur)] = dict(zip(("psnr_bicubic", "psnr_network", "ssim_bicubic", "ssim_network"),
                                    np.mean(rows, 0).round(4).tolist()))
    return table


def contact_sheet(model, fonts, path, blurs=(0.6, 1.0), noise=0.01, seed=4242):
    """Four columns: sharp, degraded as raw pixels, bicubic, network."""
    from PIL import Image
    rng, rows = np.random.default_rng(seed), []
    for i, (font, blur) in enumerate((f, b) for f in fonts for b in blurs):
        if i % len(blurs) == 0:
            sharp = 1 - data.eye_chart(rng, font)[0].astype(np.float32) / 255
        small = data.degrade(sharp, blur, 0, 0, noise, 7 + i)
        rows.append(np.hstack([sharp, small.repeat(SCALE, 0).repeat(SCALE, 1), bicubic(small), run(model, small)]))
    Image.fromarray((np.vstack(rows) * 255).round().astype(np.uint8)).save(path)


def evaluate_command(args):
    torch.set_num_threads(args.threads)
    work = Path(args.work)
    fonts = data.prepare_fonts(work / "fonts", Path(args.anybody) if args.anybody else None)
    model = load(work / f"{args.name}.pt")
    for label, group in (("held-out typefaces", fonts["held"]), ("site typefaces, unseen strings", site_fonts(fonts))):
        print(label)
        for blur, r in evaluate(model, group).items():
            print(f"  blur {blur}:  PSNR {r['psnr_bicubic']:.2f} -> {r['psnr_network']:.2f} dB   "
                  f"SSIM {r['ssim_bicubic']:.3f} -> {r['ssim_network']:.3f}")
    held = [f for f in fonts["held"] if Path(f).stem in ("verdana", "georgiab", "consola")]
    contact_sheet(model, [site_fonts(fonts)[1]] + held, work / "sheet.png")


# ================================================================ export

def quantise(model):
    """Weights to int8 with one scale per output channel. Returns the layers to store, and the model that the
    browser will really run: the same network with its weights rounded."""
    layers, state = [], {k: v.clone() for k, v in model.state_dict().items()}
    for name, m in model.named_modules():
        if not isinstance(m, nn.Conv2d) or name == "aux":
            continue
        w = m.weight.detach()
        scale = (w.abs().amax((1, 2, 3)) / 127).clamp_min(1e-12)
        q = (w / scale.view(-1, 1, 1, 1)).round().to(torch.int8)
        state[f"{name}.weight"] = q * scale.view(-1, 1, 1, 1)
        layers.append((name, q.contiguous().numpy(), scale.numpy(), m.bias.detach().numpy()))
    rounded = RestoreNet(**model.config)
    rounded.load_state_dict(state)
    return layers, rounded.eval()


def write_weights(layers, model, metrics, folder):
    """restore.bin holds all int8 weights, then all float32 biases. restore.json says what is where."""
    folder.mkdir(parents=True, exist_ok=True)
    size = sum(q.size for _, q, _, _ in layers)
    weights, biases, info = b"", b"", []
    bias_start = size + (-size) % 4
    for name, q, scale, bias in layers:
        info.append({"name": name, "shape": list(q.shape), "weights": len(weights), "biases": bias_start + len(biases),
                     "scales": [float(f"{v:.9g}") for v in scale]})
        weights += q.tobytes()
        biases += bias.astype("<f4").tobytes()
    blob = weights.ljust(bias_start, b"\0") + biases
    (folder / "restore.bin").write_bytes(blob)
    params, macs = count(model)
    manifest = {"version": 1, "scale": SCALE, "sharp": [data.CHART_W, data.CHART_H],
                "small": [data.CHART_W // SCALE, data.CHART_H // SCALE], "config": model.config,
                "params": params, "macs": macs, "bytes": len(blob), "metrics": metrics, "layers": info}
    (folder / "restore.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n")
    return len(blob)


def write_fixtures(model, fonts, folder):
    """Two small charts with the degraded image and the output PyTorch gives for them."""
    folder.mkdir(parents=True, exist_ok=True)
    rng, cases = np.random.default_rng(3), []
    regular, bold = fonts["atkinson"][2], fonts["anybody"][13]
    for name, font, w, h, caps, damage in (
            ("still", regular, 192, 144, (36, 24, 17, 13), dict(blur=0.7, motion=0, angle=0, noise=0.01, seed=11)),
            ("shaken", bold, 96, 96, (30, 20, 14), dict(blur=0.35, motion=5.5, angle=30, noise=0.02, seed=12))):
        ink, _, _ = data.eye_chart(rng, font, data.CHARSET, w=w, h=h, caps=caps)
        sharp = 255 - ink
        small = data.degrade(sharp.astype(np.float32) / 255, **damage)
        sharp.tofile(folder / f"{name}.sharp.u8")
        small.astype("<f4").tofile(folder / f"{name}.small.f32")
        run(model, small).astype("<f4").tofile(folder / f"{name}.restored.f32")
        cases.append({"name": name, "w": w, "h": h, "damage": damage})
    (folder / "cases.json").write_text(json.dumps(cases, indent=2) + "\n")


def export_command(args):
    torch.set_num_threads(args.threads)
    work = Path(args.work)
    fonts = data.prepare_fonts(work / "fonts", Path(args.anybody) if args.anybody else None)
    model = load(work / f"{args.name}.pt")
    layers, rounded = quantise(model)
    before, after = evaluate(model, fonts["held"]), evaluate(rounded, fonts["held"])
    loss = max(before[b]["psnr_network"] - after[b]["psnr_network"] for b in before)
    metrics = {"test": "eye charts in 8 typefaces not used in training, random letters, noise 0.01", "blur": after,
               "int8_loss_db": round(loss, 4)}
    size = write_weights(layers, rounded, metrics, ROOT / "public/models")
    write_fixtures(rounded, fonts, ROOT / "tests/fixtures/restore")
    print(f"restore.bin: {size} bytes. Rounding to int8 costs at most {loss:.3f} dB.")
    print(json.dumps(metrics, indent=2))


def site_fonts(fonts):
    names = ("atkinson-400", "atkinson-700", "anybody-100-700", "anybody-125-400")
    return [f for f in fonts["atkinson"] + fonts["anybody"] if Path(f).stem in names]


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=["train", "eval", "export"])
    p.add_argument("--work", required=True, help="folder for fonts, checkpoints and logs")
    p.add_argument("--anybody", help="path of anybody-latin-standard-normal.woff2")
    p.add_argument("--name", default="restore")
    p.add_argument("--resume")
    p.add_argument("--minutes", type=float, default=30)
    p.add_argument("--lr", type=float, default=2e-3)
    p.add_argument("--batch", type=int, default=8)
    p.add_argument("--threads", type=int, default=4)
    p.add_argument("--slots", type=int, default=768)
    p.add_argument("--reuse", type=float, default=2)
    p.add_argument("--fine", type=int, default=14)
    p.add_argument("--half", type=int, default=32)
    p.add_argument("--core", type=int, default=56)
    p.add_argument("--blocks", type=int, default=3)
    p.add_argument("--save-every", type=float, default=60)
    p.add_argument("--seed", type=int, default=1)
    args = p.parse_args()
    {"train": train, "eval": evaluate_command, "export": export_command}[args.command](args)
