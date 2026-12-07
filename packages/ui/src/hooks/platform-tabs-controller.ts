/** The selection rules of the platform tabs. */

export type PlatformTabsController = {
  /** The requested platform when it exists, else the current one, else the first one. */
  readonly resolve: (
    requested: string | null,
    current: string | null,
    platforms: ReadonlyArray<string>,
  ) => string | null;
  readonly select: (platform: string) => void;
};

export const createPlatformTabsController = ({
  activate,
  persist,
}: {
  readonly activate: (platform: string) => void;
  readonly persist: (platform: string) => void;
}): PlatformTabsController => ({
  resolve: (requested, current, platforms) =>
    [requested, current].find((platform) => platform !== null && platforms.includes(platform)) ??
    platforms[0] ??
    null,
  select: (platform) => {
    activate(platform);
    persist(platform);
  },
});
