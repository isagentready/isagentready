import type { ReactElement } from "react";
import { CompanyBadge } from "../../src/atoms/company-badge.tsx";
import { group } from "../support.tsx";

export default {
  title: "Atoms/Company Badge",
  component: CompanyBadge,
  parameters: {
    docs: {
      description: {
        component: "Company favicon badge with Google S2, DuckDuckGo, and direct fallback chain.",
      },
    },
  },
};

export const Sizes = group(0, (): ReactElement => (
  <>
    <CompanyBadge id="company-badge-sizes-xs" name="GitHub" size="xs" url="https://github.com" />
    <CompanyBadge id="company-badge-sizes-sm" name="GitHub" size="sm" url="https://github.com" />
    <CompanyBadge id="company-badge-sizes-md" name="GitHub" size="md" url="https://github.com" />
    <CompanyBadge id="company-badge-sizes-lg" name="GitHub" size="lg" url="https://github.com" />
  </>
));

export const Brands = group(1, (): ReactElement => (
  <>
    <CompanyBadge id="company-badge-brands-google" name="Google" url="https://google.com" />
    <CompanyBadge
      id="company-badge-brands-anthropic"
      name="Anthropic"
      url="https://anthropic.com"
    />
    <CompanyBadge id="company-badge-brands-vercel" name="Vercel" url="https://vercel.com" />
    <CompanyBadge id="company-badge-brands-linear" name="Linear" url="https://linear.app" />
    <CompanyBadge id="company-badge-brands-stripe" name="Stripe" url="https://stripe.com" />
    <CompanyBadge id="company-badge-brands-fly" name="Fly.io" url="https://fly.io" />
  </>
));

export const Fallback = group(2, (): ReactElement => (
  <>
    <CompanyBadge id="company-badge-fallback-no-url-xs" name="Acme Corp" size="xs" />
    <CompanyBadge id="company-badge-fallback-no-url-sm" name="Bolt" size="sm" />
    <CompanyBadge id="company-badge-fallback-no-url-md" name="CloudCo" size="md" />
    <CompanyBadge id="company-badge-fallback-no-url-lg" name="DataFlow" size="lg" />
  </>
));

export const BareDomains = group(3, (): ReactElement => (
  <>
    <CompanyBadge id="company-badge-bare-domains-bare" name="Wikipedia" url="wikipedia.org" />
    <CompanyBadge id="company-badge-bare-domains-www" name="Reddit" url="www.reddit.com" />
  </>
));
