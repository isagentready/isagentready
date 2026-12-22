/** Commands and code on the ink surface, with the copy action as a word. */
import { m } from "@isagentready/i18n";
import { CodeBlock, type CodeBlockProps } from "@isagentready/ui/atoms/code-block";
import { CommandText } from "@isagentready/ui/atoms/command-text";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import type { SnippetId } from "@isagentready/ui/usage-events";
import type { ReactElement } from "react";

const commandTones = {
  /** An ink block on a light card. */
  ink: { theme: "dark", box: "rounded-[12px] bg-ink! px-3.5 py-3", code: "leading-5" },
  /** A block on an ink card. */
  inset: {
    theme: "dark",
    box: "rounded-[12px] border border-border bg-base-200! px-4 py-3.5",
    code: "leading-[22px]",
  },
  /** A light block on a light card. */
  light: {
    theme: undefined,
    box: "rounded-[12px] border border-(--field-border) bg-white px-4 py-3.5 dark:bg-base-100",
    code: "leading-[22px]",
  },
  /** Only the text, on an ink card. */
  plain: { theme: "dark", box: "bg-transparent!", code: "leading-[22px] text-primary" },
} as const;

/** One shell command. A long command wraps, and the copy action stays at the top right. */
export const InkCommand = ({
  command,
  snippet = "command",
  tone = "ink",
}: {
  readonly command: string;
  readonly snippet?: SnippetId | undefined;
  readonly tone?: keyof typeof commandTones | undefined;
}): ReactElement => {
  const { theme, box, code } = commandTones[tone];
  return (
    <div
      data-theme={theme}
      data-copy-feedback=""
      className={`flex items-start justify-between gap-3 text-base-content ${box}`}
    >
      <code className={`min-w-0 flex-1 font-mono text-[13px] ${code}`}>
        <span className="text-primary select-none" aria-hidden="true">
          {"$ "}
        </span>
        <CommandText command={command} />
      </code>
      <CopyButton
        text={command}
        label={m.default_copy_command_191b6e3f()}
        snippet={snippet}
        withText
        className="rounded-[4px]! bg-transparent! p-0! leading-5! font-bold! text-primary! hover:brightness-110 pointer-coarse:-my-3 pointer-coarse:min-w-11"
        data-copy-success={m.default_command_copied_6727b774()}
        data-copy-failure={m.default_could_not_copy_command_6592a397()}
      />
      <span data-copy-status="" role="status" aria-live="polite" className="sr-only" />
      <span
        data-copy-error=""
        aria-hidden="true"
        className="hidden shrink-0 text-xs font-medium text-error"
      />
    </div>
  );
};

const codeBase = [
  "mb-0! rounded-[12px]! border-0!",
  "[--syntax-keyword:var(--color-brand-coral)]! [--syntax-string:var(--color-brand-gold)]!",
  "[--syntax-function:var(--color-ink-content)]! [--syntax-punct:var(--color-ink-content)]!",
  "[--syntax-text:var(--color-ink-content)]! [--syntax-comment:var(--color-muted)]!",
  "[&_pre]:text-[length:inherit]! [&_pre]:leading-[inherit]!",
  "[&_pre_code]:py-3.5! [&_pre_code]:pl-4!",
].join(" ");

/** The title is a bar with the name of the file, and the copy button sits in that bar. */
const titled = [
  "[&>div:first-child]:px-4! [&>div:first-child]:leading-4 [&>div:first-child]:text-muted",
  "[&>div:first-child>.ph-file-code]:hidden",
  "[&_.code-block-copy]:-top-[29px]! [&_.code-block-copy]:right-4! [&_.code-block-copy]:bottom-auto!",
  "[&_.code-block-copy]:opacity-100! [&_.code-block-copy]:backdrop-filter-none! [&_pre_code]:pr-4!",
  "[&_.code-block-copy]:rounded-[4px]! [&_.code-block-copy]:bg-transparent! [&_.code-block-copy]:p-0! [&_.code-block-copy]:font-bold! [&_.code-block-copy]:text-primary!",
].join(" ");

const codeSizes = {
  md: "text-[13px] leading-[22px]",
  sm: "text-[11px] leading-[18px]",
} as const;

/** The fade at the edge of a wide code block takes the color of the surface. */
const codeSurfaces = {
  ink: "bg-ink! [&_.code-block-body]:[--color-base-200:var(--color-ink)]",
  inset: "bg-base-200!",
} as const;

export const InkCode = ({
  size = "md",
  surface = "ink",
  ...props
}: Pick<CodeBlockProps, "code" | "language" | "title" | "snippet" | "wrap"> & {
  readonly size?: keyof typeof codeSizes | undefined;
  readonly surface?: keyof typeof codeSurfaces | undefined;
}): ReactElement => (
  <div data-theme="dark" className="min-w-0 bg-transparent!">
    <CodeBlock
      {...props}
      showLanguage={false}
      copyWithText={props.title !== undefined}
      className={`${codeBase} ${codeSizes[size]} ${codeSurfaces[surface]} ${
        props.title === undefined ? "" : titled
      }`}
    />
  </div>
);
