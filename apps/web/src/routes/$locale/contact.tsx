import { m } from "@isagentready/i18n";
import { PageHeader } from "@isagentready/ui/core/header";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { author, contactCopy, contactMeta } from "../../pages/page-copy.ts";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { breadcrumbList, pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl, siteBaseUrl } from "../../shell/site.ts";

/** The contact page view with direct channels and topical guidance. */
export const ContactView = ({ context }: { readonly context: PageContext }): ReactElement => {
  const { locale } = context;
  const copy = contactCopy(locale);
  const email = context.shell.contactEmail;
  return (
    <>
      <div className="paper-hero-wash">
        <div className="content-product px-4 sm:px-6 pb-12 sm:pb-16">
          <PageHeader lead={copy.intro}>{copy.heading}</PageHeader>
        </div>
      </div>
      <section className="content-product border-t border-border px-4 sm:px-6 py-16 sm:py-20">
        <div className="grid gap-5 lg:grid-cols-[1.15fr_1fr] lg:items-start">
          <div className="rounded-[20px] border border-border bg-base-200 p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <span className="flex items-center justify-center size-10 rounded-[12px] bg-primary/10 text-primary shrink-0">
                <span className="ph-chat-circle-dots-duotone size-5" aria-hidden="true" />
              </span>
              <h2 className="text-editorial-heading text-xl">{copy.channels_heading}</h2>
            </div>
            <ul className="mt-6 divide-y divide-border">
              {email !== null && (
                <li className="pb-4 first:pt-0">
                  <h3 className="font-body text-sm font-semibold">{copy.email_label}</h3>
                  <p className="mt-1">
                    <TextLink
                      href={`mailto:${email}`}
                      variant="primary"
                      icon="ph-envelope-simple-bold"
                      className="break-all"
                    >
                      {email}
                    </TextLink>
                  </p>
                </li>
              )}
              <li className="py-4 first:pt-0">
                <h3 className="font-body text-sm font-semibold">{copy.linkedin_label}</h3>
                <p className="mt-1 font-body text-sm text-muted leading-[165%]">
                  {copy.linkedin_body}
                </p>
                <p className="mt-2">
                  <TextLink
                    href={author.linkedin}
                    variant="primary"
                    size="sm"
                    icon="ph-linkedin-logo-bold"
                    rel="me"
                  >
                    linkedin.com/in/bartwaardenburg
                  </TextLink>
                </p>
              </li>
              <li className="py-4">
                <h3 className="font-body text-sm font-semibold">{copy.github_label}</h3>
                <p className="mt-1 font-body text-sm text-muted leading-[165%]">
                  {copy.github_body}
                </p>
                <p className="mt-2">
                  <TextLink
                    href={author.github}
                    variant="primary"
                    size="sm"
                    icon="ph-github-logo-bold"
                    rel="me"
                  >
                    github.com/BartWaardenburg
                  </TextLink>
                </p>
              </li>
              <li className="pt-4">
                <h3 className="font-body text-sm font-semibold">{copy.site_label}</h3>
                <p className="mt-1 font-body text-sm text-muted leading-[165%]">{copy.site_body}</p>
                <p className="mt-2">
                  <TextLink
                    href={author.site}
                    variant="primary"
                    size="sm"
                    icon="ph-globe-bold"
                    rel="me"
                  >
                    waardenburg.dev
                  </TextLink>
                </p>
              </li>
            </ul>
          </div>

          <div className="grid gap-5">
            <div className="rounded-[20px] border border-border bg-base-200 p-6">
              <div className="flex items-center gap-3">
                <span className="flex items-center justify-center size-10 rounded-[12px] bg-base-300/60 text-base-content/75 shrink-0">
                  <span className="ph-flag-duotone size-5" aria-hidden="true" />
                </span>
                <h2 className="text-editorial-heading text-xl">{copy.reports_heading}</h2>
              </div>
              <p className="mt-3 font-body text-sm text-muted leading-[165%]">
                {copy.reports_body}
              </p>
            </div>
            <div className="rounded-[20px] border border-border bg-base-200 p-6">
              <div className="flex items-center gap-3">
                <span className="flex items-center justify-center size-10 rounded-[12px] bg-base-300/60 text-base-content/75 shrink-0">
                  <span className="ph-code-duotone size-5" aria-hidden="true" />
                </span>
                <h2 className="text-editorial-heading text-xl">{copy.agents_heading}</h2>
              </div>
              <p className="mt-3 font-body text-sm text-muted leading-[165%]">{copy.agents_body}</p>
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-4 text-sm">
                <TextLink
                  href={`/${locale}/developers`}
                  variant="primary"
                  size="sm"
                  trailingIcon="ph-arrow-right-bold"
                >
                  {copy.developers_link}
                </TextLink>
                <TextLink
                  href="/auth.md"
                  variant="primary"
                  size="sm"
                  trailingIcon="ph-arrow-right-bold"
                >
                  {copy.auth_link}
                </TextLink>
              </div>
            </div>
            <div className="rounded-[20px] border border-border bg-base-200 p-6">
              <div className="flex items-center gap-3">
                <span className="flex items-center justify-center size-10 rounded-[12px] bg-base-300/60 text-base-content/75 shrink-0">
                  <span className="ph-shield-check-duotone size-5" aria-hidden="true" />
                </span>
                <h2 className="text-editorial-heading text-xl">{copy.privacy_heading}</h2>
              </div>
              <p className="mt-3 font-body text-sm text-muted leading-[165%]">
                {copy.privacy_body}
              </p>
              <p className="mt-4 border-t border-border pt-4">
                <TextLink
                  href={`/${locale}/privacy`}
                  variant="primary"
                  size="sm"
                  trailingIcon="ph-arrow-right-bold"
                >
                  {copy.privacy_heading}
                </TextLink>
              </p>
            </div>
          </div>
        </div>
      </section>
      <PageFooter context={context} />
    </>
  );
};

const Contact = (): ReactElement => <ContactView context={Route.useRouteContext()} />;

export const Route = createFileRoute("/$locale/contact")({
  head: ({ match }) => {
    const site = shellSite(match.context.shell);
    const { locale } = match.context;
    const { title, description } = contactMeta(locale);
    const url = localeUrl(site, locale, "/contact");
    return pageHead(match, {
      pageTitle: title,
      seo: {
        title,
        description,
        url,
        jsonLd: [
          breadcrumbList([
            [m.default_home_5f47dfe0(), localeUrl(site, locale, "/")],
            [title, url],
          ]),
          {
            "@type": "ContactPage",
            name: title,
            url,
            about: { "@id": `${siteBaseUrl(site)}/#organization` },
          },
        ],
      },
    });
  },
  component: Contact,
});
