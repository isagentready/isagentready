import { useEffect } from "react";

/** Opens the element and each `details` element around it. */
export const openAround = (element: HTMLElement | null): void => {
  let current = element;
  while (current !== null) {
    if (current instanceof HTMLDetailsElement) {
      current.open = true;
    }
    current = current.parentElement;
  }
};

/** Opens the `details` element that the URL fragment names, on the first load and on a change. */
export const useFragmentDetails = (): void => {
  useEffect(() => {
    const open = (): void => {
      const id = window.location.hash.slice(1);
      openAround(id === "" ? null : document.getElementById(id));
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
};
