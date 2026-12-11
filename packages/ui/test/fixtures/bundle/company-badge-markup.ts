/** Renders the company badge in the browser, for the hydration test of `company-badge-domain.test.tsx`. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CompanyBadge } from "../../../src/atoms/company-badge.tsx";

const companyBadgeMarkup = (url: string): string =>
  renderToStaticMarkup(createElement(CompanyBadge, { url, name: "Site" }));

Reflect.set(globalThis, "companyBadgeMarkup", companyBadgeMarkup);
