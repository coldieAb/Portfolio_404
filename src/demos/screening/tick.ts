// The sync animation: a small Lottie file, recoloured to match the theme.
import sync from './sync.json';

export async function playTick(host: HTMLElement, calm: boolean): Promise<void> {
  const { default: lottie } = await import('lottie-web/build/player/lottie_light');
  const rgb = (name: string) => {
    const probe = document.createElement('i');
    probe.style.color = `var(${name})`;
    host.append(probe);
    const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number);
    probe.remove();
    return [r / 255, g / 255, b / 255, 1];
  };
  const data = JSON.parse(JSON.stringify(sync).replaceAll('"@ring"', JSON.stringify(rgb('--teal'))).replaceAll('"@face"', JSON.stringify(rgb('--sheet'))));
  host.replaceChildren();
  const anim = lottie.loadAnimation({ container: host, renderer: 'svg', loop: false, autoplay: false, animationData: data });
  if (calm) {
    anim.goToAndStop(anim.totalFrames - 1, true);
    return;
  }
  await new Promise<void>((done) => {
    anim.addEventListener('complete', () => done());
    setTimeout(done, 2400);
    anim.play();
  });
}
