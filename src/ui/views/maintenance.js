// Maintenance view. Mount contract: src/ui/context.js.
import { placeholder } from '../dom.js';

export function mount(root) {
  root.append(placeholder('Maintenance', 43, 'Dial cup sizes and the descaling guide.'));
}
