import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { secretRanges } from '@/lib/secret-mask';

/**
 * Blur secret-looking text in the Notes editor until he goes to it (UI only).
 *
 * Decorations, never a content change: the document, getHTML(), autosave and copy all
 * see the real text. A secret is shown once the caret lands in it while the editor has
 * focus (a tap or click, arrow keys, or typing), and stays shown until the note is
 * switched: loadIntoEditor() builds a fresh EditorState, which resets this plugin.
 * The rules are the Notes list preview's (lib/secret-mask `secretRanges`).
 */

interface BlurState {
  /** Positions (mapped through every edit) inside secrets he has opened. */
  revealed: number[];
  focused: boolean;
}

const key = new PluginKey<BlurState>('secretBlur');

/** Each secret's document range: text blocks scanned with hard breaks as line ends. */
const rangeCache = new WeakMap<PMNode, Array<[number, number]>>();
function docSecretRanges(doc: PMNode): Array<[number, number]> {
  const cached = rangeCache.get(doc);
  if (cached) return cached;
  const out: Array<[number, number]> = [];
  doc.descendants((block, blockPos) => {
    if (!block.isTextblock) return true;
    let text = '';
    const posAt: number[] = []; // document position of each character in `text`
    block.forEach((child, offset) => {
      const start = blockPos + 1 + offset;
      if (child.isText) {
        for (let i = 0; i < child.text!.length; i++) posAt.push(start + i);
        text += child.text;
      } else {
        posAt.push(start);
        text += '\n'; // a hard break ends the line, as in the preview
      }
    });
    for (const [a, b] of secretRanges(text)) out.push([posAt[a], posAt[b - 1] + 1]);
    return false;
  });
  rangeCache.set(doc, out);
  return out;
}

const isRevealed = (range: [number, number], revealed: number[]) =>
  revealed.some((p) => p >= range[0] && p <= range[1]);

function decorations(state: EditorState): DecorationSet {
  const { revealed } = key.getState(state)!;
  const decos: Decoration[] = [];
  for (const range of docSecretRanges(state.doc)) {
    if (isRevealed(range, revealed)) continue;
    const [from, to] = range;
    decos.push(
      // Read out instead of the hidden text; the text itself is hidden from screen readers.
      Decoration.widget(from, () => {
        const s = document.createElement('span');
        s.className = 'sr-only';
        s.textContent = 'hidden secret, move into it to show';
        return s;
      }, { side: -1, key: `secret-sr-${from}`, ignoreSelection: true }),
      Decoration.inline(from, to, { class: 'nh-secret', 'aria-hidden': 'true' }),
    );
  }
  return DecorationSet.create(state.doc, decos);
}

// A blur can fire while the view is being torn down (note switch, StrictMode remount):
// dispatching into a destroyed view throws, so only a live view gets the flag.
function setFocused(view: EditorView, focused: boolean): boolean {
  if (!view.isDestroyed && key.getState(view.state)?.focused !== focused) {
    view.dispatch(view.state.tr.setMeta(key, { focused }));
  }
  return false;
}

export const SecretBlur = Extension.create({
  name: 'secretBlur',
  addProseMirrorPlugins() {
    return [
      new Plugin<BlurState>({
        key,
        state: {
          init: () => ({ revealed: [], focused: false }),
          apply(tr, prev, _old, next) {
            const meta = tr.getMeta(key) as { focused?: boolean } | undefined;
            const focused = meta?.focused ?? prev.focused;
            // -1: text typed at a revealed point lands after it, so the point stays in the secret.
            let revealed = tr.docChanged ? prev.revealed.map((p) => tr.mapping.map(p, -1)) : prev.revealed;
            // The caret went into a secret (tap, click, arrows, typing): show that one.
            // Not on the focus event itself, whose caret is still the old one.
            if (focused && !meta && (tr.selectionSet || tr.docChanged)) {
              const head = next.selection.head;
              const hit = docSecretRanges(next.doc).find((r) => head >= r[0] && head <= r[1]);
              if (hit && !isRevealed(hit, revealed)) revealed = [...revealed, head];
            }
            return revealed === prev.revealed && focused === prev.focused ? prev : { revealed, focused };
          },
        },
        props: {
          decorations,
          handleDOMEvents: {
            focus: (view) => setFocused(view, true),
            blur: (view) => setFocused(view, false),
          },
        },
      }),
    ];
  },
});
