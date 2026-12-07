import { m } from "@isagentready/i18n";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { privacyCopy, privacyLastUpdated, privacyMeta } from "../../pages/page-copy.ts";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { breadcrumbList, pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl, siteBaseUrl } from "../../shell/site.ts";

const tocLabel = { en: "Contents", nl: "Inhoud" } as const;

const tocLinkClass =
  "block rounded-lg px-2.5 py-1.5 text-sm text-base-content/70 hover:bg-base-content/5 hover:text-base-content transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** The privacy statement view with a sticky section index on desktop. */
export const PrivacyView = ({ context }: { readonly context: PageContext }): ReactElement => {
  const { locale } = context;
  const copy = privacyCopy(locale);
  return (
    <>
      <div className="content-product px-4 sm:px-6 py-16 sm:py-24">
        <div className="mx-auto max-w-5xl">
          <header className="max-w-3xl lg:ml-[17rem]">
            <h1 className="text-editorial-heading text-4xl sm:text-5xl">{copy.heading}</h1>
            <p className="mt-3 text-sm text-base-content/65">
              {`${copy.updated_label}: `}
              <time dateTime={privacyLastUpdated}>{privacyLastUpdated}</time>
            </p>
            <p className="mt-6 text-lg text-base-content/80 leading-relaxed">{copy.intro}</p>
          </header>

          <div className="mt-10 grid gap-10 lg:grid-cols-[14rem_minmax(0,48rem)] lg:gap-12">
            <aside className="lg:sticky lg:top-28 lg:self-start">
              <nav
                id="privacy-toc"
                aria-label={tocLabel[locale]}
                className="rounded-2xl border border-base-content/8 bg-base-200/70 p-4"
              >
                <p className="px-2.5 text-label text-base-content/65">{tocLabel[locale]}</p>
                <ol className="mt-3 space-y-1">
                  {copy.sections.map((section, index) => (
                    <li key={section.title}>
                      <a href={`#privacy-section-${index}`} className={tocLinkClass}>
                        {section.title}
                      </a>
                    </li>
                  ))}
                  <li>
                    <a href="#privacy-contact" className={tocLinkClass}>
                      {copy.contact_heading}
                    </a>
                  </li>
                </ol>
              </nav>
            </aside>

            <article className="min-w-0">
              {copy.sections.map((section, index) => (
                <section
                  key={section.title}
                  id={`privacy-section-${index}`}
                  className="scroll-mt-28 border-t border-base-content/8 pt-8 first:border-t-0 first:pt-0 mt-10 first:mt-0"
                >
                  <h2 className="text-editorial-heading text-xl">{section.title}</h2>
                  <p className="mt-3 text-base-content/80 leading-relaxed">{section.body}</p>
                </section>
              ))}
              <section
                id="privacy-contact"
                className="mt-10 scroll-mt-28 border-t border-base-content/8 pt-8"
              >
                <h2 className="text-editorial-heading text-xl">{copy.contact_heading}</h2>
                <p className="mt-3 text-base-content/80 leading-relaxed">{copy.contact_body}</p>
                <p className="mt-4">
                  <TextLink
                    href={`/${locale}/contact`}
                    variant="primary"
                    trailingIcon="ph-arrow-right-bold"
                  >
                    {copy.contact_link}
                  </TextLink>
                </p>
              </section>
            </article>
          </div>
        </div>
      </div>
      <PageFooter context={context} />
    </>
  );
};

const Privacy = (): ReactElement => <PrivacyView context={Route.useRouteContext()} />;

export const Route = createFileRoute("/$locale/privacy")({
  head: ({ match }) => {
    const site = shellSite(match.context.shell);
    const { locale } = match.context;
    const { title, description } = privacyMeta(locale);
    const url = localeUrl(site, locale, "/privacy");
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
            "@type": "WebPage",
            name: title,
            url,
            dateModified: privacyLastUpdated,
            publisher: { "@id": `${siteBaseUrl(site)}/#organization` },
          },
        ],
      },
    });
  },
  component: Privacy,
});
