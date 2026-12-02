import { useEffect, useState } from "react";
import { createHighlighterCore, type HighlighterCore, type ThemedToken } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import type { LanguageId } from "@shared/types";

export type TokenLine = ThemedToken[];

/** VS Code's Light+/Dark+ colouring; the grammars load once, on the first code view. */
class SyntaxHighlighter {
  private highlighter: Promise<HighlighterCore> | null = null;

  async tokenize(code: string, language: LanguageId): Promise<TokenLine[]> {
    const highlighter = await this.load();
    // defaultColor false puts both themes on each token as --shiki-light / --shiki-dark; CSS picks one.
    return highlighter.codeToTokens(code, { lang: language, themes: { light: "light-plus", dark: "dark-plus" }, defaultColor: false }).tokens;
  }

  private load(): Promise<HighlighterCore> {
    this.highlighter ??= createHighlighterCore({
      themes: [import("shiki/themes/light-plus.mjs"), import("shiki/themes/dark-plus.mjs")],
      langs: [
        import("shiki/langs/python.mjs"),
        import("shiki/langs/typescript.mjs"),
        import("shiki/langs/tsx.mjs"),
        import("shiki/langs/javascript.mjs"),
      ],
      engine: createJavaScriptRegexEngine(),
    });
    return this.highlighter;
  }
}

const syntaxHighlighter = new SyntaxHighlighter();

/** Token lines for `code`, or null until they are ready (or when the language has no grammar). */
export function useTokenLines(code: string | null, language: LanguageId | null): TokenLine[] | null {
  const [lines, setLines] = useState<TokenLine[] | null>(null);
  useEffect(() => {
    setLines(null);
    if (code === null || !language) return;
    let current = true;
    syntaxHighlighter
      .tokenize(code, language)
      .then((result) => current && setLines(result))
      .catch((error: unknown) => console.warn("Syntax highlighting failed:", error));
    return () => {
      current = false;
    };
  }, [code, language]);
  return lines;
}
