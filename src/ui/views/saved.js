// Saved view: favorites and the recipe library. Mount contract: src/ui/context.js.
import { renameRecipe, deleteRecipe, restoreCuratedRecipes } from '../../core/drinks.js';
import { recipeList } from '../recipe-list.js';
import { openOverlay } from '../overlay.js';
import { icon } from '../icons.js';
import { h } from '../dom.js';

function renameDialog(ctx, recipe) {
  const input = h('input', {
    id: 'renameName', type: 'text', maxlength: 45, autocomplete: 'off', autofocus: true, value: recipe.name,
    onkeydown: (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); save(); } }
  });
  const dialog = h('m3e-dialog', { class: 'rename', onopened: () => input.select() },
    h('span', { slot: 'header' }, 'Rename recipe'),
    h('m3e-form-field', { variant: 'outlined', 'hide-subscript': 'always' },
      h('label', { slot: 'label', for: 'renameName' }, 'Recipe name'), input),
    h('div', { slot: 'actions', end: true },
      h('m3e-button', { onclick: () => dialog.hide() }, 'Cancel'),
      h('m3e-button', { class: 'rename-save', variant: 'filled', onclick: () => save() }, 'Save')));

  function save() {
    const name = renameRecipe(ctx.state, ctx.state.savedRecipes.indexOf(recipe), input.value);
    if (!name) return ctx.snackbar('Please enter a recipe name');
    ctx.saveRecipes();
    dialog.hide();
    ctx.snackbar(`Renamed to "${name}"`);
  }

  dialog.addEventListener('closed', (event) => { if (event.target === dialog && !dialog.open) dialog.remove(); });
  document.querySelector('m3e-theme').append(dialog);
  openOverlay(dialog);
}

export function mount(root, ctx) {
  const { state } = ctx;

  async function remove(recipe) {
    const ok = await ctx.confirm({
      title: 'Delete recipe?', message: `Delete "${recipe.name}" from library?`, confirmLabel: 'Delete', danger: true
    });
    if (!ok || !deleteRecipe(state, state.savedRecipes.indexOf(recipe))) return;
    ctx.saveRecipes();
    ctx.snackbar('Recipe deleted');
  }

  async function restore() {
    const ok = await ctx.confirm({
      title: 'Restore favorites?',
      message: 'Restore the official Nespresso app favorites and multi-stage cycles? This replaces your library, including your own recipes.',
      confirmLabel: 'Restore', danger: true
    });
    if (!ok) return;
    restoreCuratedRecipes(state);
    ctx.emit('new-recipe'); // Craft's cycle cards hold their own loaded ids
    ctx.saveRecipes();
    ctx.snackbar('Restored Nespresso app favorites!');
  }

  function craftNew() {
    state.editingRecipeId = null;
    ctx.emit('new-recipe');
    ctx.showTab('craft');
  }

  const button = (className, label, iconName, onclick) =>
    h('m3e-icon-button', { class: className, 'aria-label': label, onclick }, icon(iconName));
  const list = recipeList(ctx, {
    itemClass: 'library-item',
    empty: 'No saved recipes. Create one in Craft or restore the Nespresso app favorites.',
    detail: { includeTotal: true, compactSeq: true },
    side: (recipe) => button('recipe-rename', `Rename ${recipe.name}`, 'rename', () => renameDialog(ctx, recipe)),
    actions: (recipe) => [button('recipe-delete', `Delete ${recipe.name}`, 'delete', () => remove(recipe))]
  });

  const count = h('span', { class: 'library-count' });
  const renderCount = () => { count.textContent = `${state.savedRecipes.length} items`; };
  ctx.on('recipes', renderCount);

  root.append(h('section', { class: 'library', 'aria-label': 'Favorites and library' },
    h('div', { class: 'section-head' }, h('h2', {}, 'Favorites and library'), count),
    h('p', { class: 'hint library-help' }, 'Hold and drag to reorder, rename, pick a temperature, or brew.'),
    h('div', { class: 'library-actions' },
      h('m3e-button', { class: 'library-new', variant: 'tonal', onclick: craftNew }, 'New recipe'),
      h('m3e-button', { class: 'library-restore', variant: 'outlined', onclick: restore }, 'Restore favorites')),
    list.element));
  list.render();
  renderCount();
}
