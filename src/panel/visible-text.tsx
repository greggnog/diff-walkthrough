/**
 * Characters that are invisible, or that change the order in which text is shown. They can make code look
 * different from what it does ("Trojan Source"), so a reviewer has to see them.
 *
 * Left alone are tabs, line endings, and what emoji are made of: joiners, and the choice of text or picture.
 */
const HIDDEN =
  /(?!\t|\n|\r|\uFE0E|\uFE0F|\u200D)[\p{Default_Ignorable_Code_Point}\p{Cc}\u2028\u2029]|\r(?!\n)|(?<!\p{Extended_Pictographic}\uFE0F?|\p{Emoji_Modifier})\u200D/gu;

/** Shows text exactly as it is, with a label such as "U+202E" in place of each hidden character. */
export function VisibleText({ text }: { text: string }) {
  const parts: preact.ComponentChild[] = [];
  let at = 0;
  for (const { 0: character, index } of text.matchAll(HIDDEN)) {
    const code = character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
    parts.push(
      text.slice(at, index),
      <span key={index} class="hidden-character" title="A character that is normally invisible">
        U+{code}
      </span>,
    );
    at = index + character.length;
  }
  if (at === 0) return <>{text}</>;
  return (
    <>
      {parts}
      {text.slice(at)}
    </>
  );
}
