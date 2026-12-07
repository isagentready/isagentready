import type { ReactElement } from "react";
import { Skeleton } from "../../src/atoms/skeleton.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Atoms/Skeleton",
  component: Skeleton,
  parameters: {
    docs: {
      description: {
        component:
          "Shimmer placeholder elements for loading states. Mimics content shape with pulse animation while data loads.",
      },
    },
  },
};

export const SingleLine = group(0, (): ReactElement => (
  <>
    <Template className="w-full max-w-md">
      <Skeleton id="skeleton-single-single-line" type="line" />
    </Template>
  </>
));

export const MultipleLines = group(1, (): ReactElement => (
  <>
    <Template className="w-full max-w-md">
      <Skeleton id="skeleton-single-multiple-lines" lines={3} type="line" />
    </Template>
  </>
));

export const Circle = group(2, (): ReactElement => (
  <>
    <Template className="w-full max-w-md">
      <Skeleton id="skeleton-single-circle" type="circle" />
    </Template>
  </>
));

export const CircleLarge = group(3, (): ReactElement => (
  <>
    <Template className="w-full max-w-md">
      <Skeleton id="skeleton-single-circle-large" type="circle" width="size-16" />
    </Template>
  </>
));

export const Card = group(4, (): ReactElement => (
  <>
    <Template className="w-full max-w-md">
      <Skeleton id="skeleton-single-card" type="card" />
    </Template>
  </>
));

export const Score = group(5, (): ReactElement => (
  <>
    <Template className="w-full max-w-md">
      <Skeleton id="skeleton-single-score" type="score" />
    </Template>
  </>
));

export const Chart = group(6, (): ReactElement => (
  <>
    <Template className="w-full max-w-md">
      <Skeleton id="skeleton-single-chart" type="chart" />
    </Template>
  </>
));

export const Image = group(7, (): ReactElement => (
  <>
    <Template className="w-full max-w-md">
      <Skeleton id="skeleton-single-image" type="image" />
    </Template>
  </>
));

export const ImageLarge = group(8, (): ReactElement => (
  <>
    <Template className="w-full max-w-md">
      <Skeleton id="skeleton-single-image-large" type="image" width="size-16" />
    </Template>
  </>
));
