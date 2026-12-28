// Machine view. Mount contract: src/ui/context.js.
import { placeholder } from '../dom.js';

export function mount(root) {
  root.append(placeholder('Machine', 42, 'Status, scheduled brew, diagnostics, stock and settings.'));
}
