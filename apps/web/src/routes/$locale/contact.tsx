import { m } from "@isagentready/i18n";
import { ArrowText } from "@isagentready/ui/features/blog-arrow";
import { Link } from "@isagentready/ui/link";
import { createFileRoute } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { author, contactCopy, contactMeta } from "../../pages/page-copy.ts";
import { Breadcrumb, inlineLink, pageColumn, pageTitle, panel } from "../../pages/sections.tsx";
import { shellSite, type PageContext } from "../../shell/context.ts";
import { breadcrumbList, pageHead } from "../../shell/head.ts";
import { PageFooter } from "../../shell/page-layout.tsx";
import { localeUrl, siteBaseUrl } from "../../shell/site.ts";

type ContactChannel = {
  readonly label: string;
  readonly text?: string | undefined;
  readonly icon: string;
  readonly href: string;
  readonly address: string;
};

const channelLink = `${inlineLink} min-w-0 break-words leading-[22px] underline decoration-1 !underline-offset-[3px]`;

/** One channel. The e-mail address has no description and a larger type size. */
const Channel = ({ channel }: { readonly channel: ContactChannel }): ReactElement => {
  const mail = channel.href.startsWith("mailto:");
  return (
    <li className="flex flex-col gap-1.5 border-t border-border py-[18px] first:border-t-0 first:pt-0">
      <h3 className="text-sm leading-5 font-semibold">{channel.label}</h3>
      {channel.text !== undefined && (
        <p className="text-sm leading-[22px] text-muted">{channel.text}</p>
      )}
      <p className="flex items-center gap-2 pt-0.5">
        <span className={`${channel.icon} size-4 shrink-0 text-primary`} aria-hidden="true" />
        <a
          href={channel.href}
          rel={mail ? undefined : "me"}
          className={`${channelLink} ${mail ? "text-lg" : "text-[15px]"}`}
        >
          {channel.address}
        </a>
      </p>
    </li>
  );
};

const TopicCard = ({
  title,
  text,
  children,
}: {
  readonly title: string;
  readonly text: string;
  readonly children?: ReactNode;
}): ReactElement => (
  <section className={`flex flex-col gap-3 p-6 sm:p-7 ${panel}`}>
    <h2 className="font-display text-[22px] leading-7 font-bold">{title}</h2>
    <p className="text-sm leading-[22px]">{text}</p>
    {children !== undefined && <p className="flex flex-wrap gap-5 pt-1">{children}</p>}
  </section>
);

const topicLink = `${inlineLink} text-sm leading-5`;

/** The contact page view with direct channels and topical guidance. */
export const ContactView = ({ context }: { readonly context: PageContext }): ReactElement => {
  const { locale } = context;
  const copy = contactCopy(locale);
  const email = context.shell.contactEmail;
  const channels: ReadonlyArray<ContactChannel> = [
    ...(email === null
      ? []
      : [
          {
            label: copy.email_label,
            icon: "ph-envelope-simple",
            href: `mailto:${email}`,
            address: email,
          },
        ]),
    {
      label: copy.linkedin_label,
      text: copy.linkedin_body,
      icon: "ph-linkedin-logo",
      href: author.linkedin,
      address: "linkedin.com/in/bartwaardenburg",
    },
    {
      label: copy.github_label,
      text: copy.github_body,
      icon: "ph-github-logo",
      href: author.github,
      address: "github.com/BartWaardenburg",
    },
    {
      label: copy.site_label,
      text: copy.site_body,
      icon: "ph-globe",
      href: author.site,
      address: "waardenburg.dev",
    },
  ];
  return (
    <>
      <div className={`${pageColumn} pb-10`}>
        <header data-page-header="" className="flex flex-col gap-4 pt-8 sm:gap-5 sm:pt-[72px]">
          <Breadcrumb locale={locale} current={copy.heading} />
          <h1 className={pageTitle}>{copy.heading}</h1>
          <p className="max-w-[760px] text-base leading-[26px] text-muted sm:text-lg sm:leading-[29px]">
            {copy.intro}
          </p>
        </header>
        <div className="mt-10 grid grid-cols-1 items-start gap-5 lg:grid-cols-[614px_minmax(0,1fr)]">
          <section className="flex flex-col gap-6 rounded-[20px] border border-border bg-white p-6 shadow-[0_1px_2px_rgb(22_24_31/5%),0_12px_32px_-12px_rgb(22_24_31/12%)] sm:p-9 dark:bg-base-200 dark:shadow-none">
            <div className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-primary/10 text-primary">
                <span className="ph-chat-circle size-5" aria-hidden="true" />
              </span>
              <h2 className="font-display text-2xl leading-[30px] font-bold tracking-[-0.01em]">
                {copy.channels_heading}
              </h2>
            </div>
            <ul>
              {channels.map((channel) => (
                <Channel key={channel.href} channel={channel} />
              ))}
            </ul>
          </section>
          <div className="flex flex-col gap-5">
            <TopicCard title={copy.reports_heading} text={copy.reports_body} />
            <TopicCard title={copy.agents_heading} text={copy.agents_body}>
              <Link href={`/${locale}/developers`} className={topicLink}>
                <ArrowText label={copy.developers_link} />
              </Link>
              <Link
                href="/auth.md"
                className={`${inlineLink} font-mono text-[13px] leading-5 !font-medium`}
              >
                <ArrowText label={copy.auth_link} />
              </Link>
            </TopicCard>
            <TopicCard title={copy.privacy_heading} text={copy.privacy_body}>
              <Link href={`/${locale}/privacy`} className={topicLink}>
                <ArrowText label={copy.privacy_heading} />
              </Link>
            </TopicCard>
          </div>
        </div>
      </div>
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
