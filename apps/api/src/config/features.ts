/** The switches of the public surface. Each one is off by default. */
export interface ServerFeatures {
  /** `MCP_APP_ENABLED`: the MCP endpoint and the discovery documents list the app view. */
  readonly mcpApp: boolean;
  /** `PAGE_SCANS_ENABLED`: the page scan endpoints and the page scan tools exist, and the public documents list them. */
  readonly pageScans: boolean;
}

export const noFeatures: ServerFeatures = { mcpApp: false, pageScans: false };
