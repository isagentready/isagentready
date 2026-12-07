/** The pixel comparison of two screenshots, for the comparison scripts. */
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

/**
 * The share of different pixels of two screenshots (pixelmatch, threshold
 * 0.1) over the area that both cover, and the diff image.
 */
export const pixelDifference = (
  left: PNG,
  right: PNG,
): { readonly ratio: number; readonly diff: PNG } => {
  const width = Math.min(left.width, right.width);
  const height = Math.min(left.height, right.height);
  const crop = (image: PNG): Buffer => {
    const out = new PNG({ width, height });
    PNG.bitblt(image, out, 0, 0, width, height, 0, 0);
    return out.data;
  };
  const diff = new PNG({ width, height });
  const pixels = pixelmatch(crop(left), crop(right), diff.data, width, height, { threshold: 0.1 });
  return { ratio: pixels / (width * height), diff };
};
