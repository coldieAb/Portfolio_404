// Counting out a few hundred thousand points takes a moment, so it happens off the main thread.
import { mountain, phone, picture, scales, signs, type Grey } from './shapes';

self.onmessage = (e: MessageEvent<{ count: number; grey: Grey }>) => {
  const { count, grey } = e.data;
  const big = { phone: phone(count), scales: scales(count), mountain: mountain(count), picture: picture(count, grey) };
  const all = [big.phone, big.scales, big.mountain, big.picture, signs(count, big)];
  self.postMessage(all, { transfer: all.map((a) => a.buffer as ArrayBuffer) });
};
