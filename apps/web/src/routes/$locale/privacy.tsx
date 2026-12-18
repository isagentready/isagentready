import { m } from "@isagentready/i18n";
import { ArrowText } from "@isagentready/ui/features/blog-arrow";
import { Link } from "@isagentready/ui/link";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type ReactElement } from "react";
import { privacyCopy, privacyLastUpdated, privacyMeta } from "../../pages/page-copy.ts";
import { Breadcrumb, focusRing, inlineLink, pageColumn, pageTitle } from "../../pages/sections.tsx";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { breadcrumbList, pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl, siteBaseUrl } from "../../shell/site.ts";

type Section = { readonly id: string; readonly title: string };

/** The last section that starts in the upper part of the window. The end of the page is the last section. */
const findCurrentSection = (ids: ReadonlyArray<string>): string | null => {
  const { scrollHeight } = document.documentElement;
  if (window.scrollY > 0 && window.scrollY + window.innerHeight >= scrollHeight - 2) {
    return ids.at(-1) ?? null;
  }
  const line = window.innerHeight * 0.3;
  const started = ids.filter((id) => {
    const top = document.getElementById(id)?.getBoundingClientRect().top;
    return top !== undefined && top <= line;
  });
  return started.at(-1) ?? null;
};

/** Follows the scroll position, so the index can mark the section that the visitor reads. */
const useCurrentSection = (sections: ReadonlyArray<Section>): string | null => {
  const [current, setCurrent] = useState<string | null>(null);
  const ids = sections.map((section) => section.id).join(" ");
  useEffect(() => {
    const update = (): void => setCurrent(findCurrentSection(ids.split(" ")));
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [ids]);
  return current;
};

const tocLinkClass = `block rounded-[8px] px-2.5 py-1.5 text-sm leading-5 transition-colors duration-150 hover:bg-base-content/6 hover:text-base-content pointer-coarse:py-3 ${focusRing}`;

/** The section index. It marks the section that the visitor reads. */
const Contents = ({ sections }: { readonly sections: ReadonlyArray<Section> }): ReactElement => {
  const current = useCurrentSection(sections);
  const label = m.web_contents_1f71eac5();
  return (
    <nav
      id="privacy-toc"
      aria-label={label}
      className="flex flex-col gap-3 rounded-[16px] border border-border bg-base-200/70 p-4"
    >
      <p className="px-2.5 text-[13px] leading-[14px] font-semibold">{label}</p>
      <ol className="flex flex-col gap-0.5">
        {sections.map((section) => {
          const active = section.id === current;
          return (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                aria-current={active ? "location" : undefined}
                className={`${tocLinkClass} ${active ? "bg-base-content/6 font-semibold" : "text-muted"}`}
              >
                {section.title}
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
};

const sectionTitleClass =
  "font-display text-[22px] leading-7 font-bold tracking-[-0.01em] sm:text-2xl sm:leading-[30px]";

const sectionBodyClass = "text-base leading-[26px] text-base-content/85 sm:text-base-content/80";

/** The privacy statement view with a sticky section index on desktop. */
export const PrivacyView = ({ context }: { readonly context: PageContext }): ReactElement => {
  const { locale } = context;
  const copy = privacyCopy(locale);
  const sections = [
    ...copy.sections.map((section, index) => ({
      id: `privacy-section-${index}`,
      title: section.title,
    })),
    { id: "privacy-contact", title: copy.contact_heading },
  ];
  return (
    <>
      <div className={`${pageColumn} pb-10`}>
        <div className="mx-auto max-w-[1024px]">
          <header
            data-page-header=""
            className="flex flex-col gap-4 pt-8 sm:gap-5 sm:pt-[72px] lg:pl-[272px]"
          >
            <Breadcrumb locale={locale} current={copy.heading} />
            <h1 className={pageTitle}>{copy.heading}</h1>
            <p className="text-base leading-[26px] text-muted sm:text-lg sm:leading-[29px]">
              {copy.intro}
            </p>
            <p className="text-sm leading-5 text-muted">
              {`${copy.updated_label}: `}
              <time
                dateTime={privacyLastUpdated}
                className="font-mono text-[13px] text-base-content"
              >
                {privacyLastUpdated}
              </time>
            </p>
          </header>
          <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-[224px_minmax(0,1fr)] lg:items-start lg:gap-12">
            <aside className="lg:sticky lg:top-28">
              <Contents sections={sections} />
            </aside>
            <article className="flex min-w-0 flex-col gap-7 sm:gap-8">
              {copy.sections.map((section, index) => (
                <section
                  key={section.title}
                  id={`privacy-section-${index}`}
                  className="flex scroll-mt-28 flex-col gap-3 border-t border-border pt-7 first:border-t-0 first:pt-0 sm:pt-8"
                >
                  <h2 className={sectionTitleClass}>{section.title}</h2>
                  <p className={sectionBodyClass}>{section.body}</p>
                </section>
              ))}
              <section
                id="privacy-contact"
                className="flex scroll-mt-28 flex-col gap-3 border-t border-border pt-7 target:rounded-[20px] target:border-2 target:border-primary target:bg-base-200 target:p-5 sm:pt-8 sm:target:p-7"
              >
                <h2 className={sectionTitleClass}>{copy.contact_heading}</h2>
                <p className={sectionBodyClass}>{copy.contact_body}</p>
                <p className="pt-1">
                  <Link
                    href={`/${locale}/contact`}
                    className={`${inlineLink} text-base leading-[22px]`}
                  >
                    <ArrowText label={copy.contact_link} />
                  </Link>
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
