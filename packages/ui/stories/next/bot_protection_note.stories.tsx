import type { ReactElement } from "react";
import { BotProtectionNote } from "../../src/features/bot-protection-note.tsx";

export default {
  title: "Next/Bot Protection Note",
  component: BotProtectionNote,
  parameters: {
    docs: {
      description: {
        component: "The bot protection that the scanner detected, with the evidence that names it.",
      },
    },
  },
};

export const Detected = {
  render: (): ReactElement => (
    <BotProtectionNote
      title="Bot protection context"
      text="This site uses DataDome bot protection. It gave the scanner a challenge page in place of the home page."
      source="The scanner detected it from the headers and cookies of the response of the home page."
    />
  ),
};

export const WithoutSource = {
  render: (): ReactElement => (
    <BotProtectionNote
      title="Bot protection context"
      text="This site uses bot protection. It gave the scanner a challenge page in place of the home page."
    />
  ),
};
