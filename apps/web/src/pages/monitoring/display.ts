/**
 * Text from outside in a monitoring page (a domain, a checkpoint name, a
 * proof value): control and direction characters become U+FFFD, and a long
 * value ends in an ellipsis. React renders the result as text.
 */
import { displayText } from "../tools/display.ts";

/** The longest outside value that a monitoring page shows on one line. */
const MAX_VALUE = 253;

export const displayValue = (value: string, max: number = MAX_VALUE): string =>
  displayText(value, max);
