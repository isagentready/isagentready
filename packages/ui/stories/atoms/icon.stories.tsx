import type { ReactElement } from "react";
import { Icon } from "../../src/core/icon.tsx";
import { group } from "../support.tsx";

export default {
  title: "Atoms/Icon",
  component: Icon,
  parameters: {
    docs: {
      description: {
        component:
          "Phosphor Icons with 6 weights: regular (default), thin, light, bold, fill, duotone.",
      },
    },
  },
};

export const Default = group(0, (): ReactElement => (
  <>
    <Icon id="icon-single-default" name="ph-house" />
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <Icon id="icon-sizes-small" className="size-4" name="ph-house" />
    <Icon id="icon-sizes-medium" className="size-6" name="ph-house" />
    <Icon id="icon-sizes-large" className="size-8" name="ph-house" />
  </>
));

export const Weights = group(2, (): ReactElement => (
  <>
    <Icon id="icon-weights-regular" className="size-6" name="ph-heart" />
    <Icon id="icon-weights-thin" className="size-6" name="ph-heart-thin" />
    <Icon id="icon-weights-light" className="size-6" name="ph-heart-light" />
    <Icon id="icon-weights-bold" className="size-6" name="ph-heart-bold" />
    <Icon id="icon-weights-fill" className="size-6" name="ph-heart-fill" />
    <Icon id="icon-weights-duotone" className="size-6" name="ph-heart-duotone" />
  </>
));

export const StatusIcons = group(3, (): ReactElement => (
  <>
    <Icon
      id="icon-status-icons-success"
      className="size-6 text-success"
      name="ph-check-circle-fill"
    />
    <Icon id="icon-status-icons-warning" className="size-6 text-warning" name="ph-warning-fill" />
    <Icon id="icon-status-icons-error" className="size-6 text-error" name="ph-x-circle-fill" />
    <Icon id="icon-status-icons-info" className="size-6 text-info" name="ph-info-fill" />
  </>
));
