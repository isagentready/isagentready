import type { ReactElement } from "react";
import { Pagination } from "../../src/atoms/pagination.tsx";
import { group } from "../support.tsx";

export default {
  title: "Atoms/Pagination",
  component: Pagination,
  parameters: {
    docs: {
      description: {
        component:
          "Compact pagination with previous/next buttons and page numbers. Features ellipsis for large ranges and disabled boundary states.",
      },
    },
  },
};

export const FewPages = group(0, (): ReactElement => (
  <>
    <Pagination id="pagination-single-few-pages" baseUrl="/rankings" page={1} totalPages={3} />
  </>
));

export const MiddlePage = group(1, (): ReactElement => (
  <>
    <Pagination id="pagination-single-middle-page" baseUrl="/rankings" page={3} totalPages={5} />
  </>
));

export const ManyPages = group(2, (): ReactElement => (
  <>
    <Pagination id="pagination-single-many-pages" baseUrl="/rankings" page={7} totalPages={20} />
  </>
));

export const FirstPage = group(3, (): ReactElement => (
  <>
    <Pagination id="pagination-single-first-page" baseUrl="/rankings" page={1} totalPages={12} />
  </>
));

export const LastPage = group(4, (): ReactElement => (
  <>
    <Pagination id="pagination-single-last-page" baseUrl="/rankings" page={12} totalPages={12} />
  </>
));

export const SinglePage = group(5, (): ReactElement => (
  <>
    <Pagination id="pagination-single-single-page" baseUrl="/rankings" page={1} totalPages={1} />
  </>
));

export const EventBased = group(6, (): ReactElement => (
  <>
    <Pagination
      id="pagination-single-event-based"
      onChange={() => undefined}
      page={3}
      totalPages={10}
    />
  </>
));
