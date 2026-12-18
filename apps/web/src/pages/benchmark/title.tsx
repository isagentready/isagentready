import { m } from "@isagentready/i18n";
import { Fragment, type ReactElement } from "react";

/** The name of the report. A line break does not split a word with a hyphen, such as "Agent-Ready". */
export const ReportName = (): ReactElement => (
  <>
    {m
      .default_state_of_the_agent_ready_web_bf288b5b()
      .split(/(\S+-\S+)/u)
      .map((part) =>
        part.includes("-") ? (
          <span key={part} className="whitespace-nowrap">
            {part}
          </span>
        ) : (
          <Fragment key={part}>{part}</Fragment>
        ),
      )}
  </>
);
