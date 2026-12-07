import type { FormEvent, ReactElement } from "react";
import { DisplayHeading } from "../atoms/display-heading.tsx";
import { Card } from "../cards/card.tsx";
import { Button } from "../core/button.tsx";
import { monitoringText as text, type MonitoringLocale } from "./copy.ts";

export type WorkspaceSignInProps = {
  readonly locale: MonitoringLocale;
  /** The value of the email field. */
  readonly email?: string | undefined;
  readonly error?: string | null | undefined;
  /** The status message after a request. */
  readonly message?: string | null | undefined;
  /** Called with the email address on submit. */
  readonly onRequestAccess?: ((email: string) => void) | undefined;
};

/** The private-link access to the monitoring workspace. */
export const WorkspaceSignIn = ({
  locale,
  email = "",
  error = null,
  message = null,
  onRequestAccess,
}: WorkspaceSignInProps): ReactElement => {
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("workspace[email]");
    onRequestAccess?.(typeof value === "string" ? value : "");
  };
  return (
    <section
      id="workspace-sign-in"
      aria-labelledby="workspace-sign-in-heading"
      className="content-product border-t border-base-content/10 px-4 py-12 sm:px-6 sm:py-16"
    >
      <Card
        surface="default"
        size="lg"
        className="grid min-w-0 gap-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-end"
      >
        <div className="min-w-0">
          <DisplayHeading editorial id="workspace-sign-in-heading" level="h2" size="md">
            {text.workspaceSignInHeading(locale)}
          </DisplayHeading>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-base-content/65 sm:text-base">
            {text.workspaceSignInBody(locale)}
          </p>
        </div>
        <form id="workspace-sign-in-form" onSubmit={submit} className="min-w-0">
          <label htmlFor="workspace-email" className="block text-sm font-semibold">
            {text.workspaceEmailLabel(locale)}
          </label>
          <div className="mt-2 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start">
            <div className="min-w-0 flex-1">
              <input
                id="workspace-email"
                type="email"
                name="workspace[email]"
                defaultValue={email}
                autoComplete="email"
                inputMode="email"
                aria-invalid={error === null ? "false" : "true"}
                aria-describedby={error === null ? undefined : "workspace-email-error"}
                className="input min-h-11 w-full min-w-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              />
              {error !== null && (
                <p id="workspace-email-error" role="alert" className="mt-2 text-sm text-error">
                  {error}
                </p>
              )}
            </div>
            <Button type="submit" variant="outline" className="min-h-11 shrink-0">
              {text.workspaceOpenAction(locale)}
            </Button>
          </div>
          {message !== null && (
            <p
              id="workspace-sign-in-status"
              role="status"
              className="mt-3 text-sm leading-relaxed text-base-content/70"
            >
              {message}
            </p>
          )}
        </form>
      </Card>
    </section>
  );
};
