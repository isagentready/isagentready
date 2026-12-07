import type { ReactElement } from "react";
import { Badge } from "../../src/atoms/badge.tsx";
import { group } from "../support.tsx";

export default {
  title: "Atoms/Badge",
  component: Badge,
  parameters: {
    docs: {
      description: {
        component: "Pill-shaped label with tinted backgrounds, subtle ring, and optional icon.",
      },
    },
  },
};

export const ScoreColor = group(0, (): ReactElement => (
  <>
    <Badge id="badge-score-color-green" variant="green" icon="ph-check-bold">
      READY
    </Badge>
    <Badge id="badge-score-color-orange" variant="orange" icon="ph-warning-bold">
      PARTIAL
    </Badge>
    <Badge id="badge-score-color-red" variant="red" icon="ph-x-bold">
      NOT READY
    </Badge>
  </>
));

export const Accents = group(1, (): ReactElement => (
  <>
    <Badge id="badge-accents-default" variant="default">
      DEFAULT
    </Badge>
    <Badge id="badge-accents-teal" variant="teal" icon="ph-globe-bold">
      DISCOVERY
    </Badge>
    <Badge id="badge-accents-coral" variant="coral" icon="ph-shield-bold">
      SECURITY
    </Badge>
    <Badge id="badge-accents-cyan" variant="cyan" icon="ph-plugs-connected-bold">
      PROTOCOLS
    </Badge>
    <Badge id="badge-accents-gold" variant="gold" icon="ph-code-bold">
      STRUCTURED
    </Badge>
    <Badge id="badge-accents-outline" variant="outline">
      OUTLINE
    </Badge>
  </>
));

export const WithoutIcon = group(2, (): ReactElement => (
  <>
    <Badge id="badge-without-icon-green-no-icon" variant="green">
      PASS
    </Badge>
    <Badge id="badge-without-icon-orange-no-icon" variant="orange">
      WARN
    </Badge>
    <Badge id="badge-without-icon-red-no-icon" variant="red">
      FAIL
    </Badge>
  </>
));
