import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { Flash } from "../core/flash.tsx";
import { Icon } from "../core/icon.tsx";

export type FlashMessages = {
  readonly info?: string | undefined;
  readonly error?: string | undefined;
};

export type FlashGroupProps = {
  readonly flash: FlashMessages;
  readonly id?: string | undefined;
  /** Renders the hidden reconnect notices of a real-time page. The application shows them. */
  readonly showReconnect?: boolean | undefined;
};

const Reconnecting = (): ReactElement => (
  <>
    {m.default_attempting_to_reconnect_923c2b10()}
    <Icon name="ph-arrow-clockwise" className="ml-1 size-3 motion-safe:animate-spin" />
  </>
);

/** The flash notices with the standard titles. */
export const FlashGroup = ({
  flash,
  id = "flash-group",
  showReconnect = false,
}: FlashGroupProps): ReactElement => (
  <div id={id} aria-live="polite">
    <Flash kind="info">{flash.info}</Flash>
    <Flash kind="error">{flash.error}</Flash>
    {showReconnect && (
      <>
        <Flash
          id="client-error"
          kind="error"
          title={m.default_we_can_t_find_the_internet_b12c5b73()}
          hidden
        >
          <Reconnecting />
        </Flash>
        <Flash
          id="server-error"
          kind="error"
          title={m.default_something_went_wrong_59a5c3b3()}
          hidden
        >
          <Reconnecting />
        </Flash>
      </>
    )}
  </div>
);
