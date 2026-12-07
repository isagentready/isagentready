import type { ReactElement } from "react";
import { CodeBlock } from "../../src/atoms/code-block.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Atoms/Code Block",
  component: CodeBlock,
  parameters: {
    docs: {
      description: {
        component:
          "Syntax-highlighted code block with Makeup server-side rendering and JetBrains Mono.",
      },
    },
  },
};

export const Languages = group(0, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <CodeBlock
        id="code-block-languages-elixir"
        code={
          "defmodule Isagentready.Scanner do\n  @moduledoc false\n\n  alias Isagentready.Scanning.{Fetcher, Scoring}\n\n  @categories ~w(discovery structured semantics protocols security)a\n\n  def scan(url) when is_binary(url) do\n    with {:ok, response} <- Fetcher.get(url),\n         {:ok, results} <- run_checkers(response) do\n      score = Scoring.calculate(results)\n      {:ok, %{url: url, score: score, grade: :green}}\n    end\n  end\n\n  defp run_checkers(response) do\n    @categories\n    |> Task.async_stream(&check_category(&1, response))\n    |> Enum.map(fn {:ok, result} -> result end)\n    |> then(&{:ok, &1})\n  end\nend\n"
        }
        language="elixir"
        title="scanner.ex"
      />
    </Template>
    <Template className="max-w-2xl">
      <CodeBlock
        id="code-block-languages-heex"
        code={
          "<.card variant='dark' class='p-6'>\n  <:title>SCAN RESULTS</:title>\n  <:actions>\n    <.badge variant='green' icon='ph-check-bold'>\n      READY\n    </.badge>\n  </:actions>\n\n  <div class='flex items-center gap-6 mt-4'>\n    <.score_gauge score={@scan.score} size='lg' />\n    <div :if={@scan.complete?} class='space-y-2'>\n      <.letter_grade score={@scan.score} />\n      <p class='text-sm opacity-70'>\n        {@scan.url}\n      </p>\n    </div>\n  </div>\n</.card>\n"
        }
        language="heex"
        title="score_card.html.heex"
      />
    </Template>
    <Template className="max-w-2xl">
      <CodeBlock
        id="code-block-languages-html"
        code={
          "<!DOCTYPE html>\n<html lang='en'>\n<head>\n  <meta charset='UTF-8' />\n  <meta name='viewport' content='width=device-width, initial-scale=1.0' />\n  <title>IsAgentReady &mdash; AI Readiness Scanner</title>\n  <link rel='stylesheet' href='/assets/app.css' />\n</head>\n<body>\n  <main id='app' role='main'>\n    <h1>Check your website's AI readiness</h1>\n    <p>Scan any URL to get a detailed compatibility report.</p>\n  </main>\n</body>\n</html>\n"
        }
        language="html"
        title="index.html"
      />
    </Template>
    <Template className="max-w-2xl">
      <CodeBlock
        id="code-block-languages-plain"
        code={
          "User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /\n\nSitemap: https://example.com/sitemap.xml\n"
        }
        language="plain"
        title="robots.txt"
      />
    </Template>
  </>
));

export const WithoutTitle = group(1, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <CodeBlock
        id="code-block-without-title-inline"
        code={"{:ok, score} = Scoring.calculate(results)"}
        language="elixir"
      />
    </Template>
    <Template className="max-w-2xl">
      <CodeBlock
        id="code-block-without-title-short-snippet"
        code={
          "def score_color(score) when score >= 70, do: :green\ndef score_color(score) when score >= 40, do: :orange\ndef score_color(_score), do: :red\n"
        }
        language="elixir"
      />
    </Template>
  </>
));
