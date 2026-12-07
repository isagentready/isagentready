import "react";

declare module "react" {
  /** The CSS custom properties that the components set inline. */
  interface CSSProperties {
    "--menu-index"?: number;
    "--glow"?: string;
  }
}
