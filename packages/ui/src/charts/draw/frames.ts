/** A frame loop per element, so a new render can stop the animation of the previous one. */
const frames = new WeakMap<HTMLElement, number>();

export const setFrame = (element: HTMLElement, frame: number | null): void => {
  if (frame === null) {
    frames.delete(element);
  } else {
    frames.set(element, frame);
  }
};

export const stopFrame = (element: HTMLElement): void => {
  const frame = frames.get(element);
  if (frame !== undefined) {
    cancelAnimationFrame(frame);
    frames.delete(element);
  }
};
