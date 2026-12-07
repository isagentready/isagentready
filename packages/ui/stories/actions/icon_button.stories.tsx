import type { ReactElement } from "react";
import { IconButton } from "../../src/atoms/icon-button.tsx";
import { group } from "../support.tsx";

export default {
  title: "Actions/Icon Button",
  component: IconButton,
  parameters: {
    docs: {
      description: {
        component: "Circular icon-only button for compact actions. 6 color variants, 3 sizes.",
      },
    },
  },
};

export const Variants = group(0, (): ReactElement => (
  <>
    <IconButton id="icon-button-variants-default" icon="ph-magnifying-glass" label="Search" />
    <IconButton
      id="icon-button-variants-primary"
      icon="ph-magnifying-glass"
      label="Search"
      variant="primary"
    />
    <IconButton
      id="icon-button-variants-ghost"
      icon="ph-magnifying-glass"
      label="Search"
      variant="ghost"
    />
    <IconButton id="icon-button-variants-coral" icon="ph-plus-bold" label="Add" variant="coral" />
    <IconButton
      id="icon-button-variants-white"
      icon="ph-magnifying-glass"
      label="Search"
      variant="white"
    />
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <IconButton id="icon-button-sizes-small" icon="ph-magnifying-glass" label="Search" size="sm" />
    <IconButton id="icon-button-sizes-medium" icon="ph-magnifying-glass" label="Search" size="md" />
    <IconButton id="icon-button-sizes-large" icon="ph-magnifying-glass" label="Search" size="lg" />
  </>
));

export const CommonActions = group(2, (): ReactElement => (
  <>
    <IconButton id="icon-button-common-actions-search" icon="ph-magnifying-glass" label="Search" />
    <IconButton
      id="icon-button-common-actions-refresh"
      icon="ph-arrows-clockwise"
      label="Refresh"
    />
    <IconButton id="icon-button-common-actions-close" icon="ph-x" label="Close" />
    <IconButton id="icon-button-common-actions-settings" icon="ph-gear" label="Settings" />
    <IconButton id="icon-button-common-actions-filter" icon="ph-funnel" label="Filter" />
    <IconButton
      id="icon-button-common-actions-sliders"
      icon="ph-sliders-horizontal"
      label="Adjust"
    />
    <IconButton id="icon-button-common-actions-back" icon="ph-arrow-left" label="Go back" />
    <IconButton id="icon-button-common-actions-forward" icon="ph-arrow-right" label="Go forward" />
    <IconButton
      id="icon-button-common-actions-external"
      icon="ph-arrow-up-right"
      label="Open external"
    />
    <IconButton id="icon-button-common-actions-more" icon="ph-dots-three" label="More options" />
  </>
));

export const Navigation = group(3, (): ReactElement => (
  <>
    <IconButton
      id="icon-button-navigation-chart"
      icon="ph-chart-bar"
      label="Analytics"
      size="sm"
      variant="ghost"
    />
    <IconButton
      id="icon-button-navigation-pencil"
      icon="ph-pencil-simple"
      label="Edit"
      size="sm"
      variant="ghost"
    />
    <IconButton
      id="icon-button-navigation-chat"
      icon="ph-chat-circle"
      label="Chat"
      size="sm"
      variant="ghost"
    />
    <IconButton
      id="icon-button-navigation-user"
      icon="ph-user"
      label="Profile"
      size="sm"
      variant="ghost"
    />
    <IconButton
      id="icon-button-navigation-bell"
      icon="ph-bell"
      label="Notifications"
      size="sm"
      variant="ghost"
    />
  </>
));

export const Fab = group(4, (): ReactElement => (
  <>
    <IconButton
      id="icon-button-fab-fab-coral"
      icon="ph-plus-bold"
      label="Add new"
      size="lg"
      variant="coral"
    />
    <IconButton
      id="icon-button-fab-fab-primary"
      icon="ph-magnifying-glass-bold"
      label="Quick scan"
      size="lg"
      variant="primary"
    />
    <IconButton
      id="icon-button-fab-fab-default"
      icon="ph-gear-bold"
      label="Settings"
      size="lg"
      variant="default"
    />
  </>
));

export const IconWeights = group(5, (): ReactElement => (
  <>
    <IconButton id="icon-button-icon-weights-regular" icon="ph-heart" label="Favorite" />
    <IconButton id="icon-button-icon-weights-bold" icon="ph-heart-bold" label="Favorite" />
    <IconButton
      id="icon-button-icon-weights-fill"
      icon="ph-heart-fill"
      label="Favorite"
      variant="coral"
    />
    <IconButton id="icon-button-icon-weights-duotone" icon="ph-heart-duotone" label="Favorite" />
    <IconButton id="icon-button-icon-weights-light" icon="ph-heart-light" label="Favorite" />
    <IconButton id="icon-button-icon-weights-thin" icon="ph-heart-thin" label="Favorite" />
  </>
));

export const AsLink = group(6, (): ReactElement => (
  <>
    <IconButton
      id="icon-button-single-as-link"
      icon="ph-arrow-up-right"
      label="Open page"
      href="/"
      variant="default"
    />
  </>
));
