// The user's own colour, metal and roughness on a part that has textures: the picture is dyed, so wear, dirt and labels stay.
// Used by the page while a slider moves and by the studio for pictures and exports, so both look the same.
const LIN = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }), SRGB = Uint8Array.from({ length: 4097 }, (_, i) => { const v = i / 4096; return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255); });
const light = (r, g, b) => r * 0.2126 + g * 0.7152 + b * 0.0722, clamp = v => v < 0 ? 0 : v > 1 ? 1 : v;
/** `from` is the mean of the part ({mean:[r,g,b], metal, rough}), `to` what the user chose: {color} for the colour picture, {metallic, roughness} for the other. */
export function tint(image, from, to, most = 4096) {
  const k = Math.min(1, most / Math.max(image.width, image.height)), w = Math.max(1, Math.round(image.width * k)), h = Math.max(1, Math.round(image.height * k)), out = new OffscreenCanvas(w, h), c = out.getContext('2d', { willReadFrequently: true }); c.drawImage(image, 0, 0, w, h); const px = c.getImageData(0, 0, w, h), d = px.data;
  if (to.color) {
    const [mr, mg, mb] = from.mean, lm = Math.max(1e-4, light(mr, mg, mb)), top = Math.max(mr, mg, mb, 1e-4), [R, G, B] = to.color;
    for (let i = 0; i < d.length; i += 4) {
      const r = LIN[d[i]], g = LIN[d[i + 1]], b = LIN[d[i + 2]], l = light(r, g, b), s = lm / Math.max(l, 1e-4), far = l < lm * 0.12 ? 0 : Math.hypot(r * s - mr, g * s - mg, b * s - mb) / top, keep = clamp((far - 0.35) / 0.4), q = Math.min(3, l / lm) * (1 - keep);
      d[i] = SRGB[clamp(R * q + r * keep) * 4096 | 0]; d[i + 1] = SRGB[clamp(G * q + g * keep) * 4096 | 0]; d[i + 2] = SRGB[clamp(B * q + b * keep) * 4096 | 0];
    }
  } else { const a = to.roughness == null ? 0 : (to.roughness - from.rough) * 255, b = to.metallic == null ? 0 : (to.metallic - from.metal) * 255; for (let i = 0; i < d.length; i += 4) { d[i + 1] += a; d[i + 2] += b; } }
  c.putImageData(px, 0, 0); return out;
}
