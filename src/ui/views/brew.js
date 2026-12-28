// Brew view. Mount contract: src/ui/context.js.
import { placeholder } from '../dom.js';

export function mount(root) {
  root.append(placeholder('Brew', 39, 'Presets, favourites and the active brew sheet.'));
}
